/**
 * Lyrics on the screensaver's Now playing card (v0.8.229). Spotify's API has none, so main asks LRCLIB
 * (lrclib.net: free, no key) with the song's title, artist, album and length. Only time-synced lyrics are
 * shown (the card shows the line being sung); a song with only plain lyrics, or none, shows no lyrics.
 */

export const LRCLIB_API = 'https://lrclib.net/api'

export interface LyricLine {
  /** when the line starts, ms into the song */
  ms: number
  /** '' for an instrumental gap */
  text: string
}

export interface LyricsRequest {
  title: string
  artist: string
  album: string
  durationMs: number
}

/** "[01:02.34] words" lines → sorted lines (several stamps on one line count once each). Anything else is skipped. */
export function parseLrc(lrc: string | null | undefined): LyricLine[] {
  if (!lrc) return []
  const out: LyricLine[] = []
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps: number[] = []
    let rest = raw
    for (;;) {
      const m = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/.exec(rest)
      if (!m) break
      const frac = m[3] ? Number(m[3].padEnd(3, '0')) : 0
      stamps.push(Number(m[1]) * 60_000 + Number(m[2]) * 1000 + frac)
      rest = rest.slice(m[0].length)
    }
    const text = rest.trim()
    for (const ms of stamps) out.push({ ms, text })
  }
  return out.sort((a, b) => a.ms - b.ms)
}

/** The index of the line being sung at `progressMs`, or -1 before the first one. */
export function lineAt(lines: LyricLine[], progressMs: number): number {
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].ms <= progressMs) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found
}

/** What the card shows: the line being sung (♪ in a gap or before the singing starts) and the next words. */
export function cardLines(lines: LyricLine[], progressMs: number): { now: string; next: string } {
  const i = lineAt(lines, progressMs)
  const now = i >= 0 ? lines[i].text : ''
  let next = ''
  for (let k = i + 1; k < lines.length; k++) {
    if (lines[k].text) {
      next = lines[k].text
      break
    }
  }
  return { now: now || '♪', next }
}

/** One LRCLIB record (the bits we read). */
export interface LrclibRecord {
  trackName?: string
  artistName?: string
  duration?: number
  instrumental?: boolean
  syncedLyrics?: string | null
}

/** From /api/search results: the closest-length record with synced lyrics, within 3 s of the song. */
export function pickRecord(records: LrclibRecord[], durationMs: number): LrclibRecord | null {
  const want = durationMs / 1000
  const ok = records
    .filter((r) => !!r.syncedLyrics && typeof r.duration === 'number' && Math.abs(r.duration - want) <= 3)
    .sort((a, b) => Math.abs(a.duration! - want) - Math.abs(b.duration! - want))
  return ok[0] ?? null
}
