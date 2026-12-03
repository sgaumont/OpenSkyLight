import http from 'node:http'
import crypto from 'node:crypto'
import { safeStorage, shell } from 'electron'
import {
  SPOTIFY_REDIRECT_PORT,
  SPOTIFY_REDIRECT_URI,
  SPOTIFY_SCOPES,
  SPOTIFY_CONTROL_SCOPE,
  PAUSED_HOLD_MS,
  parseCurrentlyPlaying,
  parseDevice,
  sortDevices,
  type DeviceJson,
  type SpotifyDeviceDto,
  type SpotifyControl,
  type CurrentlyPlayingJson,
  type NowPlayingDto,
  type SpotifyStatus
} from '@shared/spotify'
import { LRCLIB_API, parseLrc, pickRecord, type LrclibRecord, type LyricLine } from '@shared/lyrics'
import { AppError } from './errors'

/**
 * Spotify "Now playing" for the screensaver (v0.8.226). One account, signed in with the
 * Authorization Code + PKCE flow (Client ID only, no secret) on a fixed loopback redirect that
 * must also be added to the user's Spotify app. The refresh token is encrypted with the OS key
 * store and never leaves the main process. Nothing is asked of Spotify unless the screensaver
 * asks (spotify:nowPlaying), and answers are reused for a few seconds.
 */

const KEY_CLIENT_ID = 'spotify.clientId'
const KEY_REFRESH = 'spotify.refreshTokenEnc'
const KEY_ACCOUNT = 'spotify.account'
const KEY_SHOW = 'spotify.show' // '0' = hidden; anything else = shown
const KEY_SCOPE = 'spotify.scope' // what the sign-in was granted (space-separated)
const KEY_LYRICS = 'spotify.lyrics' // '0' = no lyrics on the card; anything else = shown
/** A song with no lyrics is looked up again after this long; a failed lookup after LYRICS_RETRY_MS. */
const LYRICS_MISS_MS = 6 * 3600_000
const LYRICS_RETRY_MS = 5 * 60_000
const LYRICS_CACHE_MAX = 40
/** Spotify takes a moment to report a change made through the API. */
const SETTLE_MS = 700
const AUTH_URL = 'https://accounts.spotify.com/authorize'
const TOKEN_URL = 'https://accounts.spotify.com/api/token'
const API = 'https://api.spotify.com/v1'
const CONNECT_TIMEOUT_MS = 5 * 60_000
/** Answers younger than this are reused (a quick re-render). v0.8.235: was 4 s, which delayed a new song. */
const REUSE_MS = 1_000
/** v0.8.235: this close to the end of a song, look up the next one in the queue (lyrics + picture ready in time). */
const PREFETCH_BEFORE_END_MS = 40_000
/** Song changes kept for Settings' "how quickly" line. */
const CHANGES_KEPT = 5

type Settings = { getRaw: (key: string) => string | null; setRaw: (key: string, value: string) => void; deleteRaw: (key: string) => void }
type Fetch = typeof fetch

function encrypt(plain: string): string {
  const buf = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(plain) : Buffer.from(`plain:${plain}`, 'utf8')
  return buf.toString('base64')
}

