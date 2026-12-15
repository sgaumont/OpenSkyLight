import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createReadStream, promises as fs, statSync } from 'node:fs'
import type { Readable } from 'node:stream'
import { extname, join, normalize, sep } from 'node:path'
import type { IpcChannel, IpcResult } from '@shared/ipc/contract'
import { COMPANION_CHANNELS } from '@shared/ipc/companionChannels'
import type { SettingsService } from '../services/settingsService'
import type { AndroidAppInfo } from './androidApp'
import { PHONE_APPS_PATH, findPhoneApp, type PhoneApp } from './phoneApps'
import type { CompanionGrant, CompanionTokens } from './companionTokens'
import { pickLanAddresses } from './lanAddress'
import { MAX_PHOTO_BYTES } from './photoUpload'
import { createTailscaleHttps, NO_TAILSCALE, type TailscaleHttps } from './tailscaleHttps'
import { callsOnlyPhoneId, homeNameFor, isCallsOnlyPhoneId, PHONE_ID_RE, type CallPhone, type CallQualityReport, type CallSignal } from '@shared/calls'
import { callSignalSchema } from '@shared/ipc/schemas'

const MAX_BODY_BYTES = 64 * 1024
const AUTH_FAIL_LIMIT = 30 // failures per IP per minute → 429
const AUTH_FAIL_WINDOW_MS = 60_000

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
}

export interface CompanionServerDeps {
  settings: Pick<SettingsService, 'getAll'>
  tokens: CompanionTokens
  /** The shared IPC pipeline with gate:'none' — the bearer token is the credential. */
  dispatch: (channel: IpcChannel, payload: unknown) => Promise<IpcResult<unknown>>
  version: string
  /** Directory holding the built companion web app (out/companion). */
  staticRoot: string
  /** Photos added from phones for the slideshow (absent in tests that don't need it). */
  photos?: {
    add(buf: Buffer): Promise<{ name: string; addedAt: string; duplicate?: boolean }>
    list(): Promise<{ name: string; addedAt: string }[]>
    thumb(name: string): Buffer | null
    remove(name: string): Promise<boolean>
  }
  /** Pictures sent in the family chat (v0.8.248; absent in tests that don't need them). */
  chatPhotos?: {
    add(buf: Buffer): Promise<{ name: string }>
    thumb(name: string): Buffer | null
    open(name: string): { stream: Readable; mime: string } | null
  }
  /** The Android app bundled with this build, offered for download and updates (absent = none). */
  androidApp?: () => AndroidAppInfo | null
  /** v0.8.246: other APKs offered from the phone-apps folder (absent = none) */
  phoneApps?: () => PhoneApp[]
  /** v0.8.217: the last few calls' quality reports, newest first (numbers only; absent in tests) */
  callQuality?: () => CallQualityReport[]
}

/** Where phones download the Android app from this tablet (no token: it's needed before pairing). */
export const ANDROID_APP_PATH = '/app/family-skyview.apk'

/**
 * LAN-facing HTTP server for the companion web app: serves the static mobile
 * UI and exposes an allowlisted slice of the IPC contract as POST /api/rpc/*.
 * Auth is a bearer token minted from the (PIN-gated) kiosk settings QR.
 */
/** Where the Android app's bundled phone UI runs (Capacitor's https scheme on Android). */
export const APP_ORIGIN = 'https://localhost'

