/** One-off To do items (chores with untilDone): how long a ticked one stays on screen. */

/** A ticked To do stays on screen, ticked, this long — tap it again to undo — then it's gone. */
export const TODO_UNDO_MS = 10 * 60_000

/** Still to show: not a To do, not done yet, or ticked less than TODO_UNDO_MS ago. */
export function stillShown(c: { untilDone?: boolean; doneAt?: string | null }, nowMs: number): boolean {
  if (!c.untilDone || !c.doneAt) return true
  return nowMs - Date.parse(c.doneAt) < TODO_UNDO_MS
}
