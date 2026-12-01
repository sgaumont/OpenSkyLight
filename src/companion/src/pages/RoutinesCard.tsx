import { useState } from 'react'
import { DateTime } from 'luxon'
import type { ChecklistDto, PersonDto, RecurrenceInput, RoutineSlot } from '@shared/types'
import { ROUTINE_ICONS, ROUTINE_TEMPLATES, ROUTINE_TITLES } from '@shared/routineIcons'
import { useChecklistMutations, useChecklists } from '../api/hooks'
import { BottomSheet, Card, CoinIcon, GhostButton, PersonAvatar, PrimaryButton, TextInput } from '../components/ui'

const SLOTS: RoutineSlot[] = ['am', 'pm']
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const TIMER_CHOICES = [null, 1, 2, 3, 5, 10, 15, 20, 30]

type Step = { id?: string; title: string; icon: string | null; timerMinutes: number | null }

/** 7 days → daily; otherwise weekly on those days (0 = Monday). */
function recurrenceOf(days: number[]): RecurrenceInput {
  return days.length === 7 ? { freq: 'daily' } : { freq: 'weekly', byWeekdays: days.length > 0 ? days : [0, 1, 2, 3, 4] }
}
function daysOf(r: RecurrenceInput | null): number[] {
  if (!r || r.freq === 'daily') return [0, 1, 2, 3, 4, 5, 6]
  return r.byWeekdays ?? [0, 1, 2, 3, 4, 5, 6]
}

/**
 * ⚙ Manage → Routines (v0.8.200): each kid's own AM and PM routine — picture steps (some with a
 * timer), a done-by time, its days, and the coins a parent's sign-off pays. They show on the
 * tablet's AM and PM tabs.
 */
