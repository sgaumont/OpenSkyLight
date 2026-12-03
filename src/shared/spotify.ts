/**
 * Spotify "Now playing" (v0.8.226): the shapes and pure helpers shared by the main-process
 * service and the screensaver card. Music only (the user's choice): podcasts, audiobooks and
 * ads are treated as "nothing playing", and so is a paused track.
 */

/** Spotify redirects the sign-in back here; the same URI must be added to the Spotify app. */
export const SPOTIFY_REDIRECT_PORT = 43180
export const SPOTIFY_REDIRECT_URI = `http://127.0.0.1:${SPOTIFY_REDIRECT_PORT}/callback`
export const SPOTIFY_SCOPES = ['user-read-currently-playing', 'user-read-playback-state', 'user-modify-playback-state']
/** v0.8.227: Pause / Next need this scope (and Spotify Premium); older sign-ins must reconnect. */
export const SPOTIFY_CONTROL_SCOPE = 'user-modify-playback-state'
/** After Pause on the card, it stays up (with Play) this long, then hides as usual. */
export const PAUSED_HOLD_MS = 5 * 60_000
/** How often the screensaver asks while it is open. */
export const NOW_PLAYING_POLL_MS = 5_000

export type SpotifyControl = 'pause' | 'play' | 'next'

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
  lastError: string | null
  redirectUri: string
}

/** The bits of Spotify's GET /v1/me/player/currently-playing reply we read. */
export interface CurrentlyPlayingJson {
  is_playing?: boolean
  progress_ms?: number | null
  currently_playing_type?: string
  item?: {
    name?: string
    duration_ms?: number
    artists?: { name?: string }[]
    album?: { images?: { url?: string; width?: number | null; height?: number | null }[] }
  } | null
}

export interface ParsedTrack {
  playing: boolean
  title: string
  artist: string
  artUrl: string | null
  progressMs: number
  durationMs: number
}

/** A music track (playing or paused), or null for nothing / podcast / ad. */
export function parseCurrentlyPlaying(json: CurrentlyPlayingJson | null | undefined): ParsedTrack | null {
  if (!json || json.currently_playing_type !== 'track') return null
  const item = json.item
  if (!item?.name) return null
  const artist = (item.artists ?? [])
    .map((a) => a.name)
    .filter((n): n is string => !!n)
    .join(', ')
  return {
    playing: json.is_playing === true,
    title: item.name,
    artist,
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
