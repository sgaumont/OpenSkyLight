import { DateTime } from 'luxon'
import type { OccurrenceDto, PersonDto } from '@shared/types'
import { withoutEnded } from '@shared/occurrences'
import { useMeals, useOccurrences, usePeople, useToday } from '../api/hooks'
import { Card, PersonAvatar } from '../components/ui'
import { PendingUnlocksCard } from './ChoresPage'
import { CountdownsCard } from './CountdownsCard'
import { BinReminderCard } from './BinsCard'

/**
 * The Today tab (OPE-25, v0.8.195): the app's front page. What waits for a parent (sign-offs and
 * Shop requests, moved here from Chores), the rest of today's and tomorrow's events, tonight's
 * dinner, then the countdowns (moved here from Chat).
 */
export function TodayPage({ onOpenMeals }: { onOpenMeals: () => void }) {
  const today = useToday()
  const { data: people = [] } = usePeople()
  return (
    <div className="flex flex-col gap-4" data-today-page>
      <PendingUnlocksCard people={people} today={today} />
      {/* bin day: while the tablet's reminder is up (v0.8.204) */}
      <BinReminderCard people={people} />
      <ComingUpCard people={people} today={today} />
      <DinnerCard today={today} onOpenMeals={onOpenMeals} />
      <CountdownsCard />
    </div>
  )
}

/** Today's events that haven't ended yet, then tomorrow's. Read-only: events are edited on the tablet. */
function ComingUpCard({ people, today }: { people: PersonDto[]; today: string }) {
  const start = DateTime.fromISO(today).startOf('day')
  const tomorrow = start.plus({ days: 1 })
  const { data: occurrences = [], isPending } = useOccurrences(start.toISO()!, tomorrow.endOf('day').toISO()!)
  const nowMs = Date.now()
  const sorted = [...occurrences].sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start))
  // as the tablet's calendar does: an event shows on every day it overlaps (all-day and multi-day ones too)
  const on = (o: OccurrenceDto, day: DateTime): boolean =>
    Date.parse(o.start) < day.plus({ days: 1 }).toMillis() && (Date.parse(o.end) > day.toMillis() || o.start === o.end)
  const days = [
    { label: 'Today', iso: today, items: withoutEnded(sorted, nowMs).filter((o) => on(o, start)) },
    { label: 'Tomorrow', iso: tomorrow.toISODate()!, items: sorted.filter((o) => on(o, tomorrow)) }
  ]
  const empty = days.every((d) => d.items.length === 0)
  return (
    <Card>
      <h2 className="mb-1 font-display text-xl font-semibold">Coming up</h2>
      {isPending ? (
        <p className="py-2 text-base font-semibold text-ink-faint">Loading…</p>
      ) : empty ? (
        <p className="py-2 text-base font-semibold text-ink-faint" data-coming-up-empty>
          Nothing on the calendar today or tomorrow.
        </p>
      ) : (
        days
          .filter((d) => d.items.length > 0)
          .map((d) => (
            <div key={d.iso} data-coming-up-day={d.label.toLowerCase()}>
              <div className="mt-2 text-xs font-extrabold tracking-wide text-ink-faint uppercase">{d.label}</div>
              {d.items.map((o) => (
                <EventRow key={o.key} o={o} people={people} />
              ))}
            </div>
          ))
      )}
    </Card>
  )
}

const timeOf = (iso: string): string => DateTime.fromISO(iso).toFormat('h:mm a').toLowerCase()

function EventRow({ o, people }: { o: OccurrenceDto; people: PersonDto[] }) {
  const who = o.personIds.map((id) => people.find((p) => p.id === id)).filter((p): p is PersonDto => p !== undefined)
  return (
    <div className="flex items-center gap-3 border-b border-line/60 py-2 last:border-0" data-coming-up-event>
      <span className="w-16 shrink-0 text-sm font-extrabold text-ink-faint">{o.allDay ? 'All day' : timeOf(o.start)}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-semibold">{o.title}</span>
        {o.arriveBy && <span className="block truncate text-xs font-extrabold text-ember-deep">Arrive by {timeOf(o.arriveBy)}</span>}
      </span>
      <span className="flex shrink-0 -space-x-1.5">
        {who.map((p) => (
          <PersonAvatar key={p.id} name={p.name} color={p.color} size="sm" />
        ))}
      </span>
    </div>
  )
}

/** Tonight's dinner; tapping opens the Meals tab to plan or change it. */
function DinnerCard({ today, onOpenMeals }: { today: string; onOpenMeals: () => void }) {
  const { data: meals = [] } = useMeals(today, today)
  const dinner = meals.find((m) => m.date === today && m.slot === 'dinner')?.text ?? null
  return (
    <button type="button" onClick={onOpenMeals} className="pressable text-left" data-dinner-card>
      <Card className="flex items-center gap-3">
        <span className="text-2xl" aria-hidden="true">
          🍽️
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-extrabold tracking-wide text-ink-faint uppercase">Dinner tonight</span>
          <span className={`block truncate text-base font-semibold ${dinner ? '' : 'text-ink-faint'}`}>
            {dinner ?? 'Nothing planned yet: tap to plan'}
          </span>
        </span>
        <span className="text-xl text-ink-faint">›</span>
      </Card>
    </button>
  )
}
