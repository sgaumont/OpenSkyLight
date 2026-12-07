import type { Currency } from './types'

/** "1 star", "5 stars", "1 gem", "3 gems" (gems are stored as 'coins'). */
export function amountLabel(n: number, currency: Currency): string {
  const one = currency === 'coins' ? 'gem' : 'star'
  return `${n} ${Math.abs(n) === 1 ? one : `${one}s`}`
}
