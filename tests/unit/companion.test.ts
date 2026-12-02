import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type os from 'node:os'
import { createCompanionTokens } from '../../src/main/companion/companionTokens'
import { pickLanAddresses } from '../../src/main/companion/lanAddress'
import { createCompanionServer, type CompanionServer, type CompanionServerDeps } from '../../src/main/companion/companionServer'
import type { SettingsService } from '../../src/main/services/settingsService'
import type { IpcResult } from '../../src/shared/ipc/contract'
import type { CallPhone, CallQualityReport, CallSignal } from '../../src/shared/calls'
import { COMPANION_CHANNELS } from '../../src/shared/ipc/companionChannels'

function settingsStub(companion = { enabled: true, port: 0 }): SettingsService {
  const store = new Map<string, string>()
  return {
    getRaw: (key: string) => store.get(key) ?? null,
    setRaw: (key: string, value: string) => void store.set(key, value),
    deleteRaw: (key: string) => void store.delete(key),
    getAll: () => ({ companion }) as never,
    set: () => ({}) as never
  } as SettingsService
}

describe('companionTokens', () => {
  it('issues distinct tokens that all verify; unknown tokens fail', () => {
    const tokens = createCompanionTokens(settingsStub())
    const a = tokens.issue()
    const b = tokens.issue()
    expect(a).not.toBe(b)
    expect(tokens.verify(a)).toBe(true)
    expect(tokens.verify(b)).toBe(true)
    expect(tokens.verify('nope')).toBe(false)
    expect(tokens.verify('')).toBe(false)
    expect(tokens.count()).toBe(2)
  })

  it('revokeAll invalidates every issued token', () => {
    const tokens = createCompanionTokens(settingsStub())
    const a = tokens.issue()
    tokens.revokeAll()
    expect(tokens.verify(a)).toBe(false)
    expect(tokens.count()).toBe(0)
  })

  it('prunes the oldest tokens past the cap of 20', () => {
    const tokens = createCompanionTokens(settingsStub())
    const first = tokens.issue()
    for (let i = 0; i < 20; i++) tokens.issue()
    expect(tokens.count()).toBe(20)
    expect(tokens.verify(first)).toBe(false)
  })

  it('survives a corrupt store', () => {
    const settings = settingsStub()
    settings.setRaw('companion.tokens.v1', '{not json')
    const tokens = createCompanionTokens(settings)
    expect(tokens.count()).toBe(0)
    expect(tokens.verify('x')).toBe(false)
    expect(tokens.verify(tokens.issue())).toBe(true)
  })
})

describe('calls-only pairings (v0.8.224, the grandparents)', () => {
  it('is its own kind, named on the tablet; unpair all leaves it; Remove ends it', () => {
    const settings = settingsStub()
    const tokens = createCompanionTokens(settings)
    const full = tokens.issue()
    const { id, token } = tokens.issueCalls('  Grandma   Jo ')
    expect(tokens.check(full)).toEqual({ scope: 'full' })
    expect(tokens.check(token)).toEqual({ scope: 'calls', id, name: 'Grandma Jo' })
    // not a full pairing, and not counted with them
    expect(tokens.verify(token)).toBe(false)
    expect(tokens.count()).toBe(1)
    expect(tokens.listCalls()).toEqual([{ id, name: 'Grandma Jo', createdAt: expect.any(String) }])
    // an older tablet build only knows companion.tokens.v1: the calls-only one isn't in it (refused there)
    expect(JSON.parse(settings.getRaw('companion.tokens.v1') ?? '[]')).toHaveLength(1)
    tokens.revokeAll()
    expect(tokens.check(full)).toBeNull()
    expect(tokens.check(token)?.scope).toBe('calls')
    expect(tokens.removeCalls(id)).toBe(true)
    expect(tokens.check(token)).toBeNull()
    expect(tokens.removeCalls(id)).toBe(false)
    expect(() => tokens.issueCalls('   ')).toThrow()
  })

  it('survives a corrupt calls-only store', () => {
    const settings = settingsStub()
    settings.setRaw('companion.callTokens.v1', '[{"id":"x"},"junk",{not json')
    const tokens = createCompanionTokens(settings)
    expect(tokens.listCalls()).toEqual([])
    const { token } = tokens.issueCalls('Grandpa')
    expect(tokens.check(token)?.scope).toBe('calls')
  })
})

