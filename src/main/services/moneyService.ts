import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { AppDb } from '../db/client'
import { allowances, people, starLedger } from '../db/schema'
import { uuidv7 } from '@shared/uuid'
import { isoUtc } from '@shared/dates'
import { formatDollars, weekdayName } from '@shared/money'
import type { AllowanceDto, GameTimeLogEntry } from '@shared/types'
import type { ChoresService } from './choresService'
import { invalid, notFound } from './errors'

/** At most this many missed allowance days are caught up at once (a tablet off for months). */
const MAX_CATCH_UP = 8

/**
 * Dollars (OPE-29): real money the parents owe each kid, in cents, in the same ledger as stars and
 * gems (currency 'dollars'). It goes up from chores that pay dollars, a weekly allowance and a
 * parent adding some; it goes down when a parent pays it out. Never spent in the Shop.
 */
export function createMoneyService(db: AppDb, choresService: ChoresService, deviceTz: () => string, now: () => DateTime = () => DateTime.now()) {
  function today(): string {
    return now().setZone(deviceTz()).toISODate()!
  }

  function requireKid(personId: string): void {
    const [person] = db.select().from(people).where(and(eq(people.id, personId), isNull(people.deletedAt))).all()
    if (!person) throw notFound('Person')
  }

  function write(personId: string, delta: number, reason: 'manual_adjust' | 'payout', note: string): void {
    db.insert(starLedger)
      .values({ id: uuidv7(), personId, delta, reason, refId: null, createdAt: isoUtc(DateTime.utc()), note, currency: 'dollars' })
      .run()
  }

  /** A parent adds money they owe (or takes some back with a negative amount). */
  function add(personId: string, cents: number, note?: string): { dollars: number } {
    requireKid(personId)
    if (cents === 0) throw invalid('Enter an amount')
    write(personId, cents, 'manual_adjust', note?.trim() || (cents > 0 ? 'Added by a parent' : 'Taken off by a parent'))
    return { dollars: choresService.balanceOf(personId, 'dollars') }
  }

  /** A parent hands over some of what's owed (cash, e-transfer…). May not pay out more than is owed. */
  function payOut(personId: string, cents: number, note?: string): { dollars: number } {
    requireKid(personId)
    if (cents <= 0) throw invalid('Enter an amount to pay out')
    const owed = choresService.balanceOf(personId, 'dollars')
    if (cents > owed) throw invalid(`Only ${formatDollars(owed)} is owed`)
    const how = note?.trim()
    write(personId, -cents, 'payout', how ? `Paid out (${how})` : 'Paid out')
    return { dollars: owed - cents }
  }

  /** The first day on or after `from` (YYYY-MM-DD) that is `weekday` (1 = Monday … 7 = Sunday). */
  function onOrAfter(from: string, weekday: number): string {
    const d = DateTime.fromISO(from)
    return d.plus({ days: (weekday - d.weekday + 7) % 7 }).toISODate()!
  }

  const dayAfter = (date: string): string => DateTime.fromISO(date).plus({ days: 1 }).toISODate()!

  function allowanceList(): AllowanceDto[] {
    return db
      .select({ a: allowances })
      .from(allowances)
      .innerJoin(people, eq(people.id, allowances.personId))
      .where(isNull(people.deletedAt))
      .all()
      .map(({ a }) => ({ personId: a.personId, cents: a.cents, weekday: a.weekday, nextOn: onOrAfter(dayAfter(a.lastPaidOn), a.weekday) }))
  }

  /**
   * Sets a kid's weekly allowance (0 = none). It starts with the next `weekday` after today, so
   * setting it up never adds money on the spot.
   */
  function setAllowance(personId: string, cents: number, weekday: number): AllowanceDto | null {
    requireKid(personId)
    if (cents === 0) {
      db.delete(allowances).where(eq(allowances.personId, personId)).run()
      return null
    }
    const [existing] = db.select().from(allowances).where(eq(allowances.personId, personId)).all()
    // a new amount keeps its paid-up-to day; a new weekday starts counting from today
    const lastPaidOn = existing && existing.weekday === weekday ? existing.lastPaidOn : today()
    db.insert(allowances)
      .values({ personId, cents, weekday, lastPaidOn })
      .onConflictDoUpdate({ target: allowances.personId, set: { cents, weekday, lastPaidOn } })
      .run()
    return allowanceList().find((a) => a.personId === personId) ?? null
  }

  /**
   * Adds every allowance that has come due since it was last added, today included (days the
   * tablet was off are caught up, up to MAX_CATCH_UP). Each day is one ledger line, keyed so it
   * can never be paid twice. Returns how many lines were added.
   */
  function payAllowances(): number {
    const day = today()
    let paid = 0
    const live = new Set(allowanceList().map((a) => a.personId))
    for (const a of db.select().from(allowances).all()) {
      if (!live.has(a.personId)) continue
      const due: string[] = []
      for (let next = onOrAfter(dayAfter(a.lastPaidOn), a.weekday); next <= day; next = DateTime.fromISO(next).plus({ weeks: 1 }).toISODate()!) {
        due.push(next)
      }
      if (due.length === 0) continue
      db.transaction((tx) => {
        for (const date of due.slice(-MAX_CATCH_UP)) {
          const refId = `allowance:${a.personId}:${date}`
          const [already] = tx.select().from(starLedger).where(eq(starLedger.refId, refId)).all()
          if (already) continue
          tx.insert(starLedger)
            .values({
              id: uuidv7(),
              personId: a.personId,
              delta: a.cents,
              reason: 'allowance',
              refId,
              createdAt: isoUtc(DateTime.utc()),
              note: `Weekly allowance (${weekdayName(a.weekday)})`,
              currency: 'dollars'
            })
            .run()
          paid += 1
        }
        tx.update(allowances).set({ lastPaidOn: due[due.length - 1] }).where(eq(allowances.personId, a.personId)).run()
      })
    }
    return paid
  }

  /** Dollars history, newest first, with what was owed right after each line. */
  function log(personId: string | null, limit: number): GameTimeLogEntry[] {
    const rows = db
      .select()
      .from(starLedger)
      .where(and(eq(starLedger.currency, 'dollars'), personId ? eq(starLedger.personId, personId) : undefined))
      .orderBy(asc(starLedger.createdAt), asc(sql`rowid`))
      .all()
    const running = new Map<string, number>()
    const entries = rows.map((r) => {
      const after = (running.get(r.personId) ?? 0) + r.delta
      running.set(r.personId, after)
      return { id: r.id, personId: r.personId, delta: r.delta, at: r.createdAt, note: r.note ?? 'Dollars', balanceAfter: after, currency: r.currency }
    })
    return entries.reverse().slice(0, limit)
  }

  return { add, payOut, allowances: allowanceList, setAllowance, payAllowances, log }
}

export type MoneyService = ReturnType<typeof createMoneyService>