export function createCompanionServer(deps: CompanionServerDeps) {
  const tailscale = createTailscaleHttps()
  let server: Server | null = null
  let boundPort: number | null = null
  let lastError: string | null = null
  const authFails = new Map<string, { count: number; windowStart: number }>()
  // phones listening on /api/events for "something changed" (instant refresh instead of the 20s poll);
  // each says which phone it is (X-Phone-Id / X-Phone-Name, v0.8.214) so a call can reach just that one.
  // v0.8.224: `pairing` = the calls-only pairing it came in with (those get call signals only)
  const listeners = new Map<ServerResponse, { phone: CallPhone | null; pairing: string | null }>()
  let calls: {
    onSignal: (phone: CallPhone, s: CallSignal) => void
    onPhoneGone: (id: string) => void
    /** a phone connected its event stream (v0.8.215: a waiting invite is handed over) */
    onPhoneArrived?: (id: string) => void
    /** every request that says which phone it is; push = its Firebase token (X-Phone-Push) when sent */
    onPhoneSeen?: (phone: CallPhone, push: string | null) => void
  } | null = null

  /** the Android app's Firebase token, sent so the tablet can ring it with the app closed (v0.8.215) */
  function pushOf(req: IncomingMessage): string | null {
    const t = String(req.headers['x-phone-push'] ?? '').trim()
    return t ? t : null
  }

  /**
   * The phone an /api/events or /api/call request comes from, or null (an older app sends none).
   * A calls-only phone (v0.8.224) is who its pairing says, whatever its headers claim: the id comes
   * from the pairing and the name is the one typed on the tablet.
   */
  function phoneOf(req: IncomingMessage, grant: CompanionGrant): CallPhone | null {
    if (grant.scope === 'calls') return { id: callsOnlyPhoneId(grant.id), name: grant.name, callsOnly: true }
    const id = String(req.headers['x-phone-id'] ?? '')
    // a calls-only phone's id is the tablet's to give: a family phone can't pose as one
    if (!PHONE_ID_RE.test(id) || isCallsOnlyPhoneId(id)) return null
    let name = 'Phone'
    try {
      name = decodeURIComponent(String(req.headers['x-phone-name'] ?? '')).trim().slice(0, 40) || 'Phone'
    } catch {
      // a badly encoded name: keep "Phone"
    }
    return { id, name }
  }
  let heartbeat: NodeJS.Timeout | null = null

  function rateLimited(ip: string): boolean {
    const now = Date.now()
    const entry = authFails.get(ip)
    if (!entry || now - entry.windowStart > AUTH_FAIL_WINDOW_MS) return false
    return entry.count >= AUTH_FAIL_LIMIT
  }

  function recordAuthFail(ip: string): void {
    const now = Date.now()
    const entry = authFails.get(ip)
    if (!entry || now - entry.windowStart > AUTH_FAIL_WINDOW_MS) {
      authFails.set(ip, { count: 1, windowStart: now })
    } else {
      entry.count += 1
    }
    // keep the map from growing unboundedly on a hostile network
    if (authFails.size > 1000) authFails.clear()
  }

  function sendJson(res: ServerResponse, status: number, body: unknown): void {
    const payload = JSON.stringify(body)
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(payload)
  }

  function readBody(req: IncomingMessage): Promise<string | null> {
    return new Promise((resolve) => {
      let size = 0
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          resolve(null)
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', () => resolve(null))
    })
  }

  /**
   * Bearer-token check shared by every /api route but health; answers the request itself on failure.
   * `need` (v0.8.224): 'calls' routes also take a calls-only pairing (the grandparents' phones);
   * everything else needs a full one. A calls-only phone asking for more gets 403 CALLS_ONLY, never
   * 401 — a 401 makes the phone app forget its pairing.
   */
  function authorize(req: IncomingMessage, res: ServerResponse, need: 'full' | 'calls' = 'full'): CompanionGrant | null {
    const ip = req.socket.remoteAddress ?? 'unknown'
    if (rateLimited(ip)) {
      sendJson(res, 429, { ok: false, error: { code: 'RATE_LIMITED', message: 'Too many attempts — wait a minute' } })
      return null
    }
    const auth = req.headers.authorization ?? ''
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
    const grant = deps.tokens.check(token)
    if (!grant) {
      recordAuthFail(ip)
      sendJson(res, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'Not paired — scan the QR code on the kiosk' } })
      return null
    }
    if (need === 'full' && grant.scope !== 'full') {
      sendJson(res, 403, { ok: false, error: { code: 'CALLS_ONLY', message: 'This phone is paired for calls only' } })
      return null
    }
    return grant
  }

  function readRaw(req: IncomingMessage, max: number): Promise<Buffer | null> {
    return new Promise((resolve) => {
      let size = 0
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > max) {
          resolve(null)
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks)))
      req.on('error', () => resolve(null))
    })
  }

  /** GET/POST /api/photos, GET /api/photos/:name/thumb, DELETE /api/photos/:name */
  async function handlePhotos(req: IncomingMessage, res: ServerResponse, name: string | null, thumb: boolean): Promise<void> {
    if (!authorize(req, res)) return
    const photos = deps.photos
    if (!photos) {
      sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Photos are not available' } })
      return
    }
    try {
      if (name === null && req.method === 'GET') {
        sendJson(res, 200, { ok: true, data: await photos.list() })
      } else if (name === null && req.method === 'POST') {
        const buf = await readRaw(req, MAX_PHOTO_BYTES)
        if (buf === null) {
          sendJson(res, 413, { ok: false, error: { code: 'TOO_LARGE', message: 'Photo too large' } })
          return
        }
        sendJson(res, 200, { ok: true, data: await photos.add(buf) })
      } else if (name !== null && thumb && req.method === 'GET') {
        const jpeg = photos.thumb(name)
        if (!jpeg) {
          res.writeHead(404).end()
          return
        }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' })
        res.end(jpeg)
      } else if (name !== null && !thumb && req.method === 'DELETE') {
        const removed = await photos.remove(name)
        sendJson(res, removed ? 200 : 404, removed ? { ok: true, data: null } : { ok: false, error: { code: 'NOT_FOUND', message: 'No such photo' } })
      } else {
        sendJson(res, 405, { ok: false, error: { code: 'METHOD', message: 'Method not allowed' } })
      }
    } catch (err) {
      sendJson(res, 400, { ok: false, error: { code: 'INVALID', message: err instanceof Error ? err.message : 'Photo rejected' } })
    }
  }

  /** POST /api/chat-photos (then chat:send with the name), GET /api/chat-photos/:name[/thumb] */
  async function handleChatPhotos(req: IncomingMessage, res: ServerResponse, name: string | null, thumb: boolean): Promise<void> {
    if (!authorize(req, res)) return
    const photos = deps.chatPhotos
    if (!photos) {
      sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Pictures are not available' } })
      return
    }
    if (name === null && req.method === 'POST') {
      const buf = await readRaw(req, MAX_PHOTO_BYTES)
      if (buf === null) {
        sendJson(res, 413, { ok: false, error: { code: 'TOO_LARGE', message: 'Picture too large' } })
        return
      }
      try {
        sendJson(res, 200, { ok: true, data: await photos.add(buf) })
      } catch (err) {
        sendJson(res, 400, { ok: false, error: { code: 'INVALID', message: err instanceof Error ? err.message : 'Picture rejected' } })
      }
      return
    }
    if (name === null || req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: { code: 'METHOD', message: 'Method not allowed' } })
      return
    }
    // a picture never changes under its name
    const headers = { 'Cache-Control': 'private, max-age=604800, immutable' }
    if (thumb) {
      const jpeg = photos.thumb(name)
      if (jpeg) res.writeHead(200, { ...headers, 'Content-Type': 'image/jpeg' }).end(jpeg)
      else res.writeHead(404).end()
      return
    }
    const file = photos.open(name)
    if (!file) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { ...headers, 'Content-Type': file.mime })
    file.stream.on('error', () => res.destroy())
    res.on('close', () => file.stream.destroy())
    file.stream.pipe(res)
  }

  async function handleRpc(req: IncomingMessage, res: ServerResponse, channelRaw: string): Promise<void> {
    if (!authorize(req, res)) return
    const channel = decodeURIComponent(channelRaw) as IpcChannel
    if (!COMPANION_CHANNELS.has(channel)) {
      sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown channel' } })
      return
    }
    const body = await readBody(req)
    if (body === null) {
      sendJson(res, 413, { ok: false, error: { code: 'TOO_LARGE', message: 'Request too large' } })
      return
    }
    let payload: unknown
    try {
      payload = body.trim() === '' ? undefined : JSON.parse(body)
    } catch {
      sendJson(res, 400, { ok: false, error: { code: 'INVALID', message: 'Body must be JSON' } })
      return
    }
    const result = await deps.dispatch(channel, payload)
    sendJson(res, 200, result)
  }

  async function serveStatic(res: ServerResponse, urlPath: string): Promise<void> {
    // strip query, normalize, and refuse anything that escapes the root
    const clean = normalize(decodeURIComponent(urlPath.split('?')[0])).replace(/^(\.\.[/\\])+/, '')
    let filePath = join(deps.staticRoot, clean)
    if (!filePath.startsWith(deps.staticRoot + sep) && filePath !== deps.staticRoot) {
      res.writeHead(403).end()
      return
    }
    if (urlPath === '/' || urlPath === '') filePath = join(deps.staticRoot, 'index.html')
    let data: Buffer
    try {
      data = await fs.readFile(filePath)
    } catch {
      // SPA fallback: unknown non-asset paths get the shell
      if (extname(filePath) === '') {
        try {
          data = await fs.readFile(join(deps.staticRoot, 'index.html'))
          filePath = 'index.html'
        } catch {
          res.writeHead(404).end('Not found')
          return
        }
      } else {
        res.writeHead(404).end('Not found')
        return
      }
    }
    const ext = extname(filePath) || '.html'
    const headers: Record<string, string> = { 'Content-Type': MIME[ext] ?? 'application/octet-stream' }
    if (ext === '.html') {
      headers['Cache-Control'] = 'no-store'
      headers['Content-Security-Policy'] =
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'"
    } else if (clean.includes('assets')) {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable' // vite hashes asset names
    } else {
      headers['Cache-Control'] = 'no-cache'
    }
    res.writeHead(200, headers)
    res.end(data)
  }

  /** GET /api/events: a stream of `data: {"domain":…}` lines, one per kiosk data change. */
  function handleEvents(req: IncomingMessage, res: ServerResponse): void {
    const grant = authorize(req, res, 'calls')
    if (!grant) return
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    })
    res.write(': connected\n\n')
    const phone = phoneOf(req, grant)
    listeners.set(res, { phone, pairing: grant.scope === 'calls' ? grant.id : null })
    if (phone) {
      calls?.onPhoneSeen?.(phone, pushOf(req))
      calls?.onPhoneArrived?.(phone.id)
    }
    // a comment every 25s keeps phones and Wi-Fi/Tailscale paths from dropping an idle stream
    heartbeat ??= setInterval(() => {
      for (const l of listeners.keys()) l.write(': ping\n\n')
    }, 25_000)
    req.on('close', () => {
      listeners.delete(res)
      if (phone) calls?.onPhoneGone(phone.id)
      if (listeners.size === 0 && heartbeat) {
        clearInterval(heartbeat)
        heartbeat = null
      }
    })
  }

  /**
   * GET /api/addresses: every way to reach this kiosk — home Wi-Fi first, then the Tailscale https
   * one — so the Android app can switch between them as the phone leaves and comes home.
   */
  async function handleAddresses(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!authorize(req, res, 'calls')) return
    const ts = await secure()
    sendJson(res, 200, { lan: getStatus().urls, secure: ts.host && ts.serving ? `https://${ts.host}/` : null })
  }

  /** GET /app/family-skyview.apk: the Android app, for a phone's browser (first install) or the app (update). */
  function serveAndroidApp(res: ServerResponse): void {
    const a = deps.androidApp?.() ?? null
    if (!a) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('This tablet build has no Android app')
      return
    }
    res.writeHead(200, {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': String(a.sizeBytes),
      'Content-Disposition': `attachment; filename="Family-Skyview-${a.version}.apk"`,
      'Cache-Control': 'no-cache'
    })
    const stream = createReadStream(a.path)
    stream.on('error', () => res.destroy())
    // a phone that walks out of Wi-Fi range mid-download mustn't leave the file open
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  }

  /** GET /app/more/<file>.apk (v0.8.246): another app from the phone-apps folder, no token. */
  function servePhoneApp(res: ServerResponse, a: PhoneApp): void {
    let size: number
    try {
      size = statSync(a.path).size
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not here any more')
      return
    }
    res.writeHead(200, {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': String(size),
      'Content-Disposition': `attachment; filename="${a.file.replace(/\.apk$/i, '')}-${a.version}.apk"`,
      'Cache-Control': 'no-cache'
    })
    const stream = createReadStream(a.path)
    stream.on('error', () => res.destroy())
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  }

  /** Tell every listening phone that a data domain changed (they refetch). Not calls-only phones. */
  function push(domain: string): void {
    const line = `data: ${JSON.stringify({ domain })}\n\n`
    for (const [l, who] of listeners) if (!who.pairing) l.write(line)
  }

  /** A call signal for one phone's open app; false when that phone isn't listening. */
  function pushCall(phoneId: string, signal: CallSignal): boolean {
    const line = `data: ${JSON.stringify({ call: signal })}\n\n`
    let sent = false
    for (const [res, { phone }] of listeners) {
      if (phone?.id !== phoneId) continue
      res.write(line)
      sent = true
    }
    return sent
  }

  /** The phones with the app open now (one entry per phone, newest name). */
  function phones(): CallPhone[] {
    const byId = new Map<string, CallPhone>()
    for (const { phone } of listeners.values()) if (phone) byId.set(phone.id, phone)
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  /** POST /api/call: a phone's call signal (invite / accept / decline / end). */
  async function handleCall(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const grant = authorize(req, res, 'calls')
    if (!grant) return
    const phone = phoneOf(req, grant)
    const raw = await readBody(req)
    let parsed: unknown = null
    try {
      parsed = raw ? JSON.parse(raw) : null
    } catch {
      parsed = null
    }
    const signal = callSignalSchema.safeParse(parsed)
    if (!phone || !signal.success || !calls) {
      sendJson(res, 400, { ok: false, error: { code: 'INVALID', message: 'Not a call signal' } })
      return
    }
    calls.onPhoneSeen?.(phone, pushOf(req))
    calls.onSignal(phone, signal.data)
    sendJson(res, 200, { ok: true, data: null })
  }

  function onRequest(req: IncomingMessage, res: ServerResponse): void {
    const url = req.url ?? '/'
    // the Android app (Family Skyview) runs its bundled copy of the phone UI at https://localhost
    // and calls the kiosk from there — the one other page allowed to (the web app is same-origin)
    if (req.headers.origin === APP_ORIGIN && url.startsWith('/api/')) {
      res.setHeader('Access-Control-Allow-Origin', APP_ORIGIN)
      res.setHeader('Vary', 'Origin')
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST, DELETE',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Phone-Id, X-Phone-Name, X-Phone-Push',
          'Access-Control-Max-Age': '600'
        })
        res.end()
        return
      }
    }
    if (url === '/api/addresses' && req.method === 'GET') {
      void handleAddresses(req, res)
      return
    }
    if (url === '/api/events' && req.method === 'GET') {
      handleEvents(req, res)
      return
    }
    if (url === '/api/call' && req.method === 'POST') {
      void handleCall(req, res)
      return
    }
    // v0.8.224: what this phone's pairing allows, and what it calls the tablet ("Home" / "Family")
    if (url === '/api/me' && req.method === 'GET') {
      const grant = authorize(req, res, 'calls')
      if (!grant) return
      const callsOnly = grant.scope === 'calls'
      sendJson(res, 200, { scope: grant.scope, name: callsOnly ? grant.name : null, home: homeNameFor({ callsOnly }) })
      return
    }
    if (url === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, { app: 'openskylight', version: deps.version })
      return
    }
    // how the last calls sounded at each end (v0.8.217): no token, like /api/health, so a dev PC on the
    // home network can read it; numbers and times only (no names, numbers or addresses)
    if (url === '/api/call-quality' && req.method === 'GET') {
      sendJson(res, 200, { reports: deps.callQuality?.() ?? [] })
      return
    }
    // which Android app this tablet hands out: the app compares it with its own version to offer updates
    if (url === '/api/app-info' && req.method === 'GET') {
      const a = deps.androidApp?.() ?? null
      sendJson(res, 200, { android: a ? { version: a.version, sizeBytes: a.sizeBytes, path: ANDROID_APP_PATH } : null })
      return
    }
    if (url.split('?')[0] === ANDROID_APP_PATH && req.method === 'GET') {
      serveAndroidApp(res)
      return
    }
    // v0.8.247: the other phone apps on offer, so a sideloaded app can check for its own update (no token:
    // those apps are never paired). Matched by `file`, the APK's name in phone-apps/.
    if (url.split('?')[0] === '/api/phone-apps' && req.method === 'GET') {
      sendJson(res, 200, { apps: phoneAppsInfo().map((p) => ({ file: p.file, ...p.info })) })
      return
    }
    if (url.startsWith(PHONE_APPS_PATH) && req.method === 'GET') {
      const a = findPhoneApp(deps.phoneApps?.() ?? [], url.split('?')[0])
      if (a) servePhoneApp(res, a)
      else res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No such app on this tablet')
      return
    }
    const rpcMatch = url.match(/^\/api\/rpc\/([^/?]+)$/)
    if (rpcMatch) {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: { code: 'METHOD', message: 'POST only' } })
        return
      }
      void handleRpc(req, res, rpcMatch[1])
      return
    }
    const photoMatch = url.match(/^\/api\/photos(?:\/([^/?]+)(\/thumb)?)?(?:\?.*)?$/)
    if (photoMatch) {
      void handlePhotos(req, res, photoMatch[1] ? decodeURIComponent(photoMatch[1]) : null, !!photoMatch[2])
      return
    }
    const chatPhotoMatch = url.match(/^\/api\/chat-photos(?:\/([\w.-]+)(\/thumb)?)?$/)
    if (chatPhotoMatch) {
      void handleChatPhotos(req, res, chatPhotoMatch[1] ?? null, !!chatPhotoMatch[2])
      return
    }
    if (url.startsWith('/api/')) {
      sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown endpoint' } })
      return
    }
    if (req.method !== 'GET') {
      res.writeHead(405).end()
      return
    }
    void serveStatic(res, url)
  }

  function start(port: number): void {
    if (server) return
    lastError = null
    const srv = createServer(onRequest)
    srv.on('error', (err: NodeJS.ErrnoException) => {
      lastError =
        err.code === 'EADDRINUSE' ? `Port ${port} is already in use — pick another port` : (err.message ?? 'Server error')
      console.error('[companion] server error:', err)
      srv.close()
      if (server === srv) {
        server = null
        boundPort = null
      }
    })
    srv.listen(port, '0.0.0.0', () => {
      const addr = srv.address()
      boundPort = typeof addr === 'object' && addr ? addr.port : port
      console.log(`[companion] serving on 0.0.0.0:${boundPort}`)
    })
    server = srv
  }

  function stop(): void {
    for (const l of listeners.keys()) l.end()
    listeners.clear()
    if (heartbeat) clearInterval(heartbeat)
    heartbeat = null
    server?.close()
    server = null
    boundPort = null
  }

  /** Reconcile the server with settings — called at boot and on every settings:set. */
  function applySettings(): void {
    const { enabled, port } = deps.settings.getAll().companion
    if (!enabled) {
      stop()
      return
    }
    if (server && boundPort === port) return
    stop()
    start(port)
  }

  function getStatus(): {
    running: boolean
    port: number
    urls: string[]
    pairedCount: number
    lastError: string | null
    androidApp: { version: string; sizeBytes: number; path: string } | null
    phoneApps: { name: string; version: string; sizeBytes: number; path: string }[]
  } {
    const { port } = deps.settings.getAll().companion
    const running = server !== null && boundPort !== null
    const a = deps.androidApp?.() ?? null
    return {
      running,
      port,
      urls: running ? pickLanAddresses().map((ip) => `http://${ip}:${boundPort}/`) : [],
      pairedCount: deps.tokens.count(),
      lastError,
      androidApp: a ? { version: a.version, sizeBytes: a.sizeBytes, path: ANDROID_APP_PATH } : null,
      phoneApps: phoneAppsInfo().map((p) => p.info)
    }
  }

  function phoneAppsInfo(): { file: string; info: { name: string; version: string; sizeBytes: number; path: string } }[] {
    return (deps.phoneApps?.() ?? []).map((p) => ({
      file: p.file,
      info: { name: p.name, version: p.version, sizeBytes: p.sizeBytes, path: PHONE_APPS_PATH + encodeURIComponent(p.file) }
    }))
  }

  /** The secure Tailscale address (needed for phone notifications), when Tailscale is here. */
  function secure(): Promise<TailscaleHttps> {
    return server !== null && boundPort !== null ? tailscale(boundPort) : Promise.resolve(NO_TAILSCALE)
  }

  /** Mint a pairing URL — token rides in the fragment so it never reaches server logs. */
  function issueToken(): { url: string } {
    const { port } = deps.settings.getAll().companion
    const token = deps.tokens.issue()
    const [best] = pickLanAddresses()
    return { url: `http://${best ?? 'localhost'}:${boundPort ?? port}/#t=${token}` }
  }

  function unpairAll(): void {
    deps.tokens.revokeAll()
  }

  /**
   * v0.8.224: a calls-only pairing for one named phone (the grandparents'): the QR link, like
   * issueToken's, and the pairing's id (its phone's call id is callsOnlyPhoneId(id)).
   */
  function issueCallsToken(name: string): { url: string; id: string } {
    const { port } = deps.settings.getAll().companion
    const { id, token } = deps.tokens.issueCalls(name)
    const [best] = pickLanAddresses()
    return { url: `http://${best ?? 'localhost'}:${boundPort ?? port}/#t=${token}`, id }
  }

  /** Remove a calls-only pairing; that phone's open connection is closed at once. */
  function removeCallsPairing(id: string): boolean {
    const removed = deps.tokens.removeCalls(id)
    for (const [l, who] of listeners) if (who.pairing === id) l.end()
    return removed
  }

  return {
    applySettings,
    getStatus,
    secure,
    issueToken,
    unpairAll,
    issueCallsToken,
    removeCallsPairing,
    /** the calls-only pairings, oldest first */
    callsPairings: () => deps.tokens.listCalls(),
    push,
    pushCall,
    phones,
    /** who handles the phones' call signals (the call hub, wired in index.ts) */
    setCallHandler(h: typeof calls): void {
      calls = h
    },
    stop,
    shutdown: stop
  }
}

export type CompanionServer = ReturnType<typeof createCompanionServer>
