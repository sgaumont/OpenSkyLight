import { useEffect, useState } from 'react'
import type { ListDto, ListItemDto } from '@shared/types'
import { useListMutations, useLists } from '../api/hooks'
import { Card, CheckCircle, EmptyNote, GhostButton, PrimaryButton, TextInput } from '../components/ui'
import { TrashIcon } from '../components/icons'

const LIST_COLORS = ['#46A758', '#0091FF', '#FFB224', '#6E56CF', '#E5484D', '#D95B3A']

/** How long the "Deleted · Undo" bar stays up. */
const UNDO_MS = 8000

type Undo = { id: number; text: string; run: () => void }

export function ListsPage() {
  const { data: lists = [], isPending } = useLists()
  const mutations = useListMutations()
  const [newName, setNewName] = useState('')
  const [adding, setAdding] = useState(false)
  // the last delete or Clear done, undoable for a few seconds
  const [undo, setUndo] = useState<Undo | null>(null)
  useEffect(() => {
    if (!undo) return
    const t = setTimeout(() => setUndo((u) => (u?.id === undo.id ? null : u)), UNDO_MS)
    return () => clearTimeout(t)
  }, [undo])
  const offer = (text: string, run: () => void): void => setUndo({ id: Date.now(), text, run })
  const onDeleted = (list: ListDto): void => offer(`Deleted “${list.name}”`, () => mutations.restore.mutate({ id: list.id }))
  const onCleared = (list: ListDto, items: ListItemDto[]): void => {
    if (items.length === 0) return
    offer(`Cleared ${items.length} done from “${list.name}”`, () =>
      mutations.restoreItems.mutate({
        listId: list.id,
        items: items.map(({ id, text, sortOrder }) => ({ id, text, sortOrder }))
      })
    )
  }

  const createList = (): void => {
    const name = newName.trim()
    if (!name) return
    mutations.create.mutate({ name, color: LIST_COLORS[lists.length % LIST_COLORS.length], kind: 'custom' })
    setNewName('')
    setAdding(false)
  }

  return (
    <div className="flex flex-col gap-4">
      {isPending && <EmptyNote>Loading…</EmptyNote>}
      {!isPending && lists.length === 0 && <EmptyNote>No lists yet — create the first one below.</EmptyNote>}
      {lists.map((list) => (
        <ListCard key={list.id} list={list} mutations={mutations} onDeleted={onDeleted} onCleared={onCleared} />
      ))}

      {adding ? (
        <Card>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              createList()
            }}
          >
            <TextInput value={newName} onChange={setNewName} placeholder="List name" autoFocus />
            <PrimaryButton type="submit" disabled={!newName.trim()}>
              Create
            </PrimaryButton>
          </form>
        </Card>
      ) : (
        <GhostButton onClick={() => setAdding(true)}>+ New list</GhostButton>
      )}

      {undo && (
        <div
          className="fixed inset-x-4 z-20 flex items-center gap-2 rounded-2xl bg-ink py-1.5 pr-1.5 pl-4 text-paper shadow-card animate-rise"
          style={{ bottom: 'calc(env(safe-area-inset-bottom) + 4.5rem)' }}
          role="status"
          data-undo-bar
        >
          <span className="line-clamp-2 min-w-0 flex-1 text-base font-bold">{undo.text}</span>
          <button
            type="button"
            onClick={() => {
              undo.run()
              setUndo(null)
            }}
            className="pressable min-h-11 rounded-xl px-4 text-base font-extrabold text-ember"
          >
            Undo
          </button>
        </div>
      )}
    </div>
  )
}

function ListCard({
  list,
  mutations,
  onDeleted,
  onCleared
}: {
  list: ListDto
  mutations: ReturnType<typeof useListMutations>
  onDeleted: (list: ListDto) => void
  onCleared: (list: ListDto, items: ListItemDto[]) => void
}) {
  const [text, setText] = useState('')
  const [showDone, setShowDone] = useState(false)
  // 🗑 asks first: "Delete Groceries and its 5 items?"
  const [confirmDelete, setConfirmDelete] = useState(false)
  const unchecked = list.items.filter((i) => !i.checked)
  const checked = list.items.filter((i) => i.checked)

  const add = (): void => {
    const t = text.trim()
    if (!t) return
    mutations.addItem.mutate({ listId: list.id, text: t })
    setText('')
  }

  return (
    <Card>
      <div className="mb-1 flex items-center gap-2.5">
        <span className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: list.color }} />
        <h2 className="flex-1 truncate font-display text-xl font-semibold">{list.name}</h2>
        {checked.length > 0 && (
          <button
            type="button"
            onClick={() => mutations.clearChecked.mutate({ listId: list.id }, { onSuccess: (items) => onCleared(list, items) })}
            className="pressable rounded-lg px-2 py-1 text-sm font-extrabold text-ink-faint"
          >
            Clear {checked.length} done
          </button>
        )}
        <button
          type="button"
          onClick={() => setConfirmDelete(true)}
          aria-label={`Delete the ${list.name} list`}
          className="pressable flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-faint"
          data-delete-list
        >
          <TrashIcon />
        </button>
      </div>
      {confirmDelete && (
        <div className="mb-2 rounded-xl bg-ember-soft p-3" data-delete-confirm>
          <p className="text-base font-bold text-ink">
            Delete “{list.name}”{list.items.length > 0 ? ` and its ${list.items.length} item${list.items.length === 1 ? '' : 's'}` : ''}?
          </p>
          <div className="mt-2 flex gap-2 [&>*]:flex-1">
            <GhostButton onClick={() => setConfirmDelete(false)}>Cancel</GhostButton>
            <PrimaryButton
              onClick={() => mutations.remove.mutate({ id: list.id }, { onSuccess: () => onDeleted(list) })}
              disabled={mutations.remove.isPending}
            >
              Delete
            </PrimaryButton>
          </div>
        </div>
      )}

      {unchecked.map((item) => (
        <div key={item.id} className="flex items-center border-b border-line/60 last:border-0">
          <CheckCircle
            checked={false}
            color={list.color}
            onTap={() => mutations.toggleItem.mutate({ id: item.id })}
            label={`Check off ${item.text}`}
          />
          <span className="min-w-0 flex-1 truncate py-2 text-base font-semibold">{item.text}</span>
        </div>
      ))}
      {unchecked.length === 0 && checked.length > 0 && (
        <p className="py-2 text-sm font-bold text-ink-faint">All done! 🎉</p>
      )}

      {checked.length > 0 && (
        <button
          type="button"
          onClick={() => setShowDone((v) => !v)}
          className="pressable mt-1 text-sm font-extrabold text-ink-faint"
        >
          {showDone ? 'Hide' : 'Show'} {checked.length} done
        </button>
      )}
      {showDone &&
        checked.map((item) => (
          <div key={item.id} className="flex items-center opacity-60">
            <CheckCircle
              checked
              color={list.color}
              onTap={() => mutations.toggleItem.mutate({ id: item.id })}
              label={`Uncheck ${item.text}`}
            />
            <span className="min-w-0 flex-1 truncate py-2 text-base font-semibold line-through">{item.text}</span>
          </div>
        ))}

      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <TextInput value={text} onChange={setText} placeholder="Add an item" />
        <PrimaryButton type="submit" disabled={!text.trim()}>
          Add
        </PrimaryButton>
      </form>
    </Card>
  )
}
