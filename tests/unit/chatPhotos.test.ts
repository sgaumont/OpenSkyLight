import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { DateTime } from 'luxon'
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type DbHandle } from '../../src/main/db/client'
import { runMigrations } from '../../src/main/db/migrations'
import { createNotesService } from '../../src/main/services/notesService'
import { chatPhotoPath, ORPHAN_MS, sweepChatPhotos } from '../../src/main/companion/chatPhotos'
import { createCompanionServer, type CompanionServer } from '../../src/main/companion/companionServer'
import { createCompanionTokens } from '../../src/main/companion/companionTokens'
import type { SettingsService } from '../../src/main/services/settingsService'
import { chatSendSchema } from '../../src/shared/ipc/schemas'
import { photoRatio } from '../../src/shared/chatPhoto'
import { dueAlerts, type PushState } from '../../src/shared/pushAlerts'

const A = 'phone-20261215-093015-a1b2c3.jpg'
const B = 'phone-20261215-093016-a1b2c4.jpg'

describe('pictures in the family chat (v0.8.248)', () => {
  let handle: DbHandle
  let removed: string[]
  // each message a second after the last: within one millisecond their order is random
  let now = DateTime.fromISO('2026-12-15T18:00:00Z')
  beforeEach(() => {
    handle = openDatabase(':memory:')
    removed = []
  })
  afterEach(() => handle.sqlite.close())
  const svc = () =>
    createNotesService(handle.db, () => 'America/Edmonton', () => (now = now.plus({ seconds: 1 })), {
      ratio: (n) => (n === A ? 1.5 : null),
      remove: (names) => void removed.push(...names)
    })

  it('a picture goes with or without words, and waits on the tablet like any message', () => {
    const chat = svc()
    chat.send({ text: '  ', photo: A }, false)
    chat.send({ text: 'Look!', photo: A }, false)
    chat.send({ text: 'Just words' }, false)
    expect(chat.timeline().map((m) => [m.text, m.photo, m.photoRatio, m.unseen])).toEqual([
      ['', A, 1.5, true],
      ['Look!', A, 1.5, true],
      ['Just words', null, null, true]
    ])
  })

  it('refuses a picture that is not there, and an empty message without one', () => {
    const chat = svc()
    expect(() => chat.send({ text: 'Hi', photo: B }, false)).toThrow(/send it again/)
    expect(() => chat.send({ text: ' ' }, false)).toThrow(/Write a message/)
    expect(chat.timeline()).toEqual([])
    expect(chatSendSchema.safeParse({ text: '', photo: A }).success).toBe(true)
    expect(chatSendSchema.safeParse({ text: 'x'.repeat(281), photo: A }).success).toBe(false)
  })

  it('clearing the chat deletes its pictures too', () => {
    const chat = svc()
    chat.send({ text: '', photo: A }, false)
    chat.send({ text: 'words' }, false)
    expect(chat.usedPhotos()).toEqual(new Set([A]))
    expect(chat.clearAll()).toEqual({ deleted: 2 })
    expect(removed).toEqual([A])
    expect(chat.usedPhotos().size).toBe(0)
  })

  it('notifications say it is a photo', () => {
    const msg = { authorId: null, fromKiosk: false, createdAt: new Date().toISOString(), photo: A }
    const state: PushState = {
      nowMs: Date.now(),
      names: new Map(),
      chat: [
        { ...msg, id: '1', text: '' },
        { ...msg, id: '2', text: 'Look!' }
      ],
      approvals: [],
      leaves: [],
      timers: [],
      weather: []
    }
    expect(dueAlerts(state).map((a) => a.body)).toEqual(['📷 Photo', '📷 Look!'])
  })

  it('very tall or wide pictures are kept to a sensible shape; an unknown one is square', () => {
    expect([photoRatio(1.5), photoRatio(0.1), photoRatio(9), photoRatio(null)]).toEqual([1.5, 0.6, 2, 1])
  })

  it('a v20 database upgrades: messages so far have no picture', () => {
    const sqlite = new Database(':memory:')
    runMigrations(sqlite, 20)
    sqlite.exec(`INSERT INTO notes (id, text, created_at) VALUES ('n1','Hi','2026-11-01T00:00:00Z')`)
    runMigrations(sqlite, 21)
    expect(sqlite.prepare('SELECT photo, photo_ratio AS r FROM notes').get()).toEqual({ photo: null, r: null })
    sqlite.close()
  })
})

