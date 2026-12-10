import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PHONE_APPS_PATH, findPhoneApp, listPhoneApps } from '../../src/main/companion/phoneApps'
import { createCompanionTokens } from '../../src/main/companion/companionTokens'
import { createCompanionServer, type CompanionServer } from '../../src/main/companion/companionServer'
import type { SettingsService } from '../../src/main/services/settingsService'

const dirs: string[] = []
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'osl-phone-apps-'))
  dirs.push(d)
  return d
}

function folder(entries: Record<string, string>): string {
  const d = tmp()
  for (const [name, body] of Object.entries(entries)) writeFileSync(join(d, name), body)
  return d
}

let server: CompanionServer | null = null
afterEach(() => {
  server?.stop()
  server = null
  for (const d of dirs.splice(0)) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch {
      // left in the temp folder
    }
  }
})

describe('listPhoneApps', () => {
  it('lists APKs that have a sidecar with a name and version, sorted by name', () => {
    const d = folder({
      'oil-country.apk': 'PK12345',
      'oil-country.json': JSON.stringify({ name: 'Oil Country', version: '0.2.0' }),
      'another.apk': 'PK',
      'another.json': JSON.stringify({ name: 'Another', version: '1.0' }),
      'no-sidecar.apk': 'PK',
      'bad.apk': 'PK',
      'bad.json': '{nope',
      'noversion.apk': 'PK',
      'noversion.json': JSON.stringify({ name: 'X' }),
      'readme.txt': 'hi'
    })
    const apps = listPhoneApps(d)
    expect(apps.map((a) => [a.file, a.name, a.version, a.sizeBytes])).toEqual([
      ['another.apk', 'Another', '1.0', 2],
      ['oil-country.apk', 'Oil Country', '0.2.0', 7]
    ])
  })

  it('is empty for a missing folder or none', () => {
    expect(listPhoneApps(null)).toEqual([])
    expect(listPhoneApps(join(tmp(), 'nope'))).toEqual([])
  })

  it('ignores unsafe names', () => {
    const d = tmp()
    mkdirSync(join(d, 'sub.apk'))
    writeFileSync(join(d, 'sp ace.apk'), 'PK')
    writeFileSync(join(d, 'sp ace.json'), JSON.stringify({ name: 'S', version: '1' }))
    expect(listPhoneApps(d)).toEqual([])
  })
})

describe('findPhoneApp', () => {
  const apps = listPhoneApps(
    folder({ 'oil-country.apk': 'PK', 'oil-country.json': JSON.stringify({ name: 'Oil Country', version: '0.2.0' }) })
  )
  it('only finds listed files, never paths', () => {
    expect(findPhoneApp(apps, `${PHONE_APPS_PATH}oil-country.apk`)?.name).toBe('Oil Country')
    expect(findPhoneApp(apps, `${PHONE_APPS_PATH}other.apk`)).toBeNull()
    expect(findPhoneApp(apps, `${PHONE_APPS_PATH}..%2F..%2Fsecrets.apk`)).toBeNull()
    expect(findPhoneApp(apps, `${PHONE_APPS_PATH}%E0%A4%A`)).toBeNull()
    expect(findPhoneApp(apps, '/app/family-skyview.apk')).toBeNull()
  })
})

describe('companion server: phone-apps downloads', () => {
  async function boot(dir: string): Promise<string> {
    const store = new Map<string, string>()
    const companion = { enabled: true, port: 0 }
    const settings = {
      getRaw: (k: string) => store.get(k) ?? null,
      setRaw: (k: string, v: string) => void store.set(k, v),
      deleteRaw: (k: string) => void store.delete(k),
      getAll: () => ({ companion }) as never,
      set: () => ({}) as never
    } as SettingsService
    const staticRoot = tmp()
    writeFileSync(join(staticRoot, 'index.html'), '<!doctype html>')
    server = createCompanionServer({
      settings,
      tokens: createCompanionTokens(settings),
      dispatch: async () => ({ ok: true, data: null }),
      version: '0.8.246',
      staticRoot,
      phoneApps: () => listPhoneApps(dir)
    })
    server.applySettings()
    for (let i = 0; i < 100 && !server.getStatus().running; i++) await new Promise((r) => setTimeout(r, 10))
    return `http://127.0.0.1:${new URL(server.issueToken().url).port}`
  }

  it('serves a listed APK without a token, and lists it in the status', async () => {
    const d = folder({ 'oil-country.apk': 'apk-bytes', 'oil-country.json': JSON.stringify({ name: 'Oil Country', version: '0.2.0' }) })
    const base = await boot(d)
    const res = await fetch(`${base}${PHONE_APPS_PATH}oil-country.apk`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/vnd.android.package-archive')
    expect(res.headers.get('content-disposition')).toContain('oil-country-0.2.0.apk')
    expect(await res.text()).toBe('apk-bytes')
    expect(server?.getStatus().phoneApps).toEqual([
      { name: 'Oil Country', version: '0.2.0', sizeBytes: 9, path: `${PHONE_APPS_PATH}oil-country.apk` }
    ])
  })

  it('lists them without a token at /api/phone-apps, for in-app update checks', async () => {
    const d = folder({ 'oil-country.apk': 'apk-bytes', 'oil-country.json': JSON.stringify({ name: "Grandpa's Oilers", version: '0.2.1' }) })
    const base = await boot(d)
    const res = await fetch(`${base}/api/phone-apps`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      apps: [{ file: 'oil-country.apk', name: "Grandpa's Oilers", version: '0.2.1', sizeBytes: 9, path: `${PHONE_APPS_PATH}oil-country.apk` }]
    })
    expect(await (await fetch(`${base}/api/phone-apps?x=1`)).json()).toHaveProperty('apps')
  })

  it('lists none when the folder is empty', async () => {
    const base = await boot(folder({}))
    expect(await (await fetch(`${base}/api/phone-apps`)).json()).toEqual({ apps: [] })
  })

  it('404s anything else under /app/more/', async () => {
    const base = await boot(folder({}))
    expect((await fetch(`${base}${PHONE_APPS_PATH}oil-country.apk`)).status).toBe(404)
    expect((await fetch(`${base}${PHONE_APPS_PATH}..%5C..%5Cdeploy.local`)).status).toBe(404)
    expect(server?.getStatus().phoneApps).toEqual([])
  })
})
