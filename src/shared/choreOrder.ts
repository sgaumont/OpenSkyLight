type Sortable = { title: string }

/**
 * How the day's chores are listed on the tablet (home tile, Chores screen) and the phone: A–Z by name
 * (v0.8.188; was "Everyone" chores first, then A–Z). Ignores case; "Chore 2" before "Chore 10".
 * Checklist steps aren't sorted here — they keep the order their parent set.
 */
export function sortDayChores<T extends Sortable>(chores: T[]): T[] {
  return [...chores].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }))
}