describe('chat picture files', () => {
  let dir: string
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'osl-chatphotos-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('only names this app gave, inside the folder', () => {
    writeFileSync(join(dir, A), 'x')
    writeFileSync(join(dir, 'secret.txt'), 'x')
    expect(chatPhotoPath(dir, A)).toBe(join(dir, A))
    for (const bad of ['secret.txt', `../${A}`, `..\\${A}`, B, '']) expect(chatPhotoPath(dir, bad)).toBeNull()
  })

  it('the sweep takes old unsent uploads only', () => {
    const old = new Date(Date.now() - ORPHAN_MS - 60_000)
    const C = 'phone-20261215-093017-a1b2c5.jpg'
    for (const n of [A, B, C, 'mine.jpg']) writeFileSync(join(dir, n), 'x')
    for (const n of [A, B, 'mine.jpg']) utimesSync(join(dir, n), old, old)
    expect(sweepChatPhotos(dir, new Set([A]))).toBe(1)
    expect([A, B, C, 'mine.jpg'].map((n) => existsSync(join(dir, n)))).toEqual([true, false, true, true])
    expect(sweepChatPhotos(join(dir, 'missing'), new Set())).toBe(0)
  })
})

describe('/api/chat-photos', () => {
  let server: CompanionServer | null = null
  afterEach(() => server?.shutdown())

  it('needs a full pairing; uploads, then serves the picture and its small copy', async () => {
    const store = new Map<string, string>()
    const settings = {
      getRaw: (k: string) => store.get(k) ?? null,
      setRaw: (k: string, v: string) => void store.set(k, v),
      deleteRaw: (k: string) => void store.delete(k),
      getAll: () => ({ companion: { enabled: true, port: 0 } })
    } as unknown as SettingsService
    const tokens = createCompanionTokens(settings)
    const got: Buffer[] = []
    server = createCompanionServer({
      settings,
      tokens,
      dispatch: async () => ({ ok: true, data: null }),
      version: 'test',
      staticRoot: tmpdir(),
      chatPhotos: {
        add: async (b) => (got.push(b), { name: A }),
        thumb: (n) => (n === A ? Buffer.from('small') : null),
        open: (n) => (n === A ? { stream: Readable.from([Buffer.from('full')]), mime: 'image/jpeg' } : null)
      }
    })
    server.applySettings()
    await expect.poll(() => server!.getStatus().running).toBe(true)
    const port = new URL(server.issueToken().url).port
    const url = `http://127.0.0.1:${port}/api/chat-photos`
    const auth = { Authorization: `Bearer ${tokens.issue()}` }
    const calls = { Authorization: `Bearer ${server.issueCallsToken('Grandma').url.split('#t=')[1]}` }

    expect((await fetch(url, { method: 'POST', body: 'x' })).status).toBe(401)
    expect((await fetch(`${url}/${A}`, { headers: calls })).status).toBe(403)
    const up = await fetch(url, { method: 'POST', headers: auth, body: 'picture' })
    expect(await up.json()).toEqual({ ok: true, data: { name: A } })
    expect(got[0].toString()).toBe('picture')
    const full = await fetch(`${url}/${A}`, { headers: auth })
    expect([full.headers.get('content-type'), await full.text()]).toEqual(['image/jpeg', 'full'])
    expect(await (await fetch(`${url}/${A}/thumb`, { headers: auth })).text()).toBe('small')
    expect((await fetch(`${url}/${B}`, { headers: auth })).status).toBe(404)
    expect((await fetch(url, { headers: auth })).status).toBe(405)
  })
})
