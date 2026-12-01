import { and, eq, isNull } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { AppDb } from '../db/client'
import { people, starLedger } from '../db/schema'
import { uuidv7 } from '@shared/uuid'
import { isoUtc } from '@shared/dates'
import { activeReminder, parseBinFeed, upcomingPickups, type BinPickup } from '@shared/bins'
import type { BinStatusDto } from '@shared/types'
import type { SettingsService } from './settingsService'
import { invalid, notFound } from './errors'

/** Last good copy of the feed (kept when a fetch fails) and how the last fetch went. */
const KEY_CACHE = 'bins.cache'
/** Pickups someone answered: date → who took them out (null = a parent). */
const KEY_DONE = 'bins.done'
/** The feed says it changes daily at most; twice a day is plenty. */
const REFRESH_MS = 12 * 60 * 60_000
const TICK_MS = 30 * 60_000

interface Cache {
  url: string
  fetchedAt: string | null
  error: string | null
  pickups: BinPickup[]
}
type Done = Record<string, { personId: string | null; at: string }>

/**
 * Bin day (v0.8.204): fetches the waste-collection calendar feed set in `settings.bins.url`,
 * keeps its pickups, and answers which reminder is up. The link itself is private to the
 * household (it names the address), so it lives only in the tablet's settings.
 */
export function createBinService(deps: { db: AppDb; settings: SettingsService; onChange: () => void; fetchImpl?: typeof fetch }) {
  const { db, settings, onChange } = deps
  const doFetch = deps.fetchImpl ?? fetch
  let timer: ReturnType<typeof setInterval> | null = null

  const readJson = <T>(key: string, fallback: T): T => {
    try {
      const raw = settings.getRaw(key)
      return raw ? (JSON.parse(raw) as T) : fallback
    } catch {
      return fallback
    }
  }
  const cache = (): Cache | null => readJson<Cache | null>(KEY_CACHE, null)
  const done = (): Done => readJson<Done>(KEY_DONE, {})
  const config = () => settings.getAll().bins

  async function refresh(): Promise<void> {
    const url = config().url
    if (!url) {
      settings.deleteRaw(KEY_CACHE)
      onChange()
      return
    }
    const previous = cache()
    const keep = previous?.url === url ? previous.pickups : []
    try {
      const res = await doFetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'OpenSkyLight' } })
      if (!res.ok) throw new Error(`the calendar link answered ${res.status}`)
      const text = await res.text()
      if (!text.includes('BEGIN:VCALENDAR')) throw new Error("that link isn't a calendar (.ics)")
      const pickups = parseBinFeed(text)
      settings.setRaw(KEY_CACHE, JSON.stringify({ url, fetchedAt: isoUtc(DateTime.utc()), error: null, pickups } satisfies Cache))
    } catch (e) {
      settings.setRaw(KEY_CACHE, JSON.stringify({ url, fetchedAt: previous?.fetchedAt ?? null, error: (e as Error).message, pickups: keep } satisfies Cache))
    }
    onChange()
  }

  /** Refetch when the link changed or the copy is old. */
  function maybeRefresh(): void {
    const c = cache()
    const url = config().url
    const stale = !c || c.url !== url || !c.fetchedAt || Date.now() - Date.parse(c.fetchedAt) > REFRESH_MS
    if (url && stale) void refresh()
  }

  function status(): BinStatusDto {
    const { url, remindAt, coins } = config()
    const c = cache()
    const pickups = c && c.url === url ? c.pickups : []
    const now = DateTime.now()
    const today = now.toISODate()!
    return {
      configured: Boolean(url),
      remindAt,
      coins,
      fetchedAt: c?.fetchedAt ?? null,
      error: c && c.url === url ? c.error : null,
      upcoming: upcomingPickups(pickups, today),
      reminder: activeReminder(pickups, { date: today, minutes: now.hour * 60 + now.minute }, remindAt, done())
    }
  }

  /** Someone took the bins out for that pickup: the reminder goes, and a kid gets the coins. */
  function takenOut(date: string, personId: string | null): BinStatusDto {
    const all = done()
    if (date in all) return status()
    const at = isoUtc(DateTime.utc())
    if (personId) {
      const [person] = db.select().from(people).where(and(eq(people.id, personId), isNull(people.deletedAt))).all()
      if (!person) throw notFound('Person')
      const coins = config().coins
      if (coins > 0) {
        db.insert(starLedger)
          .values({ id: uuidv7(), personId, delta: coins, reason: 'chore', refId: `bins:${date}`, createdAt: at, note: 'Took the bins out', currency: 'coins' })
          .run()
      }
    }
    // keep two months of answers
    const cutoff = DateTime.now().minus({ days: 60 }).toISODate()!
    const kept = Object.fromEntries(Object.entries(all).filter(([d]) => d >= cutoff))
    settings.setRaw(KEY_DONE, JSON.stringify({ ...kept, [date]: { personId, at } }))
    onChange()
    return status()
  }

  /** Set (or clear) the calendar link, then fetch it. */
  async function setUrl(url: string | null): Promise<BinStatusDto> {
    const clean = url?.trim() || null
    if (clean && !/^(https?|webcal):\/\//i.test(clean)) throw invalid('That should be a calendar link starting with https://')
    const httpUrl = clean?.replace(/^webcal:/i, 'https:') ?? null
    settings.set({ bins: { ...config(), url: httpUrl } })
    await refresh()
    return status()
  }

  return {
    status,
    takenOut,
    setUrl,
    async refreshNow(): Promise<BinStatusDto> {
      await refresh()
      return status()
    },
    start(): void {
      if (timer) return
      setTimeout(maybeRefresh, 10_000)
      timer = setInterval(maybeRefresh, TICK_MS)
    },
    stop(): void {
      if (timer) clearInterval(timer)
      timer = null
    }
  }
}

export type BinService = ReturnType<typeof createBinService>
