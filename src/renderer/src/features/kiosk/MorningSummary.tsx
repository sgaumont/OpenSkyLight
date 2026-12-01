import { useMemo } from 'react'
import { DateTime } from 'luxon'
import { MEAL_SLOTS, type OccurrenceDto } from '@shared/types'
import { agendaRange } from '@shared/dates'
import { withoutEnded } from '@shared/occurrences'
import { countdownLabel } from '@shared/countdown'
import { choresDue } from '@shared/morningSummary'
import { CLOTHING_EMOJI, CLOTHING_LABEL, pickClothing, type Clothing } from '@shared/clothing'
import { binsLabel } from '@shared/bins'
import { hhmmToMinutes } from '@shared/routineSwitch'
import {
  useBinStatus,
  useChecklistsDay,
  useChoresDay,
  useCountdowns,
  useLeaveTimes,
  useMeals,
  usePeople,
  useSettings,
  useWeather
} from '../../api/hooks'
import { BinBadge } from '../bins/Bins'
import { useCalendarData } from '../calendar/useCalendarData'
import { SLOT_META } from '../meals/Meals'
import { weatherIcon } from '../weather/WeatherHeader'
import { ZONE } from '../../stores/uiStore'

/** Most events listed before "+N more". */
const MAX_EVENTS = 6
/** Most "For anyone" chores listed before "+N more". */
const MAX_ANYONE = 20

/** "Christmas is today!", "Christmas is tomorrow", "24 days until Christmas" */
function countdownLine(title: string, label: string): string {
  if (label === 'Today!') return `${title} is today!`
  if (label === 'Tomorrow') return `${title} is tomorrow`
  return `${label} until ${title}`
}

const SECTION = 'flex min-w-0 flex-col rounded-2xl bg-card px-5 py-4'
const LABEL = 'text-[15px] font-extrabold tracking-wider text-ink-soft uppercase'

/**
 * The screensaver's morning summary (v0.8.197, mockup A): one card in the middle of the slideshow
 * with today's events, the weather and meals, and the chores still due. It replaces the
 * Countdowns, Meals and Next up cards while it shows (shared/morningSummary.ts says when).
 */
export function MorningSummary({ now }: { now: DateTime }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[200px] bottom-6 flex items-center justify-center select-none">
      <div
        className="flex w-[1100px] max-w-[calc(100%-48px)] flex-col gap-5 rounded-[28px] bg-paper px-9 pt-8 pb-6 text-ink shadow-float"
        style={{ animation: 'fade-in 1.2s ease both' }}
        data-morning-summary
      >
        <div className="flex items-baseline gap-4">
          <h1 className="flex-1 font-display text-5xl leading-none font-semibold">Good morning!</h1>
          <span className="text-xl font-extrabold text-ink-soft">Here’s today</span>
        </div>
        <div className="grid grid-cols-3 gap-5">
          <EventsSection now={now} date={now.toISODate()!} title="On the calendar" empty="Nothing on the calendar today" />
          <WeatherMealsSection date={now.toISODate()!} when="today" />
          <ChoresSection today={now.toISODate()!} />
        </div>
        <div className="text-center text-lg font-extrabold text-ink-soft">Tap anywhere to start the day</div>
      </div>
    </div>
  )
}

/**
 * The evening summary (v0.8.213): the morning card's twin for the 2 hours before the sleep screen:
 * tomorrow's events (and the morning routine's deadline), tomorrow's weather, what to wear and meals,
 * then tonight: the bedtime routines, the bins, the nearest countdown.
 */
export function EveningSummary({ now }: { now: DateTime }) {
  const tomorrow = now.plus({ days: 1 }).toISODate()!
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[200px] bottom-6 flex items-center justify-center select-none">
      <div
        className="flex w-[1100px] max-w-[calc(100%-48px)] flex-col gap-5 rounded-[28px] bg-paper px-9 pt-8 pb-6 text-ink shadow-float"
        style={{ animation: 'fade-in 1.2s ease both' }}
        data-evening-summary
      >
        <div className="flex items-baseline gap-4">
          <h1 className="flex-1 font-display text-5xl leading-none font-semibold">Good night!</h1>
          <span className="text-xl font-extrabold text-ink-soft">Here’s tomorrow</span>
        </div>
        <div className="grid grid-cols-3 gap-5">
          <EventsSection now={now} date={tomorrow} title="Tomorrow" empty="Nothing on the calendar tomorrow" showDeadline />
          <WeatherMealsSection date={tomorrow} when="tomorrow" />
          <TonightSection today={now.toISODate()!} />
        </div>
        <div className="text-center text-lg font-extrabold text-ink-soft">Tap anywhere to close</div>
      </div>
    </div>
  )
}

