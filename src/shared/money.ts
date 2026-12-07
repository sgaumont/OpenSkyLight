/**
 * Dollars (OPE-29): real money the parents owe each kid, kept in whole cents so $0.25 chores add
 * up exactly. Always shown with a $ and two decimals, so it can't be mistaken for stars or gems.
 */

/** 1250 → "$12.50"; -300 → "−$3.00" (a true minus sign). */
export function formatDollars(cents: number): string {
  const sign = cents < 0 ? '−' : ''
  const abs = Math.abs(Math.round(cents))
  const dollars = Math.floor(abs / 100)
  const rest = String(abs % 100).padStart(2, '0')
  return `${sign}$${dollars.toLocaleString('en-US')}.${rest}`
}

/** "5", "5.5", "$5.50", " 12.05 " → cents; null when it isn't an amount (or has more than 2 decimals). */
export function parseDollars(text: string): number | null {
  const t = text.trim().replace(/^\$/, '').replace(/,/g, '')
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return null
  const [whole, frac = ''] = t.split('.')
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'))
}

export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const

/** 1 = Monday … 7 = Sunday (Luxon's numbering). */
export function weekdayName(weekday: number): string {
  return WEEKDAY_NAMES[(((weekday - 1) % 7) + 7) % 7]
}

/** The biggest single amount the app takes (a typo guard): $1,000. */
export const MAX_DOLLAR_CENTS = 100_000
