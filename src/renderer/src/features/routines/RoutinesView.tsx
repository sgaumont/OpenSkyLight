import { useEffect, useState } from 'react'
import { DateTime } from 'luxon'
import type { DayChecklistDto, DayChoreDto, PersonDto, RoutineSlot } from '@shared/types'
import { ROUTINE_TITLES } from '@shared/routineIcons'
import { hhmmToMinutes } from '@shared/routineSwitch'
import { useChecklistMutations, useChecklistsDay, useChoreMutations, usePeople, useSettings } from '../../api/hooks'
import { CheckIcon, CoinIcon, MoonIcon, SunIcon } from '../../components/icons'
import { Dialog } from '../../components/ui'
import { useParentGate } from '../../components/ParentGate'
import { ZONE } from '../../stores/uiStore'
import { formatTime } from '../../lib/format'
import { Avatar } from '../chores/ClaimChore'

/** 43 → "43 min", 356 → "5 h 56 min", 120 → "2 h" */
export function timeLeft(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

const todayKey = (): string => DateTime.now().setZone(ZONE).toISODate()!

/** The clock, re-read every 15 s (the done-by countdown and the rollover at midnight). */
function useNow(): DateTime {
  const [now, setNow] = useState(() => DateTime.now().setZone(ZONE))
  useEffect(() => {
    const t = setInterval(() => setNow(DateTime.now().setZone(ZONE)), 15_000)
    return () => clearInterval(t)
  }, [])
  return now
}

/**
 * The AM / PM tabs (v0.8.200): each kid's morning or bedtime routine side by side, one big picture
 * tile per step. A tap ticks a step (a step with a timer opens its countdown first); a parent signs
 * off a finished routine, which pays its coins. Routines are set up on the phone.
 */
export function RoutinesView({ slot }: { slot: RoutineSlot }) {
  const now = useNow()
  const date = now.toISODate()!
  const { data: checklists = [] } = useChecklistsDay(date)
  const { data: people = [] } = usePeople()
  const { data: settings } = useSettings()
  const routines = checklists
    .filter((c) => c.slot === slot && c.people.length > 0)
    .map((c) => ({ c, person: people.find((p) => p.id === c.people[0].personId) }))
    .filter((r): r is { c: DayChecklistDto; person: PersonDto } => r.person !== undefined)
    .sort((a, b) => a.person.sortOrder - b.person.sortOrder)
  const Icon = slot === 'am' ? SunIcon : MoonIcon
  const dueTimes = routines.map((r) => r.c.dueTime).filter((t): t is string => Boolean(t)).sort()
  const due = dueTimes[0] ?? null
  const minsLeft = due ? hhmmToMinutes(due) - (now.hour * 60 + now.minute) : null
  const timeFormat = settings?.timeFormat ?? '12h'
  const dueLabel = due ? formatTime(now.set({ hour: Math.floor(hhmmToMinutes(due) / 60), minute: hhmmToMinutes(due) % 60 }).toISO()!, timeFormat) : null

  return (
    <div className="flex h-full flex-col gap-5 px-7 pt-5 pb-7" data-routines={slot}>
      <div className="flex items-center gap-4">
        <Icon size={44} className="shrink-0 text-ember" />
        <h1 className="font-display text-[44px] leading-none font-semibold">{ROUTINE_TITLES[slot]}</h1>
        <span className="flex-1" />
        {dueLabel && (
          <span className="text-2xl font-extrabold" data-routine-due>
            Done by {dueLabel}
            {minsLeft !== null && date === todayKey() && (
              <span className="text-ember-deep">
                {' · '}
                {minsLeft > 0 ? `${timeLeft(minsLeft)} left` : 'time’s up'}
              </span>
            )}
          </span>
        )}
      </div>

      {routines.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <p className="max-w-xl text-center text-2xl font-bold text-ink-soft" data-routines-empty>
            No {slot === 'am' ? 'morning' : 'bedtime'} routines yet. Set them up in Family Skyview: Chores → ⚙ Manage → Routines.
          </p>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 gap-6" style={{ gridTemplateColumns: `repeat(${routines.length}, minmax(0, 1fr))` }}>
          {routines.map(({ c, person }) => (
            <RoutineColumn key={c.checklistId} routine={c} person={person} date={date} wide={routines.length <= 2} />
          ))}
        </div>
      )}
    </div>
  )
}