export function RoutinesCard({ people }: { people: PersonDto[] }) {
  const routines = (useChecklists().data ?? []).filter((c) => c.slot)
  const kids = people.filter((p) => p.role === 'child')
  const shown = kids.length > 0 ? kids : people
  const [editing, setEditing] = useState<{ person: PersonDto; slot: RoutineSlot } | null>(null)
  const routineOf = (personId: string, slot: RoutineSlot): ChecklistDto | undefined =>
    routines.find((r) => r.slot === slot && r.assignees[0] === personId)

  return (
    <Card>
      <h2 className="mb-1 font-display text-xl font-semibold">Routines</h2>
      <p className="mb-2 text-xs font-semibold text-ink-faint">
        Each kid's morning and bedtime steps, on the tablet's AM and PM tabs. When they've done every step, a parent signs off
        and the coins are paid.
      </p>
      {shown.map((p) => (
        <div key={p.id} className="flex items-center gap-2.5 border-b border-line/60 py-2 last:border-0" data-routine-person={p.id}>
          <PersonAvatar name={p.name} color={p.color} />
          <span className="min-w-0 flex-1 truncate text-base font-bold">{p.name}</span>
          {SLOTS.map((slot) => {
            const r = routineOf(p.id, slot)
            return (
              <button
                key={slot}
                type="button"
                onClick={() => setEditing({ person: p, slot })}
                className={`pressable flex min-h-11 min-w-[4.5rem] flex-col items-center justify-center rounded-xl px-2 text-sm font-extrabold ${
                  r ? 'bg-paper-deep text-ink' : 'border-2 border-dashed border-line text-ink-faint'
                }`}
                data-routine-edit={slot}
              >
                <span>{slot.toUpperCase()}</span>
                <span className="text-[11px] text-ink-faint">{r ? `${r.items.length} steps` : 'Set up'}</span>
              </button>
            )
          })}
        </div>
      ))}
      {editing && (
        <RoutineSheet
          person={editing.person}
          slot={editing.slot}
          routine={routineOf(editing.person.id, editing.slot) ?? null}
          others={shown
            .filter((p) => p.id !== editing.person.id)
            .map((p) => ({ person: p, routine: routineOf(p.id, editing.slot) }))
            .filter((x): x is { person: PersonDto; routine: ChecklistDto } => x.routine !== undefined)}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  )
}

function RoutineSheet({
  person,
  slot,
  routine,
  others,
  onClose
}: {
  person: PersonDto
  slot: RoutineSlot
  routine: ChecklistDto | null
  others: { person: PersonDto; routine: ChecklistDto }[]
  onClose: () => void
}) {
  const mutations = useChecklistMutations()
  const [steps, setSteps] = useState<Step[]>(() =>
    routine
      ? routine.items.map((i) => ({ id: i.id, title: i.title, icon: i.icon, timerMinutes: i.timerMinutes }))
      : ROUTINE_TEMPLATES[slot].map((t) => ({ title: t.title, icon: t.icon, timerMinutes: t.timerMinutes ?? null }))
  )
  const [dueTime, setDueTime] = useState(routine?.dueTime ?? (slot === 'am' ? '08:00' : '20:00'))
  const [coins, setCoins] = useState(routine?.coins ?? 5)
  const [days, setDays] = useState<number[]>(routine ? daysOf(routine.recurrence) : [0, 1, 2, 3, 4, 5, 6])
  const [picking, setPicking] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)
  const filled = steps.map((s) => ({ ...s, title: s.title.trim() })).filter((s) => s.title)
  const busy = mutations.create.isPending || mutations.update.isPending || mutations.remove.isPending
  const error = mutations.create.error ?? mutations.update.error ?? mutations.remove.error

  const update = (i: number, patch: Partial<Step>): void => setSteps(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const move = (i: number, by: -1 | 1): void => {
    const j = i + by
    if (j < 0 || j >= steps.length) return
    const next = [...steps]
    ;[next[i], next[j]] = [next[j], next[i]]
    setSteps(next)
  }
  const copyFrom = (other: ChecklistDto): void => {
    // their steps as new ones (ids are per routine), plus their time and coins
    setSteps(other.items.map((i) => ({ title: i.title, icon: i.icon, timerMinutes: i.timerMinutes })))
    if (other.dueTime) setDueTime(other.dueTime)
    setCoins(other.coins)
    setDays(daysOf(other.recurrence))
  }
  const save = (): void => {
    if (filled.length === 0) return
    const input = {
      title: ROUTINE_TITLES[slot],
      assignees: [person.id],
      recurrence: recurrenceOf(days),
      items: filled,
      slot,
      coins,
      dueTime: dueTime || null
    }
    if (routine) mutations.update.mutate({ id: routine.id, ...input }, { onSuccess: onClose })
    else mutations.create.mutate({ ...input, anchorDate: DateTime.now().toISODate()! }, { onSuccess: onClose })
  }

  return (
    <BottomSheet onClose={onClose} label={`${person.name}'s ${ROUTINE_TITLES[slot].toLowerCase()}`}>
      <div className="flex flex-col gap-4" data-routine-sheet={slot}>
        <div className="flex items-center gap-2.5">
          <PersonAvatar name={person.name} color={person.color} />
          <h2 className="flex-1 font-display text-xl font-semibold">
            {person.name} · {slot === 'am' ? 'AM' : 'PM'}
          </h2>
        </div>
        {others.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {others.map((o) => (
              <GhostButton key={o.person.id} onClick={() => copyFrom(o.routine)}>
                Copy from {o.person.name}
              </GhostButton>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2">
          <span className="text-xs font-extrabold tracking-wider text-ink-faint uppercase">Steps</span>
          {steps.map((s, i) => (
            <div key={s.id ?? `new-${i}`} className="flex flex-col gap-1.5 rounded-2xl bg-paper-deep/60 p-2" data-routine-step-row>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPicking(picking === i ? null : i)}
                  aria-label={`Picture for ${s.title || 'this step'}`}
                  className="pressable flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-card text-2xl"
                >
                  {s.icon ?? '⭐'}
                </button>
                <TextInput value={s.title} onChange={(v) => update(i, { title: v })} placeholder="Step" />
                <button
                  type="button"
                  aria-label="Remove step"
                  onClick={() => setSteps(steps.filter((_, j) => j !== i))}
                  className="pressable h-11 w-11 shrink-0 rounded-xl bg-card text-lg font-extrabold text-ink-soft"
                >
                  ×
                </button>
              </div>
              {picking === i && (
                <div className="grid grid-cols-7 gap-1" data-icon-picker>
                  {ROUTINE_ICONS.map((icon) => (
                    <button
                      key={icon}
                      type="button"
                      onClick={() => {
                        update(i, { icon })
                        setPicking(null)
                      }}
                      className={`pressable h-11 rounded-lg text-2xl ${s.icon === icon ? 'bg-ember-soft' : 'bg-card'}`}
                    >
                      {icon}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2 text-sm font-bold text-ink-soft">
                <label className="flex items-center gap-1.5">
                  Timer
                  <select
                    value={s.timerMinutes ?? ''}
                    onChange={(e) => update(i, { timerMinutes: e.target.value ? Number(e.target.value) : null })}
                    className="min-h-9 rounded-lg border-2 border-line bg-card px-2 font-bold text-ink"
                  >
                    {TIMER_CHOICES.map((m) => (
                      <option key={m ?? 'none'} value={m ?? ''}>
                        {m ? `${m} min` : 'None'}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="flex-1" />
                <button type="button" aria-label="Move up" onClick={() => move(i, -1)} disabled={i === 0} className="pressable h-9 w-9 rounded-lg bg-card font-extrabold disabled:opacity-30">
                  ↑
                </button>
                <button type="button" aria-label="Move down" onClick={() => move(i, 1)} disabled={i === steps.length - 1} className="pressable h-9 w-9 rounded-lg bg-card font-extrabold disabled:opacity-30">
                  ↓
                </button>
              </div>
            </div>
          ))}
          {steps.length < 20 && <GhostButton onClick={() => setSteps([...steps, { title: '', icon: '⭐', timerMinutes: null }])}>+ Add a step</GhostButton>}
        </div>

        <label className="flex items-center gap-3 text-base font-bold">
          <span className="flex-1">Done by</span>
          <input
            type="time"
            value={dueTime}
            onChange={(e) => setDueTime(e.target.value)}
            className="min-h-11 rounded-xl border-2 border-line bg-card px-3 font-bold text-ink"
            data-routine-due-input
          />
        </label>

        <div className="flex flex-col gap-1.5">
          <span className="text-base font-bold">Days</span>
          <div className="flex gap-1.5">
            {WEEKDAYS.map((d, i) => {
              const on = days.includes(i)
              return (
                <button
                  key={i}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setDays(on ? days.filter((x) => x !== i) : [...days, i].sort())}
                  className={`pressable h-10 flex-1 rounded-lg text-sm font-extrabold ${on ? 'bg-ember text-white' : 'bg-paper-deep text-ink-soft'}`}
                >
                  {d}
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="flex-1 text-base font-bold">
            <CoinIcon /> Coins when signed off
          </span>
          <button type="button" aria-label="Fewer coins" onClick={() => setCoins(Math.max(0, coins - 1))} className="pressable h-11 w-11 rounded-full bg-paper-deep text-xl font-extrabold">
            −
          </button>
          <span className="w-8 text-center text-lg font-extrabold tabular-nums" data-routine-coins>
            {coins}
          </span>
          <button type="button" aria-label="More coins" onClick={() => setCoins(Math.min(999, coins + 1))} className="pressable h-11 w-11 rounded-full bg-paper-deep text-xl font-extrabold">
            +
          </button>
        </div>

        {error && <p className="text-sm font-bold text-ember-deep">{error.message}</p>}
        <div className="flex gap-2 [&>*]:flex-1">
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton onClick={save} disabled={filled.length === 0 || busy}>
            {routine ? 'Save' : 'Add routine'}
          </PrimaryButton>
        </div>
        {routine &&
          (deleting ? (
            <div className="flex gap-2 [&>*]:flex-1">
              <GhostButton onClick={() => setDeleting(false)}>Keep it</GhostButton>
              <button
                type="button"
                onClick={() => mutations.remove.mutate({ id: routine.id }, { onSuccess: onClose })}
                className="pressable min-h-11 rounded-xl bg-ember text-base font-extrabold text-white"
              >
                Delete routine
              </button>
            </div>
          ) : (
            <GhostButton onClick={() => setDeleting(true)}>Delete routine</GhostButton>
          ))}
      </div>
    </BottomSheet>
  )
}
