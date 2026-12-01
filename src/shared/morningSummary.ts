import type { DayChecklistDto, DayChoreDto, PersonDto } from './types'

/**
 * The screensaver's morning summary (v0.8.197): from wake-up time (the end of the sleep window;
 * 6:00 when sleep is off) until 9:00, until someone taps it away for the day.
 */
export const MORNING_SUMMARY_END_MIN = 9 * 60
const NO_SLEEP_START_MIN = 6 * 60

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

export function showMorningSummary(
  nowMinutes: number,
  sleep: { enabled: boolean; end: string },
  dismissedOn: string | null,
  today: string
): boolean {
  if (dismissedOn === today) return false
  const start = sleep.enabled ? toMinutes(sleep.end) : NO_SLEEP_START_MIN
  return nowMinutes >= start && nowMinutes < MORNING_SUMMARY_END_MIN
}

export interface PersonDue {
  person: PersonDto
  /** their own chores ('each') not done yet */
  chores: number
  /** checklists / the Video Games set they're in and haven't finished: "Screen time 0/2" */
  sets: string[]
}

/**
 * What's left to do today, per person: their own chores and unfinished sets (only people with
 * something due; children first, then by the family's order), plus the chores anyone can claim
 * (To do items included).
 */
export function choresDue(
  dayChores: DayChoreDto[],
  checklists: DayChecklistDto[],
  people: PersonDto[]
): { people: PersonDue[]; anyone: string[] } {
  const ordered = [...people].sort(
    (a, b) => Number(b.role === 'child') - Number(a.role === 'child') || a.sortOrder - b.sortOrder
  )
  const due: PersonDue[] = []
  for (const person of ordered) {
    const chores = dayChores.filter(
      (c) => c.mode !== 'anyone' && c.assignees.includes(person.id) && !c.doneBy.includes(person.id)
    ).length
    const sets = checklists.flatMap((cl) => {
      const s = cl.people.find((p) => p.personId === person.id)
      if (!s || s.unlock !== 'locked' || s.done >= s.total) return []
      return [`${cl.title} ${s.done}/${s.total}`]
    })
    if (chores > 0 || sets.length > 0) due.push({ person, chores, sets })
  }
  const anyone = dayChores.filter((c) => c.mode === 'anyone' && !c.completed).map((c) => c.title)
  return { people: due, anyone }
}
