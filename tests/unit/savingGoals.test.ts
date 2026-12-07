import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { openDatabase, type DbHandle } from '../../src/main/db/client'
import { runMigrations } from '../../src/main/db/migrations'
import { people } from '../../src/main/db/schema'
import { createChoresService } from '../../src/main/services/choresService'
import { createRewardsService } from '../../src/main/services/rewardsService'
import { dueAlerts, type PushState } from '../../src/shared/pushAlerts'
import { goalKey, goalProgress } from '../../src/shared/savingGoal'
import { VIDEO_GAME_REWARD_ID } from '../../src/shared/types'

let handle: DbHandle
let chores: ReturnType<typeof createChoresService>
let rewards: ReturnType<typeof createRewardsService>
beforeEach(() => {
  handle = openDatabase(':memory:')
  for (const [id, name, sortOrder] of [
    ['emma', 'Emma', 0],
    ['noah', 'Noah', 1]
  ] as const) {
    handle.db.insert(people).values({ id, name, color: '#8E4EC6', role: 'child', sortOrder, createdAt: '2026-01-01T00:00:00Z' }).run()
  }
  chores = createChoresService(handle.db, () => 'America/Regina')
  rewards = createRewardsService(handle.db, chores)
})
afterEach(() => handle.sqlite.close())

describe('saving up for a coin reward (OPE-26)', () => {
  it('a kid picks one goal; picking another replaces it', () => {
    const lego = rewards.create({ title: 'Lego set', costStars: 40, currency: 'coins' })
    const book = rewards.create({ title: 'Book', costStars: 15, currency: 'coins' })
    expect(rewards.goals()).toEqual([])
    rewards.setGoal('emma', lego.id)
    rewards.setGoal('noah', book.id)
    rewards.setGoal('emma', book.id)
    const goals = rewards.goals()
    expect(goals).toHaveLength(2)
    expect(goals.find((g) => g.personId === 'emma')?.rewardId).toBe(book.id)
    rewards.clearGoal('emma')
    expect(rewards.goals().map((g) => g.personId)).toEqual(['noah'])
  })

  it('only fixed-price coin rewards can be saved up for', () => {
    const gum = rewards.create({ title: 'Gum', costStars: 5 })
    expect(() => rewards.setGoal('emma', gum.id)).toThrow(/Only coin rewards/)
    expect(() => rewards.setGoal('emma', VIDEO_GAME_REWARD_ID)).toThrow(/Only coin rewards/)
    expect(() => rewards.setGoal('ghost', gum.id)).toThrow()
  })

  it("nothing is set aside: the coins stay spendable and the goal doesn't block other buys", () => {
    const lego = rewards.create({ title: 'Lego set', costStars: 40, currency: 'coins' })
    const candy = rewards.create({ title: 'Candy', costStars: 5, currency: 'coins' })
    rewards.adjust('emma', 10, 'coins')
    rewards.setGoal('emma', lego.id)
    rewards.grant(rewards.redeem(candy.id, 'emma').id)
    expect(chores.balanceOf('emma', 'coins')).toBe(5)
    expect(rewards.goals()).toHaveLength(1)
  })

  it('getting the goal reward ends the goal; a "no" keeps it', () => {
    const lego = rewards.create({ title: 'Lego set', costStars: 10, currency: 'coins' })
    rewards.adjust('emma', 10, 'coins')
    rewards.setGoal('emma', lego.id)
    rewards.deny(rewards.redeem(lego.id, 'emma').id)
    expect(rewards.goals()).toHaveLength(1)
    rewards.grant(rewards.redeem(lego.id, 'emma').id)
    expect(rewards.goals()).toEqual([])
  })

  it('a goal whose reward is deleted, hidden or switched to stars drops out', () => {
    const lego = rewards.create({ title: 'Lego set', costStars: 40, currency: 'coins' })
    rewards.setGoal('emma', lego.id)
    rewards.update({ id: lego.id, currency: 'stars' })
    expect(rewards.goals()).toEqual([])
    rewards.update({ id: lego.id, currency: 'coins' })
    expect(rewards.goals()).toHaveLength(1)
    rewards.remove(lego.id)
    expect(rewards.goals()).toEqual([])
  })

  it('goalsReached lists only kids with enough coins now', () => {
    const lego = rewards.create({ title: 'Lego set', costStars: 12, currency: 'coins' })
    rewards.setGoal('emma', lego.id)
    rewards.setGoal('noah', lego.id)
    rewards.adjust('emma', 12, 'coins')
    rewards.adjust('noah', 11, 'coins')
    expect(rewards.goalsReached()).toEqual([
      expect.objectContaining({ personId: 'emma', rewardId: lego.id, rewardTitle: 'Lego set', cost: 12 })
    ])
  })
})

describe('goal progress', () => {
  it('counts toward the price, never past it or below zero', () => {
    expect(goalProgress(14, 40)).toEqual({ have: 14, cost: 40, left: 26, ratio: 0.35, reached: false })
    expect(goalProgress(55, 40)).toMatchObject({ have: 40, left: 0, ratio: 1, reached: true })
    expect(goalProgress(-3, 40)).toMatchObject({ have: 0, left: 40, ratio: 0, reached: false })
  })

  it('a goal picked again is a new key', () => {
    expect(goalKey({ personId: 'emma', rewardId: 'r', setAt: 'a' })).not.toBe(goalKey({ personId: 'emma', rewardId: 'r', setAt: 'b' }))
  })
})

describe('"saved up" push', () => {
  const base: PushState = { nowMs: Date.parse('2026-12-07T19:00:00Z'), names: new Map([['emma', 'Emma']]), chat: [], approvals: [], leaves: [], timers: [], weather: [] }
  it('goes to parents with the approvals, once per goal', () => {
    const goal = { personId: 'emma', rewardId: 'lego', rewardTitle: 'Lego set', cost: 40, setAt: '2026-12-01T00:00:00Z' }
    const [a] = dueAlerts({ ...base, goals: [goal] })
    expect(a).toMatchObject({ kind: 'approvals', channel: 'shop', title: '🎯 Emma saved up for Lego set', tab: 'chores' })
    expect(a.key).toBe('goal:emma:lego:2026-12-01T00:00:00Z')
    expect(dueAlerts(base)).toEqual([])
  })
})

describe('database v19', () => {
  it('a v18 database upgrades with no goals', () => {
    const sqlite = new Database(':memory:')
    runMigrations(sqlite, 18)
    runMigrations(sqlite, 19)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM reward_goals').get()).toEqual({ n: 0 })
    expect(sqlite.pragma('user_version', { simple: true })).toBe(19)
    sqlite.close()
  })
})
