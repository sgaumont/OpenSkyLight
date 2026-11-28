import { useEffect, useState } from 'react'
import type { DayChoreDto } from '@shared/types'
import { sortDayChores } from '@shared/choreOrder'
import { stillShown } from '@shared/todo'

/** The time now, re-read every `ms` — so a ticked To do leaves the screen once its undo window is up. */
export function useNowTick(ms = 20_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/**
 * The day's list split in two: regular chores, and the one-off To do items still to show (not
 * done, or ticked less than 10 minutes ago — tap again to undo), A–Z like the chores.
 */
export function splitTodos(day: DayChoreDto[], nowMs: number): { chores: DayChoreDto[]; todos: DayChoreDto[] } {
  return {
    chores: day.filter((c) => !c.untilDone),
    todos: sortDayChores(day.filter((c) => c.untilDone && stillShown(c, nowMs)))
  }
}