function EventsSection({
  now,
  date,
  title,
  empty,
  showDeadline = false
}: {
  now: DateTime
  date: string
  title: string
  empty: string
  /** the evening card: "Out the door by 8:05 am" from tomorrow's morning routines */
  showDeadline?: boolean
}) {
  const range = useMemo(() => agendaRange(date, ZONE, 1), [date])
  const { byDay } = useCalendarData(range)
  const { data: leaveTimes = [] } = useLeaveTimes()
  const { data: checklists = [] } = useChecklistsDay(date)
  // today's: only what hasn't finished; tomorrow's: all of it
  const events = withoutEnded(byDay.get(date) ?? [], now.toMillis())
  const deadline = showDeadline
    ? checklists
        .filter((c) => c.slot === 'am' && c.dueTime)
        .map((c) => c.dueTime!)
        .sort()[0]
    : undefined
  const deadlineLabel = deadline
    ? DateTime.fromObject({ hour: Math.floor(hhmmToMinutes(deadline) / 60), minute: hhmmToMinutes(deadline) % 60 })
        .toFormat('h:mm a')
        .toLowerCase()
    : null
  const time = (iso: string): string => DateTime.fromISO(iso).setZone(ZONE).toFormat('h:mm a').toLowerCase()
  const extra = (o: OccurrenceDto): string | null => {
    const leave = leaveTimes.find((t) => t.key === o.key)
    if (leave) return `Leave ${time(leave.leaveAt)}`
    if (o.arriveBy) return `Arrive by ${time(o.arriveBy)}`
    return null
  }
  return (
    <section className={SECTION} data-morning-events>
      <h2 className={`mb-1 ${LABEL}`}>{title}</h2>
      {deadlineLabel && (
        <p className="mb-1 text-lg font-extrabold text-ember-deep" data-evening-deadline>
          Out the door by {deadlineLabel}
        </p>
      )}
      {events.length === 0 && <p className="py-2 text-xl font-bold text-ink-soft">{empty}</p>}
      {events.slice(0, MAX_EVENTS).map((o) => (
        <div key={o.key} className="flex gap-3 border-b border-line/60 py-2 last:border-0" data-morning-event>
          <span className="w-[84px] shrink-0 text-lg font-extrabold text-ink-soft tabular-nums">
            {o.allDay ? 'All day' : time(o.start)}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-xl leading-snug font-bold [overflow-wrap:anywhere]">{o.title}</span>
            {extra(o) && <span className="text-base font-extrabold text-ember-deep">{extra(o)}</span>}
          </span>
        </div>
      ))}
      {events.length > MAX_EVENTS && (
        <p className="pt-1 text-base font-extrabold text-ink-soft">+{events.length - MAX_EVENTS} more</p>
      )}
    </section>
  )
}

function WeatherMealsSection({ date, when }: { date: string; when: 'today' | 'tomorrow' }) {
  const today = date
  const { data: weather } = useWeather()
  const { data: settings } = useSettings()
  const { data: meals = [] } = useMeals(today, today)
  const day = weather?.daily.find((d) => d.date === today) ?? (when === 'today' ? weather?.daily[0] : undefined)
  // what to wear for that day's high (tomorrow's, on the evening card: clothes laid out tonight)
  const clothing: Clothing | null =
    settings?.clothing.enabled && day ? pickClothing(day.high, settings.temperatureUnit, settings.clothing) : null
  const Icon = day ? weatherIcon(day.code, true) : null
  const planned = MEAL_SLOTS.map((slot) => ({ slot, text: meals.find((m) => m.date === today && m.slot === slot)?.text })).filter(
    (m): m is { slot: (typeof MEAL_SLOTS)[number]; text: string } => Boolean(m.text)
  )
  return (
    <section className={`${SECTION} gap-3`} data-morning-weather>
      {weather && day && Icon && (
        <>
          <h2 className={LABEL}>{when === 'today' ? 'Weather' : 'Weather tomorrow'}</h2>
          <div className="flex items-center gap-3.5">
            <Icon className="h-[52px] w-[52px] shrink-0" />
            <div className="flex flex-col">
              <span className="text-[26px] leading-tight font-extrabold tabular-nums">
                {day.high}° / {day.low}°
              </span>
              {day.precipProb !== null && day.precipProb >= 20 && (
                <span className="text-base font-bold text-ink-soft">{day.precipProb}% chance of rain or snow</span>
              )}
            </div>
          </div>
          {clothing && (
            <div className="flex items-center gap-2.5 text-lg font-extrabold" data-morning-clothing>
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-paper-deep text-[22px] leading-none" aria-hidden>
                {CLOTHING_EMOJI[clothing]}
              </span>
              {CLOTHING_LABEL[clothing]} {when}
            </div>
          )}
        </>
      )}
      <h2 className={`${weather ? 'mt-1' : ''} ${LABEL}`}>{when === 'today' ? 'Meals' : 'Meals tomorrow'}</h2>
      {planned.length === 0 && <p className="text-lg font-bold text-ink-soft">Nothing planned yet</p>}
      {planned.map((m) => (
        <span key={m.slot} className="flex items-center gap-2.5 text-lg font-bold" data-morning-meal={m.slot}>
          <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: SLOT_META[m.slot].color }} />
          <span className="w-[86px] shrink-0 font-extrabold text-ink-soft">{SLOT_META[m.slot].label}</span>
          <span className="min-w-0 truncate">{m.text}</span>
        </span>
      ))}
    </section>
  )
}

