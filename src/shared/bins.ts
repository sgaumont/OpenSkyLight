/**
 * Bin day (v0.8.204): pickups come from the city's waste-collection calendar feed (an ICS link,
 * e.g. ReCollect's "add to calendar"). Each all-day event is one pickup; its title says which bins
 * ("Recycling and food scraps"). The tablet reminds the evening before, and the reminder stays up
 * until someone says who took the bins out: it never clears itself (the bins sometimes go out in
 * the morning), and only the next pickup's reminder replaces one nobody answered.
 */

export type BinKind = 'garbage' | 'recycling' | 'food' | 'yard'

export interface BinPickup {
  /** ISO date of the pickup */
  date: string
  /** the feed's title for it, e.g. "Recycling and garbage" */
  title: string
  kinds: BinKind[]
}

/** Display order and names. */
export const BIN_KINDS: { kind: BinKind; label: string; color: string }[] = [
  { kind: 'garbage', label: 'Garbage', color: '#3b3b3b' },
  { kind: 'recycling', label: 'Recycling', color: '#1f6fd1' },
  { kind: 'food', label: 'Food scraps', color: '#3f8f3f' },
  { kind: 'yard', label: 'Yard waste', color: '#8a6d3b' }
]

const KEYWORDS: [BinKind, RegExp][] = [
  ['garbage', /garbage|trash|refuse|black (cart|bin)|landfill/i],
  ['recycling', /recycl|blue (cart|bin|bag)/i],
  ['food', /food|organics|compost|green (cart|bin)/i],
  ['yard', /yard|leaf|leaves|garden|brush/i]
]

/** Which bins a pickup's title names (in display order); none recognised = garbage, the usual one. */
export function kindsOf(title: string): BinKind[] {
  const found = KEYWORDS.filter(([, re]) => re.test(title)).map(([k]) => k)
  return found.length > 0 ? found : ['garbage']
}

/** "Garbage", "Garbage + Recycling", "Garbage, Recycling + Food scraps" */
export function binsLabel(kinds: BinKind[]): string {
  const names = BIN_KINDS.filter((b) => kinds.includes(b.kind)).map((b) => b.label)
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} + ${names[names.length - 1]}`
}

/** Undo the ICS text escapes (\, \; \n \\). */
function unescapeText(s: string): string {
  return s.replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ').trim()
}

/**
 * The pickups in an ICS feed, soonest first, one per day (two events on one day merge). Only the
 * fields needed are read: each VEVENT's DTSTART date and SUMMARY. Anything unreadable is skipped.
 */
export function parseBinFeed(ics: string): BinPickup[] {
  // unfold continuation lines (a line starting with a space or tab continues the one before)
  const lines = ics.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n')
  const byDate = new Map<string, string[]>()
  let inEvent = false
  let date: string | null = null
  let title: string | null = null
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true
      date = null
      title = null
    } else if (line === 'END:VEVENT') {
      if (inEvent && date && title) byDate.set(date, [...(byDate.get(date) ?? []), title])
      inEvent = false
    } else if (inEvent && line.startsWith('DTSTART')) {
      const m = /:(\d{4})(\d{2})(\d{2})/.exec(line)
      if (m) date = `${m[1]}-${m[2]}-${m[3]}`
    } else if (inEvent && line.startsWith('SUMMARY')) {
      const v = line.slice(line.indexOf(':') + 1)
      if (v) title = unescapeText(v)
    }
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([d, titles]) => {
      const t = titles.join(' · ')
      return { date: d, title: t, kinds: kindsOf(t) }
    })
}

const dayBefore = (iso: string): string => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/**
 * The pickup the tablet is reminding about now, or null: the latest one whose reminder has started
 * (the evening before, at `remindAt`), unless someone already said who took them out. It stays
 * through the night and the pickup day, and after — until answered or the next one starts.
 */
export function activeReminder(
  pickups: BinPickup[],
  now: { date: string; minutes: number },
  remindAt: string,
  done: Record<string, unknown>
): BinPickup | null {
  const [h, m] = remindAt.split(':').map(Number)
  const remindMin = h * 60 + m
  const started = pickups.filter((p) => {
    const eve = dayBefore(p.date)
    return eve < now.date || (eve === now.date && now.minutes >= remindMin)
  })
  const latest = started[started.length - 1]
  if (!latest || latest.date in done) return null
  return latest
}

/** The next pickups from `today` on (today included), for Settings and the phone. */
export function upcomingPickups(pickups: BinPickup[], today: string, count = 4): BinPickup[] {
  return pickups.filter((p) => p.date >= today).slice(0, count)
}
