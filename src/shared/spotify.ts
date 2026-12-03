/**
 * Spotify "Now playing" (v0.8.226): the shapes and pure helpers shared by the main-process
 * service and the screensaver card. Music only (the user's choice): podcasts, audiobooks and
 * ads are treated as "nothing playing", and so is a paused track.
 */

import type { LyricLine } from './lyrics'

/** Spotify redirects the sign-in back here; the same URI must be added to the Spotify app. */
export const SPOTIFY_REDIRECT_PORT = 43180
export const SPOTIFY_REDIRECT_URI = `http://127.0.0.1:${SPOTIFY_REDIRECT_PORT}/callback`
export const SPOTIFY_SCOPES = ['user-read-currently-playing', 'user-read-playback-state', 'user-modify-playback-state']
/** v0.8.227: Pause / Next need this scope (and Spotify Premium); older sign-ins must reconnect. */
export const SPOTIFY_CONTROL_SCOPE = 'user-modify-playback-state'
/** After Pause on the card, it stays up (with Play) this long, then hides as usual. */
export const PAUSED_HOLD_MS = 5 * 60_000
/** How often the screensaver asks while it is open. v0.8.235: 3 s (was 5 s). */
export const NOW_PLAYING_POLL_MS = 3_000
/** v0.8.235: also ask this long after the song should end, so the next one shows within a second or two. */
export const SONG_END_SLACK_MS = 600

/**
 * When the card should ask next: at the usual interval, or sooner — just after the song on screen should end.
 * Never more often than once a second (a song stuck at its end, Spotify slow to move on).
 */
export function nextAskIn(np: Pick<NowPlayingDto, 'playing' | 'progressMs' | 'durationMs' | 'fetchedAt'> | null | undefined, now: number): number {
  if (!np || !np.playing || np.durationMs <= 0) return NOW_PLAYING_POLL_MS
  const left = np.durationMs - progressNow(np, now)
  return Math.max(1_000, Math.min(NOW_PLAYING_POLL_MS, left + SONG_END_SLACK_MS))
}

export type SpotifyControl = 'pause' | 'play' | 'next'

/** v0.8.228: the speaker picker's icon for a Spotify Connect device. */
export type SpeakerKind = 'speaker' | 'tv' | 'tablet' | 'phone' | 'computer'

/** Where the music is playing (shown on the card's speaker chip). */
export interface PlayingDevice {
  name: string
  kind: SpeakerKind
}

/** One row of the "Play on" list (GET /v1/me/player/devices). */
export interface SpotifyDeviceDto {
  /** null for a device Spotify won't name (can't be picked) */
  id: string | null
  name: string
  kind: SpeakerKind
  /** "Speaker", "TV", "Phone"… */
  typeLabel: string
  /** the music is playing here now */
  active: boolean
  /** Spotify refuses commands for it ("Can't switch from here") */
  restricted: boolean
}

/** Spotify's device type (case varies) → the icon we draw. */
export function deviceKind(type: string | null | undefined): SpeakerKind {
  switch ((type ?? '').toLowerCase()) {
    case 'tv':
    case 'stb':
    case 'castvideo':
    case 'gameconsole':
      return 'tv'
    case 'smartphone':
      return 'phone'
    case 'tablet':
      return 'tablet'
    case 'computer':
      return 'computer'
    default:
      return 'speaker'
  }
}

/** Spotify's device type → a short label for the list's second line. */
export function deviceTypeLabel(type: string | null | undefined): string {
  switch ((type ?? '').toLowerCase()) {
    case 'tv':
      return 'TV'
    case 'stb':
      return 'TV box'
    case 'castvideo':
      return 'Chromecast'
    case 'castaudio':
      return 'Cast speaker'
    case 'gameconsole':
      return 'Game console'
    case 'smartphone':
      return 'Phone'
    case 'tablet':
      return 'Tablet'
    case 'computer':
      return 'Computer'
    case 'avr':
      return 'Receiver'
    case 'automobile':
      return 'Car'
    default:
      return 'Speaker'
  }
}

/** The bits of a Spotify device object we read. */
export interface DeviceJson {
  id?: string | null
  name?: string
  type?: string
  is_active?: boolean
  is_restricted?: boolean
}