describe('pickLanAddresses', () => {
  const iface = (
    address: string,
    internal = false,
    family: 'IPv4' | 'IPv6' = 'IPv4'
  ): os.NetworkInterfaceInfo => ({ address, internal, family, netmask: '', mac: '', cidr: null }) as os.NetworkInterfaceInfo

  it('prefers real-NIC private addresses over virtual adapters and skips junk', () => {
    const result = pickLanAddresses({
      'Loopback Pseudo-Interface 1': [iface('127.0.0.1', true)],
      'vEthernet (WSL)': [iface('172.27.0.1')],
      'Wi-Fi': [iface('192.168.0.42'), iface('fe80::1', false, 'IPv6')],
      Ethernet: [iface('169.254.10.10')]
    })
    expect(result[0]).toBe('192.168.0.42')
    expect(result).toContain('172.27.0.1') // shown as an alternate
    expect(result).not.toContain('127.0.0.1')
    expect(result).not.toContain('169.254.10.10')
    expect(result).not.toContain('fe80::1')
  })

  it('returns empty for no usable interfaces', () => {
    expect(pickLanAddresses({})).toEqual([])
  })
})

describe('companionServer', () => {
  let server: CompanionServer | null = null
  let staticRoot: string | null = null
  afterEach(() => {
    server?.stop()
    server = null
    if (staticRoot) rmSync(staticRoot, { recursive: true, force: true })
    staticRoot = null
  })

  /** Boot a real server on an OS-assigned port with a stub dispatcher. */
  async function boot(dispatchImpl?: (channel: string, payload: unknown) => Promise<IpcResult<unknown>>, extra: Partial<CompanionServerDeps> = {}) {
    staticRoot = mkdtempSync(join(tmpdir(), 'osl-companion-'))
    writeFileSync(join(staticRoot, 'index.html'), '<!doctype html><title>companion</title>')
    mkdirSync(join(staticRoot, 'assets'))
    writeFileSync(join(staticRoot, 'assets', 'app-abc123.js'), 'console.log(1)')
    const settings = settingsStub({ enabled: true, port: 0 }) // port 0 = OS-assigned
    const tokens = createCompanionTokens(settings)
    server = createCompanionServer({
      settings,
      tokens,
      dispatch: dispatchImpl ?? (async () => ({ ok: true, data: 'dispatched' })),
      version: '0.0.0-test',
      staticRoot,
      ...extra
    })
    server.applySettings()
    // wait for listen
    for (let i = 0; i < 100 && !server.getStatus().running; i++) await new Promise((r) => setTimeout(r, 10))
    const token = server.issueToken().url.split('#t=')[1]
    const status = server.getStatus()
    // port 0 was requested; recover the bound port from the issued URL
    const port = Number(new URL(server.issueToken().url).port)
    expect(status.running).toBe(true)
    return { base: `http://127.0.0.1:${port}`, token }
  }

  it('call quality (v0.8.217) is open like health and lists what main kept', async () => {
    const reports = [{ sid: 'abcd1234', side: 'phone', seconds: 42 }] as unknown as CallQualityReport[]
    const { base } = await boot(undefined, { callQuality: () => reports })
    const res = await fetch(`${base}/api/call-quality`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ reports })
  })

  it('health is open, rpc requires a valid bearer token', async () => {
    const { base, token } = await boot()
    const health = await fetch(`${base}/api/health`)
    expect(health.status).toBe(200)
    expect(((await health.json()) as { app: string }).app).toBe('openskylight')

    const noAuth = await fetch(`${base}/api/rpc/lists:getAll`, { method: 'POST' })
    expect(noAuth.status).toBe(401)

    const badAuth = await fetch(`${base}/api/rpc/lists:getAll`, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong' }
    })
    expect(badAuth.status).toBe(401)

    const ok = await fetch(`${base}/api/rpc/lists:getAll`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ ok: true, data: 'dispatched' })
  })

  it('rejects channels outside the allowlist even with a valid token', async () => {
    const { base, token } = await boot()
    for (const channel of ['settings:set', 'auth:setPin', 'camera:add', 'app:installUpdate']) {
      const res = await fetch(`${base}/api/rpc/${channel}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: '{}'
      })
      expect(res.status, channel).toBe(404)
    }
  })

  it('lets a paired phone run every chore and checklist edit, but not the kiosk admin ones', () => {
    const chores = [...COMPANION_CHANNELS].filter((c) => c.startsWith('chores:')).sort()
    expect(chores).toEqual([
      'chores:approveUnlock',
      'chores:checklistCreate',
      'chores:checklistDelete',
      'chores:checklistUpdate',
      'chores:checklists',
      'chores:checklistsDay',
      'chores:complete',
      'chores:create',
      'chores:delete',
      'chores:getDay',
      'chores:list',
      'chores:pendingUnlocks',
      'chores:sendBackUnlock',
      'chores:setVideoGamesStars',
      'chores:uncomplete',
      'chores:update',
      'chores:videoGamesStars'
    ])
    // Undo on the Lists tab (v0.8.196)
    for (const c of ['lists:restore', 'listItems:restore'] as const) expect(COMPANION_CHANNELS.has(c), c).toBe(true)
    for (const c of ['settings:set', 'auth:setPin', 'people:create', 'events:create'] as const) {
      expect(COMPANION_CHANNELS.has(c), c).toBe(false)
    }
  })

  it('passes the JSON body through to dispatch', async () => {
    let seen: { channel: string; payload: unknown } | null = null
    const { base, token } = await boot(async (channel, payload) => {
      seen = { channel, payload }
      return { ok: true, data: null }
    })
    await fetch(`${base}/api/rpc/listItems:add`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ listId: 'l1', text: 'Milk' })
    })
    expect(seen).toEqual({ channel: 'listItems:add', payload: { listId: 'l1', text: 'Milk' } })
  })

  it('serves the static shell with SPA fallback and blocks traversal', async () => {
    const { base } = await boot()
    const index = await fetch(`${base}/`)
    expect(index.status).toBe(200)
    expect(index.headers.get('content-security-policy')).toContain("default-src 'self'")
    const spa = await fetch(`${base}/lists`)
    expect(spa.status).toBe(200)
    expect(await spa.text()).toContain('companion')
    const asset = await fetch(`${base}/assets/app-abc123.js`)
    expect(asset.status).toBe(200)
    expect(asset.headers.get('cache-control')).toContain('immutable')
    const sneaky = await fetch(`${base}/..%2f..%2fpackage.json`)
    expect([403, 404]).toContain(sneaky.status)
  })

  it('rate limits repeated auth failures per IP', async () => {
    const { base } = await boot()
    let lastStatus = 0
    for (let i = 0; i < 35; i++) {
      const res = await fetch(`${base}/api/rpc/lists:getAll`, {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong' }
      })
      lastStatus = res.status
    }
    expect(lastStatus).toBe(429)
  })

  it('unpairAll revokes access', async () => {
    const { base, token } = await boot()
    server!.unpairAll()
    const res = await fetch(`${base}/api/rpc/lists:getAll`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(res.status).toBe(401)
  })

  /** an /api/events stream, read in the background */
  async function openStream(base: string, token: string, headers: Record<string, string> = {}) {
    const ctrl = new AbortController()
    const res = await fetch(`${base}/api/events`, { headers: { Authorization: `Bearer ${token}`, ...headers }, signal: ctrl.signal })
    let text = ''
    const done = (async () => {
      if (!res.body) return
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      try {
        for (;;) {
          const { value, done: end } = await reader.read()
          if (end) break
          text += value
        }
      } catch {
        // aborted
      }
    })()
    return { res, text: () => text, close: () => ctrl.abort(), done }
  }
  const settle = (ms = 80): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const callsTokenOf = (url: string): string => url.split('#t=')[1]

  it('a calls-only phone (v0.8.224) may only call: everything else is 403 CALLS_ONLY, never 401', async () => {
    const { base, token } = await boot()
    const calls = callsTokenOf(server!.issueCallsToken('Grandma').url)
    const auth = (t: string): Record<string, string> => ({ Authorization: `Bearer ${t}` })

    const rpc = await fetch(`${base}/api/rpc/lists:getAll`, { method: 'POST', headers: auth(calls) })
    expect(rpc.status).toBe(403)
    expect(((await rpc.json()) as { error: { code: string } }).error.code).toBe('CALLS_ONLY')
    for (const channel of ['chores:getDay', 'chat:timeline', 'events:list', 'stars:adjust']) {
      const r = await fetch(`${base}/api/rpc/${channel}`, { method: 'POST', headers: auth(calls), body: '{}' })
      expect(r.status, channel).toBe(403)
    }
    expect((await fetch(`${base}/api/photos`, { headers: auth(calls) })).status).toBe(403)
    // 403s aren't failed logins: no lockout after many
    for (let i = 0; i < 35; i++) await fetch(`${base}/api/rpc/lists:getAll`, { method: 'POST', headers: auth(calls) })
    expect((await fetch(`${base}/api/rpc/lists:getAll`, { method: 'POST', headers: auth(token) })).status).toBe(200)

    // who each pairing is, and what it calls the tablet
    expect(await (await fetch(`${base}/api/me`, { headers: auth(calls) })).json()).toEqual({ scope: 'calls', name: 'Grandma', home: 'Family' })
    expect(await (await fetch(`${base}/api/me`, { headers: auth(token) })).json()).toEqual({ scope: 'full', name: null, home: 'Home' })
    expect((await fetch(`${base}/api/me`)).status).toBe(401)
  })

  it('a calls-only phone is who its pairing says, gets call signals only, and Remove cuts it off', async () => {
    const { base, token } = await boot()
    const { url, id } = server!.issueCallsToken('Grandma')
    const calls = callsTokenOf(url)
    const gmaId = `calls-${id}`
    const signals: { phone: CallPhone; s: CallSignal }[] = []
    const seen: CallPhone[] = []
    server!.setCallHandler({ onSignal: (phone, s) => void signals.push({ phone, s }), onPhoneGone: () => {}, onPhoneSeen: (p) => void seen.push(p) })

    // whatever its headers say, it's Grandma with the pairing's id
    const gma = await openStream(base, calls, { 'X-Phone-Id': 'phone-pretend-0001', 'X-Phone-Name': 'Dad' })
    const dad = await openStream(base, token, { 'X-Phone-Id': 'phone-dad-000001', 'X-Phone-Name': 'Dad' })
    expect(gma.res.status).toBe(200)
    await settle()
    expect(server!.phones()).toEqual([
      { id: 'phone-dad-000001', name: 'Dad' },
      { id: gmaId, name: 'Grandma', callsOnly: true }
    ])
    expect(seen).toContainEqual({ id: gmaId, name: 'Grandma', callsOnly: true })

    // data changes go to the family's phones only; call signals reach it
    server!.push('chores')
    expect(server!.pushCall(gmaId, { t: 'end', id: 'call0001', reason: 'hung-up' })).toBe(true)
    await settle()
    expect(gma.text()).toContain('"call"')
    expect(gma.text()).not.toContain('chores')
    expect(dad.text()).toContain('chores')

    // its own call signal comes in as Grandma, even claiming to be Dad
    const post = (t: string, phoneId: string): Promise<Response> =>
      fetch(`${base}/api/call`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', 'X-Phone-Id': phoneId, 'X-Phone-Name': 'Dad' },
        body: JSON.stringify({ t: 'decline', id: 'call0001' })
      })
    expect((await post(calls, 'phone-dad-000001')).status).toBe(200)
    expect(signals.at(-1)?.phone).toEqual({ id: gmaId, name: 'Grandma', callsOnly: true })
    // a family phone can't pose as a calls-only one (those ids are the tablet's to give)
    expect((await post(token, gmaId)).status).toBe(400)

    // Remove: its stream closes at once and its code stops working
    expect(server!.removeCallsPairing(id)).toBe(true)
    await gma.done
    await settle()
    expect(server!.phones().map((p) => p.id)).toEqual(['phone-dad-000001'])
    expect((await fetch(`${base}/api/me`, { headers: { Authorization: `Bearer ${calls}` } })).status).toBe(401)
    expect(server!.callsPairings()).toEqual([])
    dad.close()
  })
})
