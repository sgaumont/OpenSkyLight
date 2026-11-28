import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { DateTime } from 'luxon'
import { openDatabase, type DbHandle } from '../../src/main/db/client'
import { runMigrations } from '../../src/main/db/migrations'
import { people } from '../../src/main/db/schema'
import { createChoresService } from '../../src/main/services/choresService'
import { stillShown, TODO_UNDO_MS } from '../../src/shared/todo'
import { DEFAULT_HOME_LAYOUT, TILE_SPECS } from '../../src/shared/home'
import { settingsPatchSchema } from '../../src/shared/ipc/schemas'

const ZONE = 'America/Regina'
let handle: DbHandle
let chores: ReturnType<typeof createChoresService>
const today = (): string => DateTime.now().setZone(ZONE).toISODate()!
const plus = (days: number): string => DateTime.now().setZone(ZONE).plus({ days }).toISODate()!

beforeEach(() => {
  handle = openDatabase(':memory:')
  for (const [id, name, sortOrder] of [
    ['emma', 'Emma', 0],
    ['noah', 'Noah', 1]
  ] as const) {
    handle.db.insert(people).values({ id, name, color: '#8E4EC6', role: 'child', sortOrder, createdAt: '2026-01-01T00:00:00Z' }).run()
  }
  chores = createChoresService(handle.db, () => ZONE)
})
afterEach(() => handle.sqlite.close())

describe('one-off To do items', () => {
  it('is on every day from today until someone does it — anyone, once, no stars', () => {
    const t = chores.create({ title: 'Decorate the tree', starsValue: 5, coinsValue: 3, untilDone: true, mode: 'each', assignees: ['emma'], recurrence: { freq: 'daily' } })
    expect(t).toMatchObject({ untilDone: true, mode: 'anyone', starsValue: 0, coinsValue: 3, recurrence: null, times: 1 })
    for (const d of [today(), plus(1), plus(30)]) {
      expect(chores.getDay(d).map((c) => [c.title, c.untilDone, c.completed, c.doneAt])).toEqual([['Decorate the tree', true, false, null]])
    }
    expect(chores.getDay(plus(-1))).toEqual([])
  })

  it('ticking it pays its coins, shows it ticked that day only, and drops it from every list', () => {
    const t = chores.create({ title: 'Decorate the tree', starsValue: 0, coinsValue: 3, untilDone: true })
    chores.complete(t.id, today(), 'noah')
    expect(chores.balanceOf('noah', 'coins')).toBe(3)
    const [shown] = chores.getDay(today())
    expect(shown).toMatchObject({ completed: true, completedBy: 'noah', untilDone: true })
    expect(shown.doneAt).not.toBeNull()
    expect(chores.getDay(plus(1))).toEqual([])
    expect(chores.list()).toEqual([])
    // done once, ever: another tick does nothing
    chores.complete(t.id, today(), 'emma')
    expect(chores.balanceOf('emma', 'coins')).toBe(0)
  })

  it('undo puts it back on the list and takes the coins back', () => {
    const t = chores.create({ title: 'Return library books', starsValue: 0, coinsValue: 2, untilDone: true })
    chores.complete(t.id, today(), 'emma')
    chores.uncomplete(t.id, today())
    expect(chores.balanceOf('emma', 'coins')).toBe(0)
    expect(chores.getDay(plus(1)).map((c) => [c.title, c.completed])).toEqual([['Return library books', false]])
    expect(chores.list().map((c) => c.title)).toEqual(['Return library books'])
  })

  it('editing keeps it a To do; removing it removes it', () => {
    const t = chores.create({ title: 'Tree', starsValue: 0, untilDone: true })
    const e = chores.update({ id: t.id, title: 'Decorate the tree', coinsValue: 4, starsValue: 9, recurrence: { freq: 'daily' }, mode: 'each', assignees: ['emma'] })
    expect(e).toMatchObject({ title: 'Decorate the tree', coinsValue: 4, starsValue: 0, recurrence: null, mode: 'anyone', untilDone: true })
    chores.remove(t.id)
    expect(chores.getDay(today())).toEqual([])
  })

  it('regular chores, including "One time" ones, are unchanged', () => {
    const once = chores.create({ title: 'One time', starsValue: 1, recurrence: null, anchorDate: plus(1) })
    expect(once.untilDone).toBe(false)
    expect(chores.getDay(plus(1)).map((c) => c.title)).toEqual(['One time'])
    expect(chores.getDay(plus(2))).toEqual([])
  })

  it('a ticked To do stays on screen for the undo window, then not', () => {
    const doneAt = '2026-11-28T18:00:00.000Z'
    const t0 = Date.parse(doneAt)
    expect(stillShown({ untilDone: true, doneAt: null }, t0)).toBe(true)
    expect(stillShown({ untilDone: true, doneAt }, t0 + TODO_UNDO_MS - 1)).toBe(true)
    expect(stillShown({ untilDone: true, doneAt }, t0 + TODO_UNDO_MS)).toBe(false)
    expect(stillShown({ untilDone: false, doneAt }, t0 + TODO_UNDO_MS * 10)).toBe(true)
    expect(TODO_UNDO_MS).toBe(10 * 60_000)
  })

  it('there is a To do home tile type', () => {
    expect(TILE_SPECS.todo).toMatchObject({ allowMultiple: false })
    const layout = [...DEFAULT_HOME_LAYOUT.filter((t) => t.type !== 'todo')]
    const tile = { id: 'todo-1', type: 'todo', x: 0, y: 0, w: TILE_SPECS.todo.defaultW, h: TILE_SPECS.todo.defaultH }
    expect(settingsPatchSchema.safeParse({ patch: { homeLayout: [...layout, tile] } }).success).toBe(true)
  })
})

describe('database v17', () => {
  it('a v16 database upgrades with every chore a normal one', () => {
    const sqlite = new Database(':memory:')
    runMigrations(sqlite, 16)
    sqlite
      .prepare("INSERT INTO chores (id, title, stars_value, created_at) VALUES ('c1', 'Dishes', 1, '2026-11-01T00:00:00Z')")
      .run()
    runMigrations(sqlite, 17)
    expect(sqlite.pragma('user_version', { simple: true })).toBe(17)
    expect(sqlite.prepare('SELECT until_done, done_at FROM chores').get()).toEqual({ until_done: 0, done_at: null })
    sqlite.close()
  })
})
