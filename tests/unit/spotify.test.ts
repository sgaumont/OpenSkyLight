import { describe, expect, it, vi } from 'vitest'

// tokens are encrypted with Electron's OS key store; in tests, store them plain
vi.mock('electron', () => ({ safeStorage: { isEncryptionAvailable: () => false }, shell: { openExternal: () => undefined } }))

import { createSpotifyService } from '../../src/main/services/spotifyService'
import {
  NOW_PLAYING_POLL_MS,
  nextAskIn,
  PAUSED_HOLD_MS,
  deviceKind,
  formatTrackTime,
  parseCurrentlyPlaying,
  parseDevice,
  pickArt,
  progressNow,
  sortDevices,
  type CurrentlyPlayingJson
} from '../../src/shared/spotify'
import { screensaverShouldShow } from '../../src/shared/screensaverHold'
import { spotifyClientIdSchema } from '../../src/shared/ipc/schemas'
import { cardLines, lineAt, parseLrc, pickRecord, screenLines } from '../../src/shared/lyrics'

const TRACK: CurrentlyPlayingJson = {
  is_playing: true,
  progress_ms: 30_000,
  currently_playing_type: 'track',
  item: {
    name: 'Song A',
    duration_ms: 200_000,
    artists: [{ name: 'Band' }, { name: 'Guest' }],
    album: {
      images: [
        { url: 'https://i.example/640', width: 640 },
        { url: 'https://i.example/300', width: 300 },
        { url: 'https://i.example/64', width: 64 }
      ]
    }
  }
}

describe('what counts as playing (music only)', () => {
  it('a playing track → title, artists, smallest ≥128px picture', () => {
    expect(parseCurrentlyPlaying(TRACK)).toEqual({
      playing: true,
      title: 'Song A',
      artist: 'Band, Guest',
      firstArtist: 'Band',
      album: '',
      artUrl: 'https://i.example/300',
      progressMs: 30_000,
      durationMs: 200_000
    })
  })
  it('paused = the track, not playing; podcast, ad, nothing → null', () => {
    expect(parseCurrentlyPlaying({ ...TRACK, is_playing: false })?.playing).toBe(false)
    expect(parseCurrentlyPlaying({ ...TRACK, currently_playing_type: 'episode' })).toBeNull()
    expect(parseCurrentlyPlaying({ ...TRACK, currently_playing_type: 'ad', item: null })).toBeNull()
    expect(parseCurrentlyPlaying({ is_playing: true, currently_playing_type: 'track', item: null })).toBeNull()
    expect(parseCurrentlyPlaying(null)).toBeNull()
  })
  it('pictures: only small ones → the largest; none → null', () => {
    expect(pickArt([{ url: 'a', width: 64 }, { url: 'b', width: 100 }])).toBe('b')
    expect(pickArt([])).toBeNull()
  })
})

describe('progress bar', () => {
  it('moves on from the last report and stops at the end', () => {
    const np = { progressMs: 10_000, durationMs: 20_000, fetchedAt: 1_000 }
    expect(progressNow(np, 4_000)).toBe(13_000)
    expect(progressNow(np, 100_000)).toBe(20_000)
    expect(progressNow(np, 0)).toBe(10_000) // clock behind: never backwards
    expect(progressNow({ ...np, playing: false }, 4_000)).toBe(10_000) // paused: stays put
  })
})

