import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import type { DayChoreDto, PersonDto } from '@shared/types'
import { useChoreMutations } from '../api/hooks'
import { BottomSheet, CheckCircle, GemIcon, GhostButton, PrimaryButton, TextInput } from '../components/ui'

/*
 * One-off To do items (decorate the Christmas tree) on the phone's Chores tab: they sit in "Still to do
 * today" every day until someone does them. Ticking one asks who did it (and pays its gems, if any); it
 * stays ticked for 10 minutes (tap again to undo), then it's gone. Added from the "+ Add" sheet.
 */

/** Re-read the time now and then, so a ticked To do leaves once its 10-minute undo window is up. */
export function useNowTick(ms = 20_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/** − N + for a To do's gems (0–99). */
export function GemStepper({ value, onChange }: { value: number; onChange: Dispatch<SetStateAction<number>> }) {
  const btn = 'pressable flex h-11 w-11 items-center justify-center rounded-full bg-paper-deep text-xl font-extrabold'
  return (
    <div className="flex shrink-0 items-center gap-1.5" data-todo-coins>
      <button type="button" aria-label="Fewer gems" className={btn} onClick={() => onChange((v) => Math.max(0, v - 1))}>
        −
      </button>
      <span className="min-w-11 text-center text-base font-extrabold tabular-nums">
        <GemIcon /> {value}
      </span>
      <button type="button" aria-label="More gems" className={btn} onClick={() => onChange((v) => Math.min(99, v + 1))}>
        +
      </button>
    </div>
  )
}

/** One To do in a list: tick → "who did it?" (`onClaim`); ticked → tap to undo; ⋯ edits it. */
export function TodoRow({ todo: t, people, today, onClaim }: { todo: DayChoreDto; people: PersonDto[]; today: string; onClaim: (choreId: string) => void }) {
  const mutations = useChoreMutations()
  const [editing, setEditing] = useState(false)
  const who = people.find((p) => p.id === t.completedBy)
  const tap = (): void => {
    if (t.completed) mutations.uncomplete.mutate({ choreId: t.choreId, date: today })
    else onClaim(t.choreId)
  }
  return (
    <div className="flex items-center border-b border-line/60 last:border-0" data-todo={t.completed ? 'done' : 'open'}>
      <CheckCircle checked={t.completed} color={who?.color ?? '#999'} onTap={tap} label={`${t.completed ? 'Undo' : 'Done:'} ${t.title}`} />
      <span className="min-w-0 flex-1 cursor-pointer py-2" onClick={tap}>
        <span className={`block truncate text-base font-semibold ${t.completed ? 'text-ink-faint line-through' : ''}`}>{t.title}</span>
        <span className="block truncate text-xs font-extrabold text-ink-faint">
          {t.completed && who ? `${who.name} · tap to undo` : 'To do · until done'}
        </span>
      </span>
      {t.coinsValue > 0 && (
        <span className="shrink-0 text-sm font-extrabold text-ink-faint">
          <GemIcon /> {t.coinsValue}
        </span>
      )}
      {!t.completed && (
        <button
          type="button"
          aria-label={`Edit ${t.title}`}
          onClick={() => setEditing(true)}
          className="pressable ml-1 flex h-11 w-9 shrink-0 items-center justify-center text-lg font-extrabold text-ink-faint"
        >
          ⋯
        </button>
      )}
      {editing && <EditTodoSheet todo={t} onClose={() => setEditing(false)} />}
    </div>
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
          <span className="flex-1 text-base font-bold text-ink-soft">Gems for doing it</span>
          <GemStepper value={coins} onChange={setCoins} />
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
