/**
 * Saving up for a coin reward (OPE-26): how far along a kid is. Nothing is set aside, so `have` is
 * just what they could spend now; it can go down again if they spend coins on something else.
 */
export interface GoalProgress {
  /** what counts toward it: never below 0, never past the price */
  have: number
  cost: number
  /** still to earn (0 once reached) */
  left: number
  /** 0..1, for the bar */
  ratio: number
  reached: boolean
}

export function goalProgress(coins: number, cost: number): GoalProgress {
  const price = Math.max(0, cost)
  const have = Math.min(Math.max(0, coins), price)
  return {
    have,
    cost: price,
    left: price - have,
    ratio: price === 0 ? 1 : have / price,
    reached: coins >= price
  }
}

/** The once-only key for "saved up" alerts: picking the same reward again later is a new goal. */
export function goalKey(g: { personId: string; rewardId: string; setAt: string }): string {
  return `${g.personId}:${g.rewardId}:${g.setAt}`
}
