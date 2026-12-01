import { and, asc, eq, isNull, max } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { AppDb } from '../db/client'
import { listItems, lists } from '../db/schema'
import { uuidv7 } from '@shared/uuid'
import { isoUtc } from '@shared/dates'
import type { ListDto, ListItemDto, ListKind } from '@shared/types'
import { notFound } from './errors'

function itemDto(row: typeof listItems.$inferSelect): ListItemDto {
  return { id: row.id, text: row.text, checked: row.checked, sortOrder: row.sortOrder }
}

export function createListsService(db: AppDb) {
  function getAll(): ListDto[] {
    const listRows = db
      .select()
      .from(lists)
      .where(isNull(lists.deletedAt))
      .orderBy(asc(lists.sortOrder), asc(lists.name))
      .all()
    if (listRows.length === 0) return []
    const itemRows = db.select().from(listItems).orderBy(asc(listItems.sortOrder), asc(listItems.createdAt)).all()
    const byList = new Map<string, ListItemDto[]>()
    for (const item of itemRows) {
      const arr = byList.get(item.listId) ?? []
      arr.push(itemDto(item))
      byList.set(item.listId, arr)
    }
    return listRows.map((l) => {
      const items = byList.get(l.id) ?? []
      // unchecked first, then checked (each keeping their own order)
      items.sort((a, b) => Number(a.checked) - Number(b.checked))
      return { id: l.id, name: l.name, color: l.color, kind: l.kind, items }
    })
  }

  function create(input: { name: string; color: string; kind: ListKind }): ListDto {
    const id = uuidv7()
    const [{ value: maxSort }] = db.select({ value: max(lists.sortOrder) }).from(lists).all()
    db.insert(lists)
      .values({ id, name: input.name, color: input.color, kind: input.kind, sortOrder: (maxSort ?? 0) + 1 })
      .run()
    return { id, name: input.name, color: input.color, kind: input.kind, items: [] }
  }

  function update(input: { id: string; name?: string; color?: string }): ListDto {
    const patch: Partial<typeof lists.$inferInsert> = {}
    if (input.name !== undefined) patch.name = input.name
    if (input.color !== undefined) patch.color = input.color
    const result = db
      .update(lists)
      .set(patch)
      .where(and(eq(lists.id, input.id), isNull(lists.deletedAt)))
      .run()
    if (result.changes === 0) throw notFound('List')
    const all = getAll()
    return all.find((l) => l.id === input.id)!
  }

  function remove(id: string): void {
    const result = db
      .update(lists)
      .set({ deletedAt: isoUtc(DateTime.utc()) })
      .where(and(eq(lists.id, id), isNull(lists.deletedAt)))
      .run()
    if (result.changes === 0) throw notFound('List')
  }

  /** Undo a delete (the phone's "Deleted · Undo"): the list comes back with its items, which were never removed. */
  function restore(id: string): void {
    const result = db.update(lists).set({ deletedAt: null }).where(eq(lists.id, id)).run()
    if (result.changes === 0) throw notFound('List')
  }

  function addItem(listId: string, text: string): ListItemDto {
    const [list] = db.select().from(lists).where(and(eq(lists.id, listId), isNull(lists.deletedAt))).all()
    if (!list) throw notFound('List')
    const [{ value: maxSort }] = db
      .select({ value: max(listItems.sortOrder) })
      .from(listItems)
      .where(eq(listItems.listId, listId))
      .all()
    const id = uuidv7()
    const row: typeof listItems.$inferInsert = {
      id,
      listId,
      text,
      checked: false,
      sortOrder: (maxSort ?? 0) + 1,
      createdAt: isoUtc(DateTime.utc())
    }
    db.insert(listItems).values(row).run()
    return { id, text, checked: false, sortOrder: row.sortOrder! }
  }

  function toggleItem(id: string): void {
    const [item] = db.select().from(listItems).where(eq(listItems.id, id)).all()
    if (!item) throw notFound('Item')
    db.update(listItems)
      .set({ checked: !item.checked, checkedAt: item.checked ? null : isoUtc(DateTime.utc()) })
      .where(eq(listItems.id, id))
      .run()
  }

  function removeItem(id: string): void {
    const result = db.delete(listItems).where(eq(listItems.id, id)).run()
    if (result.changes === 0) throw notFound('Item')
  }

  /** Removes the list's ticked items and returns them, so the phone can offer Undo. */
  function clearChecked(listId: string): ListItemDto[] {
    const where = and(eq(listItems.listId, listId), eq(listItems.checked, true))
    const removed = db.select().from(listItems).where(where).all().map(itemDto)
    db.delete(listItems).where(where).run()
    return removed
  }

  /** Undo a "Clear done": puts the items back, ticked, with their ids and order. Ids already there are skipped. */
  function restoreItems(listId: string, items: { id: string; text: string; sortOrder: number }[]): void {
    const [list] = db.select().from(lists).where(and(eq(lists.id, listId), isNull(lists.deletedAt))).all()
    if (!list) throw notFound('List')
    const now = isoUtc(DateTime.utc())
    for (const item of items) {
      db.insert(listItems)
        .values({ id: item.id, listId, text: item.text, checked: true, checkedAt: now, sortOrder: item.sortOrder, createdAt: now })
        .onConflictDoNothing()
        .run()
    }
  }

  return { getAll, create, update, remove, restore, addItem, toggleItem, removeItem, clearChecked, restoreItems }
}

export type ListsService = ReturnType<typeof createListsService>
