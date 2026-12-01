import type { RoutineSlot } from './types'

/**
 * The tablet's AM / PM tabs (v0.8.200), weekdays only (Monday–Friday):
 * - AM: the first wake of the morning, from wake-up time (the end of the sleep window, else 4:00)
 *   until noon, once per day; after that the tablet goes back to its default screen.
 * - PM: from `pmAt` until midnight. At `pmAt` the tablet switches to PM by itself (once), and
 *   coming back from the screensaver or sleep lands on PM for the rest of the evening.
 */
export const AM_UNTIL_MIN = 12 * 60
const NO_SLEEP_AM_FROM_MIN = 4 * 60

export const hhmmToMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

export interface RoutineSwitchInput {
  /** minutes since midnight */
  nowMinutes: number
  /** Luxon weekday: 1 = Monday … 7 = Sunday */
  weekday: number
  today: string
  routines: { autoSwitch: boolean; pmAt: string }
  sleep: { enabled: boolean; end: string }
  /** the day AM was last shown by itself */
  amShownOn: string | null
}

/** Which routine tab the tablet lands on when it wakes up (screensaver / sleep gone), or null for the default. */
export function landingTab(i: RoutineSwitchInput): RoutineSlot | null {
  if (!i.routines.autoSwitch || i.weekday > 5) return null
  if (i.nowMinutes >= hhmmToMinutes(i.routines.pmAt)) return 'pm'
  const amFrom = i.sleep.enabled ? hhmmToMinutes(i.sleep.end) : NO_SLEEP_AM_FROM_MIN
  if (i.nowMinutes >= amFrom && i.nowMinutes < AM_UNTIL_MIN && i.amShownOn !== i.today) return 'am'
  return null
}

/**
 * While the tablet is in use: the switch to make now, if any — PM once at `pmAt`, AM once on a
 * weekday morning (the app started or was in use at wake-up). `pmShownOn` stops it repeating, so
 * someone who leaves PM isn't pulled back every minute.
 */
export function switchNow(i: RoutineSwitchInput & { pmShownOn: string | null }): RoutineSlot | null {
  const tab = landingTab(i)
  if (tab === 'pm' && i.pmShownOn === i.today) return null
  return tab
}

/** Mornings with AM routines: until this time, waking the tablet keeps the tab it was on (v0.8.203). */
export const KEEP_TAB_UNTIL_MIN = 9 * 60

/**
 * Coming back from the screensaver or sleep before 9:00 on a day with AM routines: stay on the tab
 * the tablet was on (kids are part-way through their routines) instead of the default screen. The
 * first wake of the morning still lands on AM (`landingTab` decides that first).
 */
export function keepTabOnWake(nowMinutes: number, hasAmRoutinesToday: boolean): boolean {
  return hasAmRoutinesToday && nowMinutes < KEEP_TAB_UNTIL_MIN
}