function RoutineColumn({ routine, person, date, wide }: { routine: DayChecklistDto; person: PersonDto; date: string; wide: boolean }) {
  const mutations = useChoreMutations()
  const { approve, sendBack } = useChecklistMutations()
  const gate = useParentGate()
  const [timing, setTiming] = useState<DayChoreDto | null>(null)
  const [confirmBack, setConfirmBack] = useState(false)
  const state = routine.people[0]
  const doneIds = new Set(routine.items.filter((i) => i.doneBy.includes(person.id)).map((i) => i.choreId))
  const next = routine.items.find((i) => !doneIds.has(i.choreId))
  const req = { checklistId: routine.checklistId, personId: person.id, date }
  const tick = (item: DayChoreDto): void => mutations.complete.mutate({ choreId: item.choreId, date, personId: person.id })
  const tap = (item: DayChoreDto): void => {
    if (doneIds.has(item.choreId)) mutations.uncomplete.mutate({ choreId: item.choreId, date, personId: person.id })
    else if (item.timerMinutes) setTiming(item)
    else tick(item)
  }
  const signOff = (what: 'approve' | 'sendBack'): void =>
    gate.guard(() => {
      setConfirmBack(false)
      ;(what === 'approve' ? approve : sendBack).mutate(req, { onSettled: gate.relock })
    })

  return (
    <section className="flex min-h-0 flex-col gap-4 rounded-3xl bg-card p-5 shadow-card" data-routine-column={person.id}>
      <div className="flex items-center gap-3.5">
        <Avatar person={person} size="h-14 w-14 text-2xl" />
        <span className="min-w-0 flex-1 truncate text-3xl font-extrabold">{person.name}</span>
        <span className="text-2xl font-extrabold text-ink-soft tabular-nums">
          {state.done} of {state.total}
        </span>
      </div>
      {/* the track uses the line colour so an empty bar still shows in dark mode */}
      <span className="h-3 shrink-0 overflow-hidden rounded-full bg-line">
        <span className="block h-full rounded-full transition-[width]" style={{ width: `${(state.done / Math.max(1, state.total)) * 100}%`, backgroundColor: person.color }} />
      </span>

      <div className={`grid min-h-0 flex-1 auto-rows-fr gap-3.5 ${wide ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {routine.items.map((item) => {
          const done = doneIds.has(item.choreId)
          const isNext = item.choreId === next?.choreId
          return (
            <button
              key={item.choreId}
              type="button"
              onClick={() => tap(item)}
              aria-pressed={done}
              aria-label={`${done ? 'Un-tick' : 'Tick'} ${item.title} for ${person.name}`}
              className={`pressable relative flex min-h-0 flex-col items-center justify-center gap-2 rounded-2xl px-2 text-center ${
                done ? 'text-white' : isNext ? 'border-[3px] bg-paper' : 'border-2 border-line bg-card'
              }`}
              style={done ? { backgroundColor: person.color } : isNext ? { borderColor: person.color } : undefined}
              data-routine-step={done ? 'done' : isNext ? 'next' : 'todo'}
            >
              <span className={`text-5xl leading-none ${done ? 'opacity-90' : ''}`} aria-hidden>
                {item.icon ?? '⭐'}
              </span>
              <span className="text-[22px] leading-tight font-extrabold">{item.title}</span>
              {!done && item.timerMinutes && <span className="text-[15px] font-extrabold text-ink-soft">{item.timerMinutes} min timer</span>}
              {!done && isNext && !item.timerMinutes && (
                <span className="text-[15px] font-extrabold tracking-wider uppercase" style={{ color: person.color }}>
                  Next
                </span>
              )}
              {done && <CheckIcon size={28} className="absolute top-2.5 right-2.5" />}
            </button>
          )
        })}
      </div>

      {/* the reward, then the parent's sign-off once every step is done */}
      {state.unlock === 'locked' && (
        <div className="flex items-center gap-2 text-xl font-extrabold text-ink-soft" data-routine-reward>
          {routine.coins ? (
            <>
              <CoinIcon /> {routine.coins} coins when a parent signs off
            </>
          ) : (
            'A parent signs off when it’s all done'
          )}
        </div>
      )}
      {state.unlock === 'pending' && (
        <div className="flex flex-col gap-2.5" data-routine-waiting>
          <span className="text-xl font-extrabold">All done! Waiting for a parent</span>
          {confirmBack ? (
            <div className="flex gap-2.5 [&>*]:flex-1">
              <button type="button" onClick={() => setConfirmBack(false)} className="pressable min-h-14 rounded-2xl bg-paper-deep text-lg font-extrabold text-ink-soft">
                Cancel
              </button>
              <button type="button" onClick={() => signOff('sendBack')} className="pressable min-h-14 rounded-2xl bg-ink text-lg font-extrabold text-paper">
                Un-tick &amp; send back
              </button>
            </div>
          ) : (
            <div className="flex gap-2.5">
              <button type="button" onClick={() => setConfirmBack(true)} className="pressable min-h-14 flex-1 rounded-2xl bg-paper-deep text-lg font-extrabold text-ink-soft">
                Send back
              </button>
              <button
                type="button"
                onClick={() => signOff('approve')}
                className="pressable flex min-h-14 flex-[2] items-center justify-center gap-2 rounded-2xl bg-ember text-lg font-extrabold text-white"
              >
                Approve{routine.coins ? <> · <CoinIcon /> {routine.coins}</> : null}
              </button>
            </div>
          )}
        </div>
      )}
      {state.unlock === 'approved' && (
        <div className="flex items-center gap-2 text-xl font-extrabold" style={{ color: person.color }} data-routine-approved>
          <CheckIcon size={24} /> Signed off{routine.coins ? <> · +{routine.coins} <CoinIcon /></> : null}
        </div>
      )}

      {timing && (
        <StepTimer
          item={timing}
          person={person}
          onClose={() => setTiming(null)}
          onDone={() => {
            tick(timing)
            setTiming(null)
          }}
        />
      )}
      {gate.dialog}
    </section>
  )
}

/** A step with a timer: the countdown in a ring, then Done. Nothing rings when it runs out. */
function StepTimer({ item, person, onClose, onDone }: { item: DayChoreDto; person: PersonDto; onClose: () => void; onDone: () => void }) {
  const total = (item.timerMinutes ?? 1) * 60
  const [startedAt] = useState(() => Date.now())
  const [, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 250)
    return () => clearInterval(t)
  }, [])
  const left = Math.max(0, total - Math.floor((Date.now() - startedAt) / 1000))
  const r = 44
  const length = 2 * Math.PI * r
  return (
    <Dialog open onClose={onClose} title={`${person.name}: ${item.title}`}>
      <div className="flex flex-col items-center gap-6 px-2 pb-2" data-step-timer>
        <div className="relative h-[280px] w-[280px]">
          <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden>
            <circle cx="50" cy="50" r={r} fill="none" strokeWidth="8" className="stroke-paper-deep" />
            <circle
              cx="50"
              cy="50"
              r={r}
              fill="none"
              strokeWidth="8"
              strokeLinecap="round"
              stroke={person.color}
              strokeDasharray={length}
              strokeDashoffset={length * (1 - left / total)}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
            <span className="text-7xl leading-none" aria-hidden>
              {item.icon ?? '⭐'}
            </span>
            <span className="text-5xl font-extrabold tabular-nums" data-step-timer-left>
              {left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Time’s up!'}
            </span>
          </div>
        </div>
        <div className="flex w-full gap-3">
          <button type="button" onClick={onClose} className="pressable min-h-16 flex-1 rounded-2xl bg-paper-deep text-xl font-extrabold text-ink-soft">
            Not yet
          </button>
          <button type="button" onClick={onDone} className="pressable min-h-16 flex-[2] rounded-2xl bg-ember text-2xl font-extrabold text-white">
            Done!
          </button>
        </div>
      </div>
    </Dialog>
  )
}
