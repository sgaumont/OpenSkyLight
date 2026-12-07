import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { DateTime } from 'luxon'
import { openDatabase, type DbHandle } from '../../src/main/db/client'
import { runMigrations } from '../../src/main/db/migrations'
import { people } from '../../src/main/db/schema'
import { createChoresService } from '../../src/main/services/choresService'
import { createMoneyService } from '../../src/main/services/moneyService'
import { createRewardsService } from '../../src/main/services/rewardsService'
import { formatDollars, parseDollars, weekdayName } from '../../src/shared/money'

const TZ = 'America/Regina'
let handle: DbHandle
let chores: ReturnType<typeof createChoresService>
let rewards: ReturnType<typeof createRewardsService>
let money: ReturnType<typeof createMoneyService>
let clock: DateTime
beforeEach(() => {
  handle = openDatabase(':memory:')
  for (const [id, name, sortOrder] of [
    ['emma', 'Emma', 0],
    ['noah', 'Noah', 1]
  ] as const) {
    handle.db.insert(people).values({ id, name, color: '#8E4EC6', role: 'child', sortOrder, createdAt: '2026-01-01T00:00:00Z' }).run()
  }
  chores = createChoresService(handle.db, () => TZ)
  rewards = createRewardsService(handle.db, chores)
  // Monday 7 December 2026, noon
  clock = DateTime.fromISO('2026-12-07T12:00:00', { zone: TZ })
  money = createMoneyService(handle.db, chores, () => TZ, () => clock)
})
afterEach(() => handle.sqlite.close())

const owed = (id: string): number => chores.balanceOf(id, 'dollars')

describe('dollars (OPE-29)', () => {
  it('a chore that pays dollars adds cents; un-ticking takes them back; stars and gems untouched', () => {
    const lawn = chores.create({ title: 'Mow the lawn', starsValue: 0, dollarsCents: 250, recurrence: { freq: 'daily' }, anchorDate: '2026-12-01' })
    expect(lawn.dollarsCents).toBe(250)
    expect(chores.getDay('2026-12-07')[0].dollarsCents).toBe(250)
    chores.complete(lawn.id, '2026-12-07', 'emma')
    expect(owed('emma')).toBe(250)
    expect(chores.balances()).toEqual([{ personId: 'emma', balance: 0, coins: 0, dollars: 250 }])
    chores.uncomplete(lawn.id, '2026-12-07')
    expect(owed('emma')).toBe(0)
  })

  it('Video Games tasks never pay dollars', () => {
    const t = chores.create({ title: 'Homework', starsValue: 0, dollarsCents: 500, mode: 'videogames', assignees: ['emma'] })
    expect(t.dollarsCents).toBe(0)
  })

  it('parents add and take back; paying out more than is owed is refused', () => {
    expect(money.add('emma', 500, 'Report card').dollars).toBe(500)
    expect(money.add('emma', -100).dollars).toBe(400)
    expect(() => money.payOut('emma', 401)).toThrow(/Only \$4\.00 is owed/)
    expect(money.payOut('emma', 400, 'cash').dollars).toBe(0)
    expect(() => money.add('emma', 0)).toThrow()
    expect(() => money.payOut('ghost', 1)).toThrow()
  })

  it('history is dollars only, newest first, with what is owed after each line', () => {
    rewards.adjust('emma', 7)
    money.add('emma', 500, 'Report card')
    money.payOut('emma', 200, 'cash')
    const log = money.log('emma', 10)
    expect(log.map((e) => [e.note, e.delta, e.balanceAfter])).toEqual([
      ['Paid out (cash)', -200, 300],
      ['Report card', 500, 500]
    ])
    // the stars & gems history leaves dollars out
    expect(rewards.log('emma', 10).map((e) => e.currency)).toEqual(['stars'])
  })

  it('a weekly allowance starts on its next day, not on the spot, and is added once', () => {
    // set on Monday for Sunday
    expect(money.setAllowance('emma', 500, 7)).toMatchObject({ cents: 500, weekday: 7, nextOn: '2026-12-13' })
    expect(money.payAllowances()).toBe(0)
    clock = DateTime.fromISO('2026-12-13T08:00:00', { zone: TZ })
    expect(money.payAllowances()).toBe(1)
    expect(money.payAllowances()).toBe(0)
    expect(owed('emma')).toBe(500)
    expect(money.log('emma', 1)[0].note).toBe('Weekly allowance (Sunday)')
    expect(money.allowances()[0].nextOn).toBe('2026-12-20')
  })

  it('set up on the day itself, it waits a week', () => {
    money.setAllowance('emma', 500, 1)
    expect(money.payAllowances()).toBe(0)
    expect(money.allowances()[0].nextOn).toBe('2026-12-14')
  })

  it('days the tablet was off are caught up', () => {
    money.setAllowance('noah', 300, 6)
    clock = DateTime.fromISO('2027-01-04T09:00:00', { zone: TZ })
    // Saturdays Dec 12, 19, 26 and Jan 2
    expect(money.payAllowances()).toBe(4)
    expect(owed('noah')).toBe(1200)
  })

  it('changing the amount keeps the schedule; 0 turns it off', () => {
    money.setAllowance('emma', 500, 7)
    clock = DateTime.fromISO('2026-12-13T08:00:00', { zone: TZ })
    money.payAllowances()
    money.setAllowance('emma', 600, 7)
    expect(money.payAllowances()).toBe(0)
    expect(money.allowances()[0]).toMatchObject({ cents: 600, nextOn: '2026-12-20' })
    expect(money.setAllowance('emma', 0, 7)).toBeNull()
    expect(money.allowances()).toEqual([])
  })
})

describe('money formatting', () => {
  it('always a $ and two decimals', () => {
    expect(formatDollars(1250)).toBe('$12.50')
    expect(formatDollars(5)).toBe('$0.05')
    expect(formatDollars(-300)).toBe('−$3.00')
    expect(formatDollars(123456)).toBe('$1,234.56')
  })
  it('reads what a parent types', () => {
    expect(parseDollars('5')).toBe(500)
    expect(parseDollars('5.5')).toBe(550)
    expect(parseDollars(' $12.05 ')).toBe(1205)
    expect(parseDollars('1,000')).toBe(100000)
    expect(parseDollars('5.555')).toBeNull()
    expect(parseDollars('abc')).toBeNull()
    expect(parseDollars('')).toBeNull()
  })
  it('names weekdays Monday = 1 … Sunday = 7', () => {
    expect(weekdayName(1)).toBe('Monday')
    expect(weekdayName(7)).toBe('Sunday')
  })
})

describe('database v20', () => {
  it('a v19 database upgrades: chores pay no dollars, no allowances', () => {
    const sqlite = new Database(':memory:')
    runMigrations(sqlite, 19)
    runMigrations(sqlite, 20)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM allowances').get()).toEqual({ n: 0 })
    expect(sqlite.pragma('user_version', { simple: true })).toBe(20)
    sqlite.close()
  })
})