function ChoresSection({ today }: { today: string }) {
  const { data: chores = [] } = useChoresDay(today)
  // the bedtime routine isn't due in the morning (v0.8.200)
  const checklists = useChecklistsDay(today).data?.filter((c) => c.slot !== 'pm') ?? []
  const { data: people = [] } = usePeople()
  const { data: countdowns = [] } = useCountdowns()
  const due = choresDue(chores, checklists, people)
  const next = countdowns.map((c) => ({ c, label: countdownLabel(c.date, today) })).find((x) => x.label !== null)
  const nothing = due.people.length === 0 && due.anyone.length === 0
  return (
    <section className={`${SECTION} gap-3`} data-morning-chores>
      <h2 className={LABEL}>Chores due</h2>
      {nothing && <p className="text-lg font-bold text-ink-soft">Nothing due today</p>}
      {due.people.map(({ person, chores: n, sets }) => (
        <div key={person.id} className="flex items-center gap-3" data-morning-person={person.id}>
          <span
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg font-extrabold text-white"
            style={{ backgroundColor: person.color }}
          >
            {person.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-xl font-extrabold">{person.name}</span>
            <span className="text-base font-bold text-ink-soft">
              {[n > 0 ? `${n} chore${n === 1 ? '' : 's'}` : null, ...sets].filter(Boolean).join(' · ')}
            </span>
          </span>
        </div>
      ))}
      {due.anyone.length > 0 && (
        <div className="flex flex-col" data-morning-anyone>
          <span className="text-xl font-extrabold">For anyone</span>
          <span className="text-base font-bold text-ink-soft">
            {/* all of them, wrapping down the column (v0.8.199; was 4 then "+N more"); 20 keeps the card on screen */}
            {due.anyone.slice(0, MAX_ANYONE).join(', ')}
            {due.anyone.length > MAX_ANYONE ? `, +${due.anyone.length - MAX_ANYONE} more` : ''}
          </span>
        </div>
      )}
      {next && (
        <div className="mt-auto border-t border-line/60 pt-2.5 text-lg font-extrabold text-ink-soft" data-morning-countdown>
          {next.c.emoji ?? '⏳'} {countdownLine(next.c.title, next.label!)}
        </div>
      )}
    </section>
  )
}

/** The evening card's third column: the bedtime routines, the bins if they go out tonight, the nearest countdown. */
function TonightSection({ today }: { today: string }) {
  const { data: checklists = [] } = useChecklistsDay(today)
  const { data: people = [] } = usePeople()
  const { data: countdowns = [] } = useCountdowns()
  const { data: bins } = useBinStatus()
  const routines = checklists.filter((c) => c.slot === 'pm' && c.people.length > 0)
  const next = countdowns.map((c) => ({ c, label: countdownLabel(c.date, today) })).find((x) => x.label !== null)
  const reminder = bins?.reminder ?? null
  return (
    <section className={`${SECTION} gap-3`} data-evening-tonight>
      <h2 className={LABEL}>Tonight</h2>
      {routines.length === 0 && !reminder && <p className="text-lg font-bold text-ink-soft">Nothing left for tonight</p>}
      {routines.map((r) => {
        const person = people.find((p) => p.id === r.people[0].personId)
        if (!person) return null
        const st = r.people[0]
        const status =
          st.unlock === 'approved' ? 'Bedtime routine done' : st.unlock === 'pending' ? 'Waiting for a parent' : `Bedtime routine ${st.done} of ${st.total}`
        return (
          <div key={r.checklistId} className="flex items-center gap-3" data-evening-person={person.id}>
            <span
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg font-extrabold text-white"
              style={{ backgroundColor: person.color }}
            >
              {person.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-xl font-extrabold">{person.name}</span>
              <span className="text-base font-bold text-ink-soft">{status}</span>
            </span>
          </div>
        )
      })}
      {reminder && (
        <div className="flex items-center gap-3" data-evening-bins>
          <span className="flex gap-1.5">
            {reminder.kinds.map((k) => (
              <BinBadge key={k} kind={k} size={40} />
            ))}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-xl font-extrabold">Bins out tonight</span>
            <span className="text-base font-bold text-ink-soft">{binsLabel(reminder.kinds)}</span>
          </span>
        </div>
      )}
      {next && (
        <div className="mt-auto border-t border-line/60 pt-2.5 text-lg font-extrabold text-ink-soft" data-morning-countdown>
          {next.c.emoji ?? '⏳'} {countdownLine(next.c.title, next.label!)}
        </div>
      )}
    </section>
  )
}