function decrypt(b64: string): string {
  const buf = Buffer.from(b64, 'base64')
  const s = buf.toString('utf8')
  return s.startsWith('plain:') ? s.slice(6) : safeStorage.decryptString(buf)
}

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function createSpotifyService(deps: {
  settings: Settings
  fetch?: Fetch
  now?: () => number
  openExternal?: (url: string) => Promise<void> | void
  /** tests: no wait after a control */
  settleMs?: number
  /** v0.8.235: lyrics or a picture for the song on screen just arrived — the card should ask again now */
  onChange?: () => void
}) {
  const doFetch: Fetch = deps.fetch ?? fetch
  const now = deps.now ?? Date.now
  const openExternal = deps.openExternal ?? ((url: string) => shell.openExternal(url))

  let accessToken: string | null = null
  let accessExpires = 0
  let lastError: string | null = null
  let backoffUntil = 0
  let cached: { at: number; value: NowPlayingDto | null } | null = null
  let inFlight: Promise<NowPlayingDto | null> | null = null
  /** album pictures by URL (the song on screen and the next one); null = couldn't get it */
  const artCache = new Map<string, string | null>()
  const artInFlight = new Set<string>()
  /** what's on the card now, so a late picture / lyrics for it can wake the card */
  let currentArtUrl: string | null = null
  let currentLyricsKey: string | null = null
  /** the song seen last and when, to time song changes; the song whose successor was prefetched */
  let lastSeen: { key: string; at: number } | null = null
  let prefetchedFor: string | null = null
  /** recent song changes: how far into the song the card first had it, and its lyrics (ms) */
  const changes: { key: string; cardMs: number; lyricsMs: number | null }[] = []
  let connectInFlight = false
  /** after Pause on the card: keep showing the paused song until then */
  let holdUntil = 0
  /** v0.8.229: lyrics per song (null = none); `retryAt` = when a miss may be looked up again */
  const lyricsCache = new Map<string, { lines: LyricLine[] | null; retryAt: number }>()
  const lyricsInFlight = new Set<string>()

  const clientId = (): string | null => deps.settings.getRaw(KEY_CLIENT_ID) || null
  const refreshToken = (): string | null => {
    const enc = deps.settings.getRaw(KEY_REFRESH)
    if (!enc) return null
    try {
      return decrypt(enc)
    } catch {
      return null
    }
  }
  const forgetSession = (): void => {
    accessToken = null
    accessExpires = 0
    cached = null
  }

  function status(): SpotifyStatus {
    return {
      clientId: clientId(),
      connected: refreshToken() !== null,
      account: deps.settings.getRaw(KEY_ACCOUNT) || null,
      show: deps.settings.getRaw(KEY_SHOW) !== '0',
      canControl: canControl(),
      lyrics: deps.settings.getRaw(KEY_LYRICS) !== '0',
      recentChanges: changes.map(({ cardMs, lyricsMs }) => ({ cardMs, lyricsMs })),
      lastError,
      redirectUri: SPOTIFY_REDIRECT_URI
    }
  }

  function canControl(): boolean {
    return (deps.settings.getRaw(KEY_SCOPE) ?? '').split(' ').includes(SPOTIFY_CONTROL_SCOPE)
  }

  function setClientId(id: string | null): void {
    const next = id?.trim() || null
    if (next !== clientId()) {
      // tokens belong to the old app: sign out
      deps.settings.deleteRaw(KEY_REFRESH)
      deps.settings.deleteRaw(KEY_ACCOUNT)
      deps.settings.deleteRaw(KEY_SCOPE)
      forgetSession()
    }
    if (next) deps.settings.setRaw(KEY_CLIENT_ID, next)
    else deps.settings.deleteRaw(KEY_CLIENT_ID)
    lastError = null
  }

  function setShow(show: boolean): void {
    deps.settings.setRaw(KEY_SHOW, show ? '1' : '0')
    cached = null
  }

  function setLyrics(on: boolean): void {
    deps.settings.setRaw(KEY_LYRICS, on ? '1' : '0')
    cached = null
  }

  /**
   * v0.8.229: the song's synced lyrics if already known. Otherwise the lookup starts in the background and
   * this answers null; the card's next 5-second check picks them up. Never throws.
   */
  function lyricsFor(track: { title: string; firstArtist: string; album: string; durationMs: number }): LyricLine[] | null {
    if (deps.settings.getRaw(KEY_LYRICS) === '0' || !track.firstArtist) return null
    const key = lyricsKeyOf(track)
    const hit = lyricsCache.get(key)
    if (hit && (hit.lines || now() < hit.retryAt)) return hit.lines
    if (!lyricsInFlight.has(key)) {
      lyricsInFlight.add(key)
      void lookUpLyrics(track)
        .then((lines) => {
          remember(key, lines, LYRICS_MISS_MS)
          // v0.8.235: found while the song is on screen → the card asks again now, not at its next check
          if (lines && key === currentLyricsKey) changed()
        })
        .catch(() => remember(key, null, LYRICS_RETRY_MS))
        .finally(() => lyricsInFlight.delete(key))
    }
    return null
  }

  function lyricsKeyOf(track: { title: string; firstArtist: string; durationMs: number }): string {
    return `${track.firstArtist}\n${track.title}\n${Math.round(track.durationMs / 1000)}`
  }

  /** Something for the song on screen arrived late: forget the last answer and tell the card. */
  function changed(): void {
    cached = null
    deps.onChange?.()
  }

  function remember(key: string, lines: LyricLine[] | null, missMs: number): void {
    lyricsCache.delete(key)
    lyricsCache.set(key, { lines, retryAt: now() + missMs })
    while (lyricsCache.size > LYRICS_CACHE_MAX) lyricsCache.delete(lyricsCache.keys().next().value!)
  }

  /**
   * LRCLIB: the exact match (title + artist + album + length), else a search picked by length. v0.8.235: both are asked
   * at once (4 s each), so a miss on the exact one doesn't add a second wait.
   */
  async function lookUpLyrics(track: { title: string; firstArtist: string; album: string; durationMs: number }): Promise<LyricLine[] | null> {
    const ask = async (path: string, q: Record<string, string>): Promise<Response> =>
      doFetch(`${LRCLIB_API}/${path}?${new URLSearchParams(q)}`, {
        headers: { 'User-Agent': 'OpenSkyLight' },
        signal: AbortSignal.timeout(4_000)
      })
    const toLines = (r: LrclibRecord | null): LyricLine[] | null => {
      if (!r || r.instrumental) return null
      const lines = parseLrc(r.syncedLyrics)
      return lines.some((l) => l.text) ? lines : null
    }
    const exact = track.album
      ? ask('get', {
          track_name: track.title,
          artist_name: track.firstArtist,
          album_name: track.album,
          duration: String(Math.round(track.durationMs / 1000))
        }).then(async (res) => {
          if (res.ok) return toLines((await res.json()) as LrclibRecord)
          if (res.status === 404) return null
          throw new Error(`LRCLIB ${res.status}`)
        })
      : Promise.resolve(null)
    const search = ask('search', { track_name: track.title, artist_name: track.firstArtist }).then(async (res) => {
      if (!res.ok) throw new Error(`LRCLIB ${res.status}`)
      const list = (await res.json()) as LrclibRecord[]
      return toLines(pickRecord(Array.isArray(list) ? list : [], track.durationMs))
    })
    // neither may reject unhandled while the other is awaited
    search.catch(() => {})
    const first = await exact.catch(() => undefined)
    if (first) return first
    const second = await search.catch((e: unknown) => {
      if (first === undefined) throw e // both failed: a failed lookup (retried sooner than a miss)
      return null
    })
    return second
  }

  function disconnect(): void {
    deps.settings.deleteRaw(KEY_REFRESH)
    deps.settings.deleteRaw(KEY_ACCOUNT)
    deps.settings.deleteRaw(KEY_SCOPE)
    forgetSession()
    lastError = null
  }

  /** POST to the token endpoint; stores the (possibly rotated) refresh token. */
  async function tokenRequest(body: Record<string, string>): Promise<string> {
    const res = await doFetch(TOKEN_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString()
    })
    const json = (await res.json().catch(() => ({}))) as {
      access_token?: string
      refresh_token?: string
      scope?: string
      expires_in?: number
      error?: string
      error_description?: string
    }
    if (!res.ok || !json.access_token) {
      if (json.error === 'invalid_grant') {
        // revoked or expired sign-in: the user has to connect again
        deps.settings.deleteRaw(KEY_REFRESH)
        forgetSession()
        throw new AppError('SPOTIFY_SIGNED_OUT', 'Spotify sign-in expired — connect again in Settings')
      }
      throw new AppError('SPOTIFY_TOKEN', json.error_description ?? json.error ?? `Spotify sign-in error ${res.status}`)
    }
    accessToken = json.access_token
    accessExpires = now() + Math.max(60, json.expires_in ?? 3600) * 1000 - 60_000
    if (json.refresh_token) deps.settings.setRaw(KEY_REFRESH, encrypt(json.refresh_token))
    if (typeof json.scope === 'string') deps.settings.setRaw(KEY_SCOPE, json.scope)
    return accessToken
  }

  async function token(force = false): Promise<string | null> {
    if (!force && accessToken && now() < accessExpires) return accessToken
    const id = clientId()
    const rt = refreshToken()
    if (!id || !rt) return null
    return tokenRequest({ grant_type: 'refresh_token', refresh_token: rt, client_id: id })
  }

  /** Loopback PKCE sign-in: opens the browser, waits for Spotify to come back. */
  async function connect(): Promise<{ account: string }> {
    const id = clientId()
    if (!id) throw new AppError('NOT_CONFIGURED', 'Enter your Spotify app Client ID first')
    if (connectInFlight) throw new AppError('BUSY', 'A Spotify sign-in is already in progress')
    connectInFlight = true
    try {
      const verifier = b64url(crypto.randomBytes(48))
      const challenge = b64url(crypto.createHash('sha256').update(verifier).digest())
      const state = b64url(crypto.randomBytes(16))
      const code = await waitForCode(id, challenge, state)
      await tokenRequest({
        grant_type: 'authorization_code',
        code,
        redirect_uri: SPOTIFY_REDIRECT_URI,
        client_id: id,
        code_verifier: verifier
      })
      const me = await doFetch(`${API}/me`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) })
      const profile = (await me.json().catch(() => ({}))) as { display_name?: string; id?: string }
      const account = profile.display_name || profile.id || 'Spotify account'
      deps.settings.setRaw(KEY_ACCOUNT, account)
      lastError = null
      cached = null
      return { account }
    } finally {
      connectInFlight = false
    }
  }

  function waitForCode(id: string, challenge: string, state: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (url.pathname !== '/callback') {
          res.writeHead(404).end()
          return
        }
        const code = url.searchParams.get('code')
        const error = url.searchParams.get('error')
        const ok = !!code && url.searchParams.get('state') === state
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(
          `<html><body style="font-family:sans-serif;text-align:center;padding-top:4rem">
             <h2>${ok ? 'Connected!' : 'Sign-in failed'}</h2>
             <p>You can close this tab and return to your OpenSkyLight display.</p>
           </body></html>`
        )
        if (ok) {
          cleanup()
          resolve(code)
        } else if (error || code) {
          cleanup()
          reject(new AppError('AUTH_DENIED', `Spotify sign-in failed: ${error ?? 'state mismatch'}`))
        }
      })
      const timer = setTimeout(() => {
        cleanup()
        reject(new AppError('AUTH_TIMEOUT', 'Spotify sign-in timed out'))
      }, CONNECT_TIMEOUT_MS)
      function cleanup(): void {
        clearTimeout(timer)
        server.close()
      }
      server.on('error', (err: NodeJS.ErrnoException) => {
        cleanup()
        reject(
          err.code === 'EADDRINUSE'
            ? new AppError('PORT_BUSY', `Port ${SPOTIFY_REDIRECT_PORT} is in use — close whatever uses it and try again`)
            : err
        )
      })
      server.listen(SPOTIFY_REDIRECT_PORT, '127.0.0.1', () => {
        const q = new URLSearchParams({
          client_id: id,
          response_type: 'code',
          redirect_uri: SPOTIFY_REDIRECT_URI,
          code_challenge_method: 'S256',
          code_challenge: challenge,
          scope: SPOTIFY_SCOPES.join(' '),
          state
        })
        void openExternal(`${AUTH_URL}?${q.toString()}`)
      })
    })
  }

  /**
   * The album picture if already downloaded; otherwise the download starts and this answers null (the card shows ♪),
   * and the card is told to ask again once it's in. v0.8.235: the answer never waits for a picture.
   */
  function artNow(url: string | null): string | null {
    if (!url) return null
    if (artCache.has(url)) return artCache.get(url) ?? null
    fetchArt(url)
    return null
  }

  function fetchArt(url: string): void {
    if (artCache.has(url) || artInFlight.has(url)) return
    artInFlight.add(url)
    void (async () => {
      let data: string | null = null
      try {
        const res = await doFetch(url, { signal: AbortSignal.timeout(10_000) })
        if (res.ok) {
          const type = res.headers.get('content-type') ?? 'image/jpeg'
          const bytes = Buffer.from(await res.arrayBuffer())
          if (bytes.length > 0 && bytes.length < 1_000_000 && type.startsWith('image/')) data = `data:${type};base64,${bytes.toString('base64')}`
        }
      } catch {
        data = null
      }
      artCache.set(url, data)
      while (artCache.size > 4) artCache.delete(artCache.keys().next().value!)
      artInFlight.delete(url)
      if (data && url === currentArtUrl) changed()
    })()
  }

  /**
   * v0.8.235: near the end of a song, ask Spotify what's next and get its lyrics and picture now, so they're on the
   * card the moment it starts. Best effort: any failure just means the usual lookup when it starts.
   */
  async function prefetchNext(t: string): Promise<void> {
    const res = await doFetch(`${API}/me/player/queue`, {
      headers: { Authorization: `Bearer ${t}` },
      signal: AbortSignal.timeout(10_000)
    })
    if (!res.ok) return
    const body = (await res.json().catch(() => null)) as { queue?: (CurrentlyPlayingJson['item'] & { type?: string })[] } | null
    const item = body?.queue?.[0]
    if (!item || (item.type && item.type !== 'track')) return
    const next = parseCurrentlyPlaying({ is_playing: true, currently_playing_type: 'track', item })
    if (!next) return
    lyricsFor(next)
    if (next.artUrl) fetchArt(next.artUrl)
  }

  /** Song-change timing for Settings: how far into the new song the card first had it, and its lyrics. */
  function noteTiming(key: string, progressMs: number, hasLyrics: boolean): void {
    const t = now()
    const fresh = lastSeen !== null && lastSeen.key !== key && t - lastSeen.at < 15_000
    lastSeen = { key, at: t }
    if (fresh) {
      changes.unshift({ key, cardMs: progressMs, lyricsMs: hasLyrics ? progressMs : null })
      changes.length = Math.min(changes.length, CHANGES_KEPT)
    } else if (hasLyrics && changes[0]?.key === key && changes[0].lyricsMs === null) {
      changes[0].lyricsMs = progressMs
    }
  }

  async function ask(retried = false): Promise<NowPlayingDto | null> {
    const t = await token(retried)
    if (!t) return null
    // v0.8.228: the whole player state, which also names the speaker (204 = nothing anywhere)
    const res = await doFetch(`${API}/me/player`, {
      headers: { Authorization: `Bearer ${t}` },
      signal: AbortSignal.timeout(10_000)
    })
    if (res.status === 204) return null
    if (res.status === 401 && !retried) return ask(true)
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after'))
      backoffUntil = now() + (Number.isFinite(wait) && wait > 0 ? wait * 1000 : 30_000)
      throw new AppError('SPOTIFY_BUSY', 'Spotify asked us to slow down')
    }
    if (!res.ok) throw new AppError('SPOTIFY_ERROR', `Spotify error ${res.status}`)
    const json = (await res.json().catch(() => null)) as CurrentlyPlayingJson | null
    const track = parseCurrentlyPlaying(json)
    if (!track) return null
    const dev = json?.device ? parseDevice(json.device) : null
    if (track.playing) holdUntil = 0
    // paused: hidden, unless it was paused from the card in the last few minutes
    else if (now() >= holdUntil) return null
    const key = lyricsKeyOf(track)
    currentArtUrl = track.artUrl
    currentLyricsKey = key
    const lyrics = lyricsFor(track)
    noteTiming(key, track.progressMs, !!lyrics)
    if (track.playing && track.durationMs - track.progressMs < PREFETCH_BEFORE_END_MS && prefetchedFor !== key) {
      prefetchedFor = key
      void prefetchNext(t).catch(() => {})
    }
    return {
      playing: track.playing,
      controls: canControl(),
      title: track.title,
      artist: track.artist,
      art: artNow(track.artUrl),
      progressMs: track.progressMs,
      durationMs: track.durationMs,
      fetchedAt: now(),
      device: dev ? { name: dev.name, kind: dev.kind } : null,
      lyrics
    }
  }

  /** What's playing now (music only), or null. Never throws: errors land in status().lastError. */
  async function nowPlaying(): Promise<NowPlayingDto | null> {
    if (!status().show || !clientId() || !refreshToken()) return null
    const t = now()
    if (cached && t - cached.at < REUSE_MS) return cached.value
    if (t < backoffUntil) return cached?.value ?? null
    if (inFlight) return inFlight
    inFlight = ask()
      .then((value) => {
        lastError = null
        cached = { at: now(), value }
        return value
      })
      .catch((e: unknown) => {
        lastError = e instanceof Error ? e.message : String(e)
        cached = { at: now(), value: null }
        return null
      })
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }

  /**
   * Pause / Play / Next from the screensaver card (v0.8.227). Needs the control scope and Spotify Premium.
   * Returns the fresh state (asked again once Spotify has caught up); throws a readable error otherwise.
   */
  async function control(action: SpotifyControl, retried = false): Promise<NowPlayingDto | null> {
    if (!canControl()) throw new AppError('SPOTIFY_RECONNECT', 'Reconnect Spotify in Settings to turn on Pause and Next')
    const t = await token(retried)
    if (!t) throw new AppError('NOT_CONFIGURED', 'Spotify is not connected')
    const res = await doFetch(`${API}/me/player/${action}`, {
      method: action === 'next' ? 'POST' : 'PUT',
      headers: { Authorization: `Bearer ${t}` },
      signal: AbortSignal.timeout(10_000)
    })
    if (res.status === 401 && !retried) return control(action, true)
    if (!res.ok) await failed(res, 'Pause and Next need Spotify Premium')
    holdUntil = action === 'pause' ? now() + PAUSED_HOLD_MS : 0
    return fresh()
  }

  /** A refused player command → a readable error (always throws). */
  async function failed(res: Response, premiumMsg: string, restrictedMsg?: string): Promise<never> {
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string; reason?: string } }
    const reason = body.error?.reason ?? ''
    if (reason === 'PREMIUM_REQUIRED') throw new AppError('SPOTIFY_PREMIUM', premiumMsg)
    if (res.status === 404 || reason === 'NO_ACTIVE_DEVICE') {
      throw new AppError('SPOTIFY_NO_DEVICE', restrictedMsg ? 'That speaker has gone, pick another' : 'Nothing is playing on Spotify right now')
    }
    if (res.status === 429) throw new AppError('SPOTIFY_BUSY', 'Spotify asked us to slow down, try again in a moment')
    if (restrictedMsg && (res.status === 403 || reason === 'UNKNOWN')) throw new AppError('SPOTIFY_RESTRICTED', restrictedMsg)
    throw new AppError('SPOTIFY_ERROR', body.error?.message ?? `Spotify error ${res.status}`)
  }

  /** After a command: give Spotify a moment, then ask again. */
  async function fresh(): Promise<NowPlayingDto | null> {
    cached = null
    await new Promise((r) => setTimeout(r, deps.settleMs ?? SETTLE_MS))
    if (inFlight) await inFlight
    cached = null
    backoffUntil = 0
    return nowPlaying()
  }

  /** v0.8.228: the "Play on" list — Spotify Connect devices that are on and signed in now. */
  async function devices(retried = false): Promise<SpotifyDeviceDto[]> {
    if (!canControl()) throw new AppError('SPOTIFY_RECONNECT', 'Reconnect Spotify in Settings to choose a speaker')
    const t = await token(retried)
    if (!t) throw new AppError('NOT_CONFIGURED', 'Spotify is not connected')
    const res = await doFetch(`${API}/me/player/devices`, {
      headers: { Authorization: `Bearer ${t}` },
      signal: AbortSignal.timeout(10_000)
    })
    if (res.status === 401 && !retried) return devices(true)
    if (!res.ok) await failed(res, 'Choosing a speaker needs Spotify Premium')
    const body = (await res.json().catch(() => ({}))) as { devices?: DeviceJson[] }
    return sortDevices((body.devices ?? []).map(parseDevice))
  }

  /** v0.8.228: move the music to that device and keep it playing; returns the fresh state. */
  async function transfer(deviceId: string, retried = false): Promise<NowPlayingDto | null> {
    if (!canControl()) throw new AppError('SPOTIFY_RECONNECT', 'Reconnect Spotify in Settings to choose a speaker')
    const t = await token(retried)
    if (!t) throw new AppError('NOT_CONFIGURED', 'Spotify is not connected')
    const res = await doFetch(`${API}/me/player`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_ids: [deviceId], play: true }),
      signal: AbortSignal.timeout(10_000)
    })
    if (res.status === 401 && !retried) return transfer(deviceId, true)
    if (!res.ok) await failed(res, 'Choosing a speaker needs Spotify Premium', "That speaker can't be switched from here")
    holdUntil = 0
    return fresh()
  }

  return { status, setClientId, setShow, setLyrics, connect, disconnect, nowPlaying, control, devices, transfer }
}

export type SpotifyService = ReturnType<typeof createSpotifyService>
