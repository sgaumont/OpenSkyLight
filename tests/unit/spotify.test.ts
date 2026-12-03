import { describe, expect, it, vi } from 'vitest'

// tokens are encrypted with Electron's OS key store; in tests, store them plain
vi.mock('electron', () => ({ safeStorage: { isEncryptionAvailable: () => false }, shell: { openExternal: () => undefined } }))

import { createSpotifyService } from '../../src/main/services/spotifyService'
import { parseCurrentlyPlaying, pickArt, progressNow, type CurrentlyPlayingJson } from '../../src/shared/spotify'
import { spotifyClientIdSchema } from '../../src/shared/ipc/schemas'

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
      title: 'Song A',
      artist: 'Band, Guest',
      artUrl: 'https://i.example/300',
      progressMs: 30_000,
      durationMs: 200_000
    })
  })
  it('paused, podcast, ad, nothing → null', () => {
    expect(parseCurrentlyPlaying({ ...TRACK, is_playing: false })).toBeNull()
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

function setup(replies: ((url: string, init?: RequestInit) => Response)[]) {
  const settings = memSettings({ 'spotify.clientId': 'abcdefabcdefabcdef', 'spotify.refreshTokenEnc': plain('rt-1') })
  const calls: string[] = []
  let t = 1_000_000
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    calls.push(u)
    const next = replies.shift()
    if (!next) throw new Error(`unexpected fetch ${u}`)
    return next(u, init)
  })
  const svc = createSpotifyService({ settings, fetch: fetchFn as unknown as typeof fetch, now: () => t })
  return { svc, settings, calls, advance: (ms: number) => (t += ms) }
}
const tokenOk = (rotated?: string) => () => json(200, { access_token: 'at', expires_in: 3600, ...(rotated ? { refresh_token: rotated } : {}) })
const image = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } })

describe('spotify service', () => {
  it('refreshes, asks, fetches the picture once, keeps a rotated refresh token', async () => {
    const { svc, settings, calls, advance } = setup([tokenOk('rt-2'), () => json(200, TRACK), image, () => json(200, TRACK)])
    const np = await svc.nowPlaying()
    expect(np?.title).toBe('Song A')
    expect(np?.art).toBe('data:image/jpeg;base64,AQID')
    expect(settings.map.get('spotify.refreshTokenEnc')).toBe(plain('rt-2'))
    // a second ask within 4 s is answered from memory
    await svc.nowPlaying()
    expect(calls).toHaveLength(3)
    advance(5_000)
    const again = await svc.nowPlaying()
    expect(again?.art).toBe('data:image/jpeg;base64,AQID') // same picture: not downloaded again
    expect(calls.filter((c) => c.includes('i.example'))).toHaveLength(1)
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