describe('client id validation', () => {
  it('accepts a Spotify client id, refuses junk', () => {
    expect(spotifyClientIdSchema.safeParse({ clientId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' }).success).toBe(true)
    expect(spotifyClientIdSchema.safeParse({ clientId: null }).success).toBe(true)
    expect(spotifyClientIdSchema.safeParse({ clientId: 'not an id!' }).success).toBe(false)
  })
})

function memSettings(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return {
    map: m,
    getRaw: (k: string) => m.get(k) ?? null,
    setRaw: (k: string, v: string) => void m.set(k, v),
    deleteRaw: (k: string) => void m.delete(k)
  }
}
const plain = (s: string) => Buffer.from(`plain:${s}`, 'utf8').toString('base64')
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

function setup(replies: ((url: string, init?: RequestInit) => Response)[], opts: { lyrics?: boolean; onChange?: () => void } = {}) {
  const settings = memSettings({
    'spotify.clientId': 'abcdefabcdefabcdef',
    'spotify.refreshTokenEnc': plain('rt-1'),
    'spotify.scope': 'user-read-currently-playing user-read-playback-state user-modify-playback-state',
    // lyrics are looked up in the background: off unless a test is about them
    'spotify.lyrics': opts.lyrics ? '1' : '0'
  })
  const calls: string[] = []
  let t = 1_000_000
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    calls.push(u)
    const next = replies.shift()
    if (!next) throw new Error(`unexpected fetch ${u}`)
    return next(u, init)
  })
  const svc = createSpotifyService({ settings, fetch: fetchFn as unknown as typeof fetch, now: () => t, settleMs: 0, onChange: opts.onChange })
  return { svc, settings, calls, advance: (ms: number) => (t += ms) }
}
/** let background work (picture, lyrics, prefetch) finish */
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}
const tokenOk = (rotated?: string) => () => json(200, { access_token: 'at', expires_in: 3600, ...(rotated ? { refresh_token: rotated } : {}) })
const image = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } })

