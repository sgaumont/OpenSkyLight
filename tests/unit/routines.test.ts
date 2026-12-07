import { beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { openDatabase, type DbHandle } from '../../src/main/db/client'
import { runMigrations } from '../../src/main/db/migrations'
import { createChoresService, type ChoresService } from '../../src/main/services/choresService'

const DAY = '2026-12-01'
const NEXT_DAY = '2026-12-02'

describe('AM / PM routines (v0.8.200)', () => {
  let handle: DbHandle
  let chores: ChoresService
  beforeEach(() => {
    handle = openDatabase(':memory:')
    chores = createChoresService(handle.db, () => 'America/Regina')
    handle.sqlite
      .prepare("INSERT INTO people (id, name, color, role, sort_order, created_at) VALUES ('kid1','Ava','#8E4EC6','child',0,'2026-01-01T00:00:00Z')")
      .run()
  })
  const make = () =>
    chores.createChecklist({
      title: 'Morning routine',
      assignees: ['kid1'],
      recurrence: { freq: 'daily' },
      anchorDate: DAY,
      slot: 'am',
      coins: 5,
      dueTime: '08:05',
      items: [
        { title: 'Make bed', icon: '🛏️' },
        { title: 'Brush teeth', icon: '🪥', timerMinutes: 2 }
      ]
    })

  it('keeps its slot, coins, time, step icons and timers', () => {
    const r = make()
    expect(r).toMatchObject({ slot: 'am', coins: 5, dueTime: '08:05' })
    expect(r.items.map((i) => [i.title, i.icon, i.timerMinutes])).toEqual([
      ['Make bed', '🛏️', null],
      ['Brush teeth', '🪥', 2]
    ])
    const [day] = chores.checklistsDay(DAY)
    expect(day).toMatchObject({ slot: 'am', coins: 5, dueTime: '08:05' })
    expect(day.items[1]).toMatchObject({ icon: '🪥', timerMinutes: 2 })
  })

  it('a plain checklist editor leaves the routine fields alone', () => {
    const r = make()
    chores.updateChecklist({ id: r.id, title: 'Mornings', assignees: ['kid1'], recurrence: { freq: 'daily' }, items: r.items })
    expect(chores.checklists()[0]).toMatchObject({ title: 'Mornings', slot: 'am', coins: 5, dueTime: '08:05' })
  })

  it('pays its coins only when a parent approves; once signed off its steps are locked for the day', () => {
    const r = make()
    for (const i of r.items) chores.complete(i.id, DAY, 'kid1')
    expect(chores.pendingUnlocks(DAY)[0]).toMatchObject({ checklistId: r.id, coins: 5 })
    expect(chores.balanceOf('kid1', 'coins')).toBe(0)
    // before sign-off a step can still be un-ticked
    chores.uncomplete(r.items[0].id, DAY, 'kid1')
    expect(chores.checklistsDay(DAY)[0].people[0].unlock).toBe('locked')
    chores.complete(r.items[0].id, DAY, 'kid1')
    chores.approveUnlock(r.id, 'kid1', DAY)
    expect(chores.balanceOf('kid1', 'coins')).toBe(5)
    expect(chores.balanceOf('kid1')).toBe(0) // no stars
    // v0.8.212: signed off = locked until tomorrow
    expect(() => chores.uncomplete(r.items[0].id, DAY, 'kid1')).toThrow(/stays done until tomorrow/)
    expect(chores.balanceOf('kid1', 'coins')).toBe(5)
    expect(chores.checklistsDay(DAY)[0].people[0]).toMatchObject({ done: r.items.length, unlock: 'approved' })
    // the next day is a fresh start
    expect(chores.checklistsDay(NEXT_DAY)[0].people[0]).toMatchObject({ done: 0, unlock: 'locked' })
  })

  it('Send back pays nothing and un-ticks the steps', () => {
    const r = make()
    for (const i of r.items) chores.complete(i.id, DAY, 'kid1')
    chores.sendBackUnlock(r.id, 'kid1', DAY)
    expect(chores.balanceOf('kid1', 'coins')).toBe(0)
    expect(chores.checklistsDay(DAY)[0].people[0]).toMatchObject({ done: 0, unlock: 'locked' })
  })
})

describe('database v18', () => {
  it('a v17 database upgrades; its checklists are plain ones', () => {
    const sqlite = new Database(':memory:')
    runMigrations(sqlite, 17)
    sqlite
      .prepare("INSERT INTO chore_checklists (id, title, assignees, created_at) VALUES ('c1', 'Screen time', '[]', '2026-01-01T00:00:00Z')")
      .run()
    runMigrations(sqlite, 18)
    expect(sqlite.prepare('SELECT slot, coins, due_time FROM chore_checklists').get()).toEqual({ slot: null, coins: 0, due_time: null })
    expect(sqlite.pragma('user_version', { simple: true })).toBe(18)
  })
})