export function parseDevice(d: DeviceJson): SpotifyDeviceDto {
  return {
    id: d.id ?? null,
    name: d.name?.trim() || 'Unnamed device',
    kind: deviceKind(d.type),
    typeLabel: deviceTypeLabel(d.type),
    active: d.is_active === true,
    restricted: d.is_restricted === true || !d.id
  }
}

/** The list order: the one playing first, then A–Z. */
export function sortDevices(list: SpotifyDeviceDto[]): SpotifyDeviceDto[] {
  return [...list].sort((a, b) =>
    a.active !== b.active ? (a.active ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  )
}

/** "1:03" (or "1:02:03"). */
export function formatTrackTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export interface NowPlayingDto {
  /** false only while the card holds a song paused from it (PAUSED_HOLD_MS) */
  playing: boolean
  /** the sign-in allows Pause / Next */
  controls: boolean
  title: string
  artist: string
  /** small album picture as a data: URL (the page's CSP blocks remote images), or null */
  art: string | null
  progressMs: number
  durationMs: number
  /** when the main process heard progressMs (ms since epoch) */
  fetchedAt: number
  /** v0.8.228: the speaker it's playing on (null when Spotify doesn't say) */
  device: PlayingDevice | null
  /** v0.8.229: time-synced lyrics (LRCLIB), or null — none found, still looking, or turned off */
  lyrics: LyricLine[] | null
}

export interface SpotifyStatus {
  clientId: string | null
  connected: boolean
  /** the signed-in account's display name */
  account: string | null
  /** "Show on screensaver" */
  show: boolean
  /** the sign-in includes Pause / Next (false = reconnect to add it) */
  canControl: boolean
  /** v0.8.229: "Show lyrics" on the card */
  lyrics: boolean
  /** v0.8.235: the last few song changes — how far into the new song (ms) the card had it, and its lyrics */
  recentChanges: { cardMs: number; lyricsMs: number | null }[]
  lastError: string | null
  redirectUri: string
}

/** The bits of Spotify's GET /v1/me/player/currently-playing reply we read. */
export interface CurrentlyPlayingJson {
  /** present on GET /v1/me/player (v0.8.228), not on /currently-playing */
  device?: DeviceJson | null
  is_playing?: boolean
  progress_ms?: number | null
  currently_playing_type?: string
  item?: {
    name?: string
    duration_ms?: number
    artists?: { name?: string }[]
    album?: { name?: string; images?: { url?: string; width?: number | null; height?: number | null }[] }
  } | null
}

export interface ParsedTrack {
  playing: boolean
  title: string
  artist: string
  /** the first artist alone (what lyrics sites file a song under) */
  firstArtist: string
  album: string
  artUrl: string | null
  progressMs: number
  durationMs: number
}

/** A music track (playing or paused), or null for nothing / podcast / ad. */
export function parseCurrentlyPlaying(json: CurrentlyPlayingJson | null | undefined): ParsedTrack | null {
  if (!json || json.currently_playing_type !== 'track') return null
  const item = json.item
  if (!item?.name) return null
  const artists = (item.artists ?? []).map((a) => a.name).filter((n): n is string => !!n)
  return {
    playing: json.is_playing === true,
    title: item.name,
    artist: artists.join(', '),
    firstArtist: artists[0] ?? '',
    album: item.album?.name ?? '',
    artUrl: pickArt(item.album?.images ?? []),
    progressMs: Math.max(0, json.progress_ms ?? 0),
    durationMs: Math.max(0, item.duration_ms ?? 0)
  }
}

/** The smallest album picture at least 128px wide (the card draws ~64px on a 1.5× screen), else the largest. */
export function pickArt(images: { url?: string; width?: number | null }[]): string | null {
  const withUrl = images.filter((i): i is { url: string; width?: number | null } => !!i.url)
  if (withUrl.length === 0) return null
  const sized = withUrl.filter((i) => (i.width ?? 0) >= 128).sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
  if (sized.length > 0) return sized[0].url
  return [...withUrl].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0].url
}

/** Where the song is now, moving the last report forward by the time since (not while paused); never past the end. */
export function progressNow(
  np: Pick<NowPlayingDto, 'progressMs' | 'durationMs' | 'fetchedAt'> & { playing?: boolean },
  now: number
): number {
  const p = np.progressMs + (np.playing === false ? 0 : Math.max(0, now - np.fetchedAt))
  return np.durationMs > 0 ? Math.min(p, np.durationMs) : p
}