describe('spotify service', () => {
  it('refreshes, asks; the picture follows without holding up the song (v0.8.235); keeps a rotated refresh token', async () => {
    const changed = vi.fn()
    const { svc, settings, calls, advance } = setup([tokenOk('rt-2'), () => json(200, TRACK), image, () => json(200, TRACK), () => json(200, TRACK)], {
      onChange: changed
    })
    const np = await svc.nowPlaying()
    expect(np?.title).toBe('Song A')
    expect(np?.art).toBeNull() // not waited for
    expect(settings.map.get('spotify.refreshTokenEnc')).toBe(plain('rt-2'))
    await flush()
    expect(changed).toHaveBeenCalledTimes(1) // the card is told to ask again
    expect((await svc.nowPlaying())?.art).toBe('data:image/jpeg;base64,AQID')
    // a second ask within 1 s is answered from memory
    await svc.nowPlaying()
    expect(calls).toHaveLength(4)
    advance(2_000)
    const again = await svc.nowPlaying()
    expect(again?.art).toBe('data:image/jpeg;base64,AQID') // same picture: not downloaded again
    expect(calls.filter((c) => c.includes('i.example'))).toHaveLength(1)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('204 = nothing playing', async () => {
    const { svc } = setup([tokenOk(), () => new Response(null, { status: 204 })])
    expect(await svc.nowPlaying()).toBeNull()
    expect(svc.status().lastError).toBeNull()
  })

  it('401 → new access token and one retry', async () => {
    const { svc, calls } = setup([tokenOk(), () => json(401, {}), tokenOk(), () => json(200, { ...TRACK, item: { ...TRACK.item, album: { images: [] } } })])
    expect((await svc.nowPlaying())?.title).toBe('Song A')
    expect(calls.filter((c) => c.includes('/api/token'))).toHaveLength(2)
  })

  it('429 → waits Retry-After before asking again', async () => {
    const { svc, calls, advance } = setup([tokenOk(), () => json(429, {}, { 'retry-after': '20' }), () => new Response(null, { status: 204 })])
    expect(await svc.nowPlaying()).toBeNull()
    expect(svc.status().lastError).toMatch(/slow down/)
    advance(10_000)
    await svc.nowPlaying()
    expect(calls).toHaveLength(2) // still backing off
    advance(15_000)
    await svc.nowPlaying()
    expect(calls).toHaveLength(3)
  })

  it('a revoked sign-in signs out and says so', async () => {
    const { svc, settings } = setup([() => json(400, { error: 'invalid_grant' })])
    expect(await svc.nowPlaying()).toBeNull()
    expect(settings.map.has('spotify.refreshTokenEnc')).toBe(false)
    expect(svc.status().connected).toBe(false)
    expect(svc.status().lastError).toMatch(/connect again/)
  })

  it('turned off or not set up → never asks Spotify', async () => {
    const { svc, calls } = setup([])
    svc.setShow(false)
    expect(await svc.nowPlaying()).toBeNull()
    svc.setShow(true)
    svc.setClientId('ffffffffffffffffffff') // a different app signs out
    expect(svc.status().connected).toBe(false)
    expect(await svc.nowPlaying()).toBeNull()
    expect(calls).toHaveLength(0)
  })
})

const PAUSED: CurrentlyPlayingJson = { ...TRACK, is_playing: false }
const noContent = () => new Response(null, { status: 204 })

describe('pause / play / next (v0.8.227)', () => {
  it('a pause made elsewhere hides the card', async () => {
    const { svc } = setup([tokenOk(), () => json(200, PAUSED)])
    expect(await svc.nowPlaying()).toBeNull()
  })

  it('Pause from the card keeps it up, paused, for 5 minutes', async () => {
    const { svc, calls, advance } = setup([tokenOk(), noContent, () => json(200, PAUSED), image, () => json(200, PAUSED), () => json(200, PAUSED)])
    const after = await svc.control('pause')
    expect(calls[1]).toMatch(/\/me\/player\/pause$/)
    expect(after?.playing).toBe(false)
    expect(after?.controls).toBe(true)
    advance(PAUSED_HOLD_MS - 10_000)
    expect((await svc.nowPlaying())?.playing).toBe(false)
    advance(20_000)
    expect(await svc.nowPlaying()).toBeNull() // hold over: hidden as usual
    expect(svc.status().lastError).toBeNull()
    expect(calls).toHaveLength(6)
  })

  it('Play and Next', async () => {
    const { svc, calls } = setup([tokenOk(), noContent, () => json(200, TRACK), image, noContent, () => json(200, TRACK)])
    expect((await svc.control('play'))?.playing).toBe(true)
    await svc.control('next')
    expect(calls.filter((c) => c.includes('/me/player/play'))).toHaveLength(1)
    expect(calls.filter((c) => c.includes('/me/player/next'))).toHaveLength(1)
  })

  it('readable errors: Premium, no device, old sign-in without the scope', async () => {
    const premium = setup([tokenOk(), () => json(403, { error: { status: 403, message: 'x', reason: 'PREMIUM_REQUIRED' } })])
    await expect(premium.svc.control('pause')).rejects.toThrow(/Premium/)
    const nodev = setup([tokenOk(), () => json(404, { error: { status: 404, message: 'x', reason: 'NO_ACTIVE_DEVICE' } })])
    await expect(nodev.svc.control('next')).rejects.toThrow(/Nothing is playing/)
    const old = setup([])
    old.settings.map.set('spotify.scope', 'user-read-currently-playing user-read-playback-state')
    expect(old.svc.status().canControl).toBe(false)
    await expect(old.svc.control('pause')).rejects.toThrow(/Reconnect/)
    expect(old.calls).toHaveLength(0)
  })

  it('a refreshed token records the granted scope', async () => {
    const { svc, settings } = setup([() => json(200, { access_token: 'at', expires_in: 3600, scope: 'user-read-currently-playing' }), noContent])
    await svc.nowPlaying()
    expect(settings.map.get('spotify.scope')).toBe('user-read-currently-playing')
    expect(svc.status().canControl).toBe(false)
  })
})

describe('screensaver stays up through a card button tap', () => {
  const base = { enabled: true, showing: true, idleMinutes: 10 }
  it('idle long enough → on; disabled → off', () => {
    expect(screensaverShouldShow({ ...base, showing: false, idleSeconds: 600, sinceControlMs: Infinity })).toBe(true)
    expect(screensaverShouldShow({ ...base, enabled: false, idleSeconds: 9999, sinceControlMs: Infinity })).toBe(false)
  })
  it('the last touch was a card button → stays; any later touch → closes', () => {
    // tapped Next 3 s ago, no input since (idle 3 s)
    expect(screensaverShouldShow({ ...base, idleSeconds: 3, sinceControlMs: 3_400 })).toBe(true)
    // the IPC arrived a moment after the touch
    expect(screensaverShouldShow({ ...base, idleSeconds: 4, sinceControlMs: 3_000 })).toBe(true)
    // a different touch 1 s ago, card button 8 s ago
    expect(screensaverShouldShow({ ...base, idleSeconds: 1, sinceControlMs: 8_000 })).toBe(false)
    // a normal touch with no card tap ever
    expect(screensaverShouldShow({ ...base, idleSeconds: 1, sinceControlMs: Infinity })).toBe(false)
    // not showing: a card tap can't start it
    expect(screensaverShouldShow({ ...base, showing: false, idleSeconds: 3, sinceControlMs: 3_000 })).toBe(false)
  })
})

describe('speaker picker (v0.8.228)', () => {
  it('device types → icons; no id = cannot be picked; playing one first, then A–Z', () => {
    expect(['Speaker', 'AVR', 'CastAudio', 'Unknown', undefined].map(deviceKind)).toEqual(['speaker', 'speaker', 'speaker', 'speaker', 'speaker'])
    expect(['TV', 'STB', 'CastVideo', 'GameConsole'].map(deviceKind)).toEqual(['tv', 'tv', 'tv', 'tv'])
    expect([deviceKind('Smartphone'), deviceKind('Tablet'), deviceKind('Computer')]).toEqual(['phone', 'tablet', 'computer'])
    expect(parseDevice({ id: 'k', name: 'Kitchen', type: 'Speaker', is_active: false, is_restricted: false })).toEqual({
      id: 'k',
      name: 'Kitchen',
      kind: 'speaker',
      typeLabel: 'Speaker',
      active: false,
      restricted: false
    })
    expect(parseDevice({ id: null, name: 'Car', type: 'Automobile' }).restricted).toBe(true)
    const sorted = sortDevices([
      parseDevice({ id: 'b', name: 'bedroom' }),
      parseDevice({ id: 'z', name: 'Zulu TV', type: 'TV', is_active: true }),
      parseDevice({ id: 'a', name: 'Attic' })
    ])
    expect(sorted.map((d) => d.id)).toEqual(['z', 'a', 'b'])
  })

  it('times on the card', () => {
    expect(formatTrackTime(63_400)).toBe('1:03')
    expect(formatTrackTime(185_000)).toBe('3:05')
    expect(formatTrackTime(3_723_000)).toBe('1:02:03')
  })

  it('the card asks the whole player state and names the speaker', async () => {
    const { svc, calls } = setup([tokenOk(), () => json(200, { ...TRACK, device: { id: 'tv1', name: 'Living room TV', type: 'TV', is_active: true } }), image])
    const np = await svc.nowPlaying()
    expect(calls[1]).toMatch(/\/v1\/me\/player$/)
    expect(np?.device).toEqual({ name: 'Living room TV', kind: 'tv' })
  })

  it('lists the devices, playing one first', async () => {
    const { svc, calls } = setup([
      tokenOk(),
      () =>
        json(200, {
          devices: [
            { id: 'p', name: 'Phone', type: 'Smartphone', is_active: false },
            { id: 'k', name: 'Kitchen', type: 'Speaker', is_active: true },
            { id: 'x', name: 'Locked box', type: 'Speaker', is_restricted: true }
          ]
        })
    ])
    const list = await svc.devices()
    expect(calls[1]).toMatch(/\/me\/player\/devices$/)
    expect(list.map((d) => [d.name, d.active, d.restricted])).toEqual([
      ['Kitchen', true, false],
      ['Locked box', false, true],
      ['Phone', false, false]
    ])
  })

  it('moving the music: PUT /me/player with the device and play, then the fresh state', async () => {
    const bodies: string[] = []
    const { svc, calls } = setup([
      tokenOk(),
      (_u, init) => {
        expect(init?.method).toBe('PUT')
        bodies.push(String(init?.body))
        return noContent()
      },
      () => json(200, { ...TRACK, device: { id: 'k', name: 'Kitchen', type: 'Speaker', is_active: true } }),
      image
    ])
    const after = await svc.transfer('k')
    expect(calls[1]).toMatch(/\/me\/player$/)
    expect(JSON.parse(bodies[0])).toEqual({ device_ids: ['k'], play: true })
    expect(after?.device?.name).toBe('Kitchen')
  })

  it('moving the music: readable errors; old sign-in never asks', async () => {
    const premium = setup([tokenOk(), () => json(403, { error: { status: 403, message: 'x', reason: 'PREMIUM_REQUIRED' } })])
    await expect(premium.svc.transfer('k')).rejects.toThrow(/Premium/)
    const locked = setup([tokenOk(), () => json(403, { error: { status: 403, message: 'Restriction violated', reason: 'UNKNOWN' } })])
    await expect(locked.svc.transfer('k')).rejects.toThrow(/can't be switched/)
    const gone = setup([tokenOk(), () => json(404, { error: { status: 404, message: 'Device not found' } })])
    await expect(gone.svc.transfer('k')).rejects.toThrow(/gone/)
    const old = setup([])
    old.settings.map.set('spotify.scope', 'user-read-currently-playing user-read-playback-state')
    await expect(old.svc.devices()).rejects.toThrow(/Reconnect/)
    await expect(old.svc.transfer('k')).rejects.toThrow(/Reconnect/)
    expect(old.calls).toHaveLength(0)
  })
})

describe('lyrics (v0.8.229)', () => {
  const LRC = '[00:01.00] First line\n[00:04.50]Second line\n[00:08.00]\n[00:10.2][00:20.25] Chorus\n[ar: someone]\nnot a line'

  it('parses LRC: several stamps, gaps, junk skipped, sorted', () => {
    expect(parseLrc(LRC)).toEqual([
      { ms: 1000, text: 'First line' },
      { ms: 4500, text: 'Second line' },
      { ms: 8000, text: '' },
      { ms: 10_200, text: 'Chorus' },
      { ms: 20_250, text: 'Chorus' }
    ])
    expect(parseLrc(null)).toEqual([])
  })

  it('the line being sung and the next words', () => {
    const lines = parseLrc(LRC)
    expect(lineAt(lines, 500)).toBe(-1)
    expect(lineAt(lines, 4500)).toBe(1)
    expect(lineAt(lines, 99_000)).toBe(4)
    expect(cardLines(lines, 500)).toEqual({ now: '♪', next: 'First line' })
    expect(cardLines(lines, 5000)).toEqual({ now: 'Second line', next: 'Chorus' }) // skips the gap
    expect(cardLines(lines, 9000)).toEqual({ now: '♪', next: 'Chorus' })
    expect(cardLines(lines, 30_000)).toEqual({ now: 'Chorus', next: '' })
  })

  it('full screen (v0.8.230): two sung lines, the one being sung, three to come; gaps left out', () => {
    const lines = parseLrc('[00:01]a\n[00:02]b\n[00:03]\n[00:04]c\n[00:05]d\n[00:06]e\n[00:07]f\n[00:08]g')
    const pick = (ms: number) => screenLines(lines, ms).map((r) => `${r.role}:${r.text}`)
    expect(pick(500)).toEqual(['now:♪', 'next:a', 'next:b', 'next:c'])
    expect(pick(3500)).toEqual(['past:a', 'past:b', 'now:♪', 'next:c', 'next:d', 'next:e'])
    expect(pick(5000)).toEqual(['past:b', 'past:c', 'now:d', 'next:e', 'next:f', 'next:g'])
    expect(pick(9000)).toEqual(['past:e', 'past:f', 'now:g'])
  })

  it('search results: closest length with synced lyrics, within 3 s', () => {
    const recs = [
      { duration: 200, syncedLyrics: null },
      { duration: 204.5, syncedLyrics: '[00:01.00]far' },
      { duration: 201, syncedLyrics: '[00:01.00]near' },
      { duration: 199.5, syncedLyrics: '[00:01.00]nearest' }
    ]
    expect(pickRecord(recs, 200_000)?.syncedLyrics).toContain('nearest')
    expect(pickRecord([{ duration: 210, syncedLyrics: '[00:01.00]x' }], 200_000)).toBeNull()
  })

  const WITH_ALBUM: CurrentlyPlayingJson = { ...TRACK, item: { ...TRACK.item!, album: { name: 'Album A', images: [] } } }

  it('looked up once in the background (exact + search at once), the card told as soon as they land', async () => {
    const urls: string[] = []
    const changed = vi.fn()
    const { svc, calls, advance } = setup(
      [
        tokenOk(),
        () => json(200, WITH_ALBUM),
        (u) => {
          urls.push(u)
          return json(200, { syncedLyrics: '[00:01.00]Hello there\n[00:03.00]Again' })
        },
        (u) => {
          urls.push(u)
          return json(200, [])
        },
        () => json(200, WITH_ALBUM),
        () => json(200, WITH_ALBUM)
      ],
      { lyrics: true, onChange: changed }
    )
    expect((await svc.nowPlaying())?.lyrics).toBeNull() // still looking
    await flush()
    expect(urls[0]).toMatch(/lrclib\.net\/api\/get\?/)
    expect(urls[0]).toContain('artist_name=Band&') // the first artist alone
    expect(urls[0]).toContain('album_name=Album+A')
    expect(urls[0]).toContain('duration=200')
    expect(urls[1]).toMatch(/lrclib\.net\/api\/search\?/) // asked at the same time
    expect(changed).toHaveBeenCalledTimes(1)
    expect((await svc.nowPlaying())?.lyrics).toEqual([
      { ms: 1000, text: 'Hello there' },
      { ms: 3000, text: 'Again' }
    ])
    advance(5_000)
    await svc.nowPlaying()
    expect(calls.filter((c) => c.includes('lrclib'))).toHaveLength(2) // remembered: no new lookup
  })

  it('no exact match → search; only plain lyrics → none; turned off → never asks', async () => {
    const { svc, calls, advance } = setup(
      [
        tokenOk(),
        () => json(200, WITH_ALBUM),
        () => json(404, { message: 'not found' }),
        () => json(200, [{ duration: 200, syncedLyrics: null, plainLyrics: 'words' }]),
        () => json(200, WITH_ALBUM)
      ],
      { lyrics: true }
    )
    await svc.nowPlaying()
    await new Promise((r) => setTimeout(r, 0))
    await new Promise((r) => setTimeout(r, 0))
    expect(calls.some((c) => c.includes('/api/search?'))).toBe(true)
    advance(5_000)
    expect((await svc.nowPlaying())?.lyrics).toBeNull()
    expect(calls.filter((c) => c.includes('lrclib'))).toHaveLength(2) // a miss is remembered too

    const off = setup([tokenOk(), () => json(200, WITH_ALBUM)])
    expect((await off.svc.nowPlaying())?.lyrics).toBeNull()
    expect(off.svc.status().lyrics).toBe(false)
    expect(off.calls.some((c) => c.includes('lrclib'))).toBe(false)
  })
})

describe('a new song shows sooner (v0.8.235)', () => {
  it('the card asks every 3 s, and just after the song should end (never more than once a second)', () => {
    const np = { playing: true, progressMs: 100_000, durationMs: 200_000, fetchedAt: 0 }
    expect(nextAskIn(np, 0)).toBe(NOW_PLAYING_POLL_MS)
    expect(nextAskIn(np, 98_000)).toBe(2_600) // 2 s left + 0.6 s
    expect(nextAskIn(np, 100_000)).toBe(1_000) // at / past the end: once a second
    expect(nextAskIn({ ...np, playing: false }, 98_000)).toBe(NOW_PLAYING_POLL_MS) // paused: no end coming
    expect(nextAskIn(null, 0)).toBe(NOW_PLAYING_POLL_MS)
  })

  const A = { ...TRACK, progress_ms: 175_000, item: { ...TRACK.item!, name: 'Song A', album: { name: 'Album A', images: [{ url: 'https://i.example/a', width: 300 }] } } }
  const B_ITEM = { type: 'track', name: 'Song B', duration_ms: 150_000, artists: [{ name: 'Band' }], album: { name: 'Album B', images: [{ url: 'https://i.example/b', width: 300 }] } }
  const B = { is_playing: true, progress_ms: 900, currently_playing_type: 'track', item: B_ITEM }

  it('near the end, the next song in the queue gets its lyrics and picture ahead of time', async () => {
    let playing: unknown = A
    const route = (u: string) => {
      if (u.includes('/api/token')) return json(200, { access_token: 'at', expires_in: 3600 })
      if (u.endsWith('/me/player/queue')) return json(200, { currently_playing: A.item, queue: [B_ITEM] })
      if (u.endsWith('/me/player')) return json(200, playing)
      if (u.includes('lrclib') && u.includes('Song+B') && u.includes('/get?')) return json(200, { syncedLyrics: '[00:00.50]B starts' })
      if (u.includes('lrclib')) return json(404, {})
      if (u.includes('i.example')) return image()
      throw new Error('unexpected ' + u)
    }
    const { svc, calls, advance } = setup(Array(40).fill(route), { lyrics: true })
    expect((await svc.nowPlaying())?.title).toBe('Song A')
    await flush()
    expect(calls.filter((c) => c.endsWith('/me/player/queue'))).toHaveLength(1)
    expect(calls.some((c) => c.includes('lrclib') && c.includes('Song+B'))).toBe(true)
    expect(calls).toContain('https://i.example/b')
    // asked again while still near the end: the queue isn't asked twice
    advance(2_000)
    await svc.nowPlaying()
    await flush()
    expect(calls.filter((c) => c.endsWith('/me/player/queue'))).toHaveLength(1)
    // B starts: its lyrics and picture are there in the very first answer
    playing = B
    advance(2_000)
    const b = await svc.nowPlaying()
    expect(b?.title).toBe('Song B')
    expect(b?.lyrics).toEqual([{ ms: 500, text: 'B starts' }])
    expect(b?.art).toBe('data:image/jpeg;base64,AQID')
    // Settings' timing line: B was on the card 0.9 s into the song, with its lyrics
    expect(svc.status().recentChanges[0]).toEqual({ cardMs: 900, lyricsMs: 900 })
  })

  it('lyrics lookups: an exact lookup that fails still uses the search hit', async () => {
    const ok = setup(
      [tokenOk(), () => json(200, { ...TRACK, item: { ...TRACK.item!, album: { name: 'X', images: [] } } }), () => { throw new Error('net') }, () => json(200, [{ duration: 200, syncedLyrics: '[00:01]found' }]), () => json(200, { ...TRACK, item: { ...TRACK.item!, album: { name: 'X', images: [] } } })],
      { lyrics: true }
    )
    await ok.svc.nowPlaying()
    await flush()
    expect((await ok.svc.nowPlaying())?.lyrics).toEqual([{ ms: 1000, text: 'found' }])
  })
})
