import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import type { DayChoreDto, PersonDto } from '@shared/types'
import { sortDayChores } from '@shared/choreOrder'
import { stillShown } from '@shared/todo'
import { useChoreMutations, useChoresDay } from '../api/hooks'
import { BottomSheet, Card, CheckCircle, CoinIcon, EmptyNote, GhostButton, PrimaryButton, TextInput } from '../components/ui'

/** Re-read the time now and then, so a ticked To do leaves once its 10-minute undo window is up. */
function useNowTick(ms = 20_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/** − N + for a To do's coins (0–99). */
function CoinStepper({ value, onChange }: { value: number; onChange: Dispatch<SetStateAction<number>> }) {
  const btn = 'pressable flex h-11 w-11 items-center justify-center rounded-full bg-paper-deep text-xl font-extrabold'
  return (
    <div className="flex shrink-0 items-center gap-1.5" data-todo-coins>
      <button type="button" aria-label="Fewer coins" className={btn} onClick={() => onChange((v) => Math.max(0, v - 1))}>
        −
      </button>
      <span className="min-w-11 text-center text-base font-extrabold tabular-nums">
        <CoinIcon /> {value}
      </span>
      <button type="button" aria-label="More coins" className={btn} onClick={() => onChange((v) => Math.min(99, v + 1))}>
        +
      </button>
    </div>
  )
}

/**
 * One-off To do items (decorate the Christmas tree): add them here; they show on the tablet's To do
 * tile and Chores screen every day until someone does them. Ticking one asks who did it (and pays
 * its coins, if any); it stays ticked for 10 minutes — tap again to undo — then it's gone.
 */
export function TodoCard({ today, people, onClaim }: { today: string; people: PersonDto[]; onClaim: (choreId: string) => void }) {
  const { data: day = [] } = useChoresDay(today)
  const mutations = useChoreMutations()
  const now = useNowTick()
  const [text, setText] = useState('')
  const [coins, setCoins] = useState(0)
  const [editing, setEditing] = useState<DayChoreDto | null>(null)
  const todos = sortDayChores(day.filter((c) => c.untilDone && stillShown(c, now)))
  const add = (): void => {
    const title = text.trim()
    if (!title) return
    mutations.create.mutate(
      { title, starsValue: 0, coinsValue: coins, untilDone: true },
      {
        onSuccess: () => {
          setText('')
          setCoins(0)
        }
      }
    )
  }
  return (
    <Card>
      <div data-todo-card>
        <h2 className="mb-1 font-display text-xl font-semibold">To do</h2>
        {todos.length === 0 && <EmptyNote>Nothing to do — add a one-off job below.</EmptyNote>}
        {todos.map((t) => {
          const who = people.find((p) => p.id === t.completedBy)
          // to do → "who did it?"; ticked (within the 10 minutes) → undo
          const tap = (): void => {
            if (t.completed) mutations.uncomplete.mutate({ choreId: t.choreId, date: today })
            else onClaim(t.choreId)
          }
          return (
            <div key={t.choreId} className="flex items-center border-b border-line/60 last:border-0" data-todo={t.completed ? 'done' : 'open'}>
              <CheckCircle checked={t.completed} color={who?.color ?? '#999'} onTap={tap} label={`${t.completed ? 'Undo' : 'Done:'} ${t.title}`} />
              <span className="min-w-0 flex-1 cursor-pointer py-2" onClick={tap}>
                <span className={`block truncate text-base font-semibold ${t.completed ? 'text-ink-faint line-through' : ''}`}>{t.title}</span>
                {t.completed && who && (
                  <span className="block truncate text-xs font-extrabold text-ink-faint">{who.name} · tap to undo</span>
                )}
              </span>
              {t.coinsValue > 0 && (
                <span className="shrink-0 text-sm font-extrabold text-ink-faint">
                  <CoinIcon /> {t.coinsValue}
                </span>
              )}
              {!t.completed && (
                <button
                  type="button"
                  aria-label={`Edit ${t.title}`}
                  onClick={() => setEditing(t)}
                  className="pressable ml-1 flex h-11 w-9 shrink-0 items-center justify-center text-lg font-extrabold text-ink-faint"
                >
                  ⋯
                </button>
              )}
            </div>
          )
        })}
        {/* quick add: a name, optional coins */}
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            add()
          }}
          data-todo-add
        >
          <div className="min-w-0 flex-1 basis-40">
            <TextInput value={text} onChange={setText} placeholder="Add a to do…" />
          </div>
          <CoinStepper value={coins} onChange={setCoins} />
          <PrimaryButton type="submit" disabled={text.trim() === '' || mutations.create.isPending}>
            Add
          </PrimaryButton>
        </form>
      </div>
      {editing && <EditTodoSheet todo={editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}

/** Rename a To do, change its coins, or remove it. */
function EditTodoSheet({ todo, onClose }: { todo: DayChoreDto; onClose: () => void }) {
  const mutations = useChoreMutations()
  const [title, setTitle] = useState(todo.title)
  const [coins, setCoins] = useState(todo.coinsValue)
  const [confirm, setConfirm] = useState(false)
  return (
    <BottomSheet onClose={onClose} label="Edit to do">
      <div className="flex flex-col gap-4" data-todo-sheet>
        <h2 className="font-display text-xl font-semibold">Edit to do</h2>
        <TextInput value={title} onChange={setTitle} />
        <div className="flex items-center gap-3">
          <span className="flex-1 text-base font-bold text-ink-soft">Coins for doing it</span>
          <CoinStepper value={coins} onChange={setCoins} />
        </div>
        <PrimaryButton
          disabled={title.trim() === ''}
          onClick={() => mutations.update.mutate({ id: todo.choreId, title: title.trim(), coinsValue: coins }, { onSuccess: onClose })}
        >
          Save
        </PrimaryButton>
        <GhostButton
          onClick={() => {
            if (!confirm) setConfirm(true)
            else mutations.remove.mutate({ id: todo.choreId }, { onSuccess: onClose })
          }}
        >
          {confirm ? 'Tap again to remove it' : 'Remove'}
        </GhostButton>
      </div>
    </BottomSheet>
  )
}
