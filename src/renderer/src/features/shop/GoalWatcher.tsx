import { useEffect, useRef } from 'react'
import { goalKey } from '@shared/savingGoal'
import { useBalances, useGoals, usePeople, useRewards } from '../../api/hooks'
import { goalReachedChime } from '../../lib/alarm'
import { useKioskState } from '../../stores/kioskStore'
import { useToasts } from '../../stores/toastStore'

/**
 * Cheers once when a kid has saved up enough coins for their Shop goal (OPE-26): a toast and a
 * short chime (quiet while the sleep screen is up). Goals already reached when the app starts
 * are taken as known, so a restart doesn't cheer again. Buying still goes through the Shop.
 */
export function GoalWatcher() {
  const goals = useGoals()
  const balances = useBalances()
  const rewards = useRewards()
  const people = usePeople()
  const sleeping = useKioskState((s) => s.sleeping)
  const pushToast = useToasts((s) => s.push)
  const seen = useRef<Set<string> | null>(null)

  useEffect(() => {
    if (!goals.isSuccess || !balances.isSuccess || !rewards.isSuccess || !people.isSuccess) return
    const reached = goals.data.flatMap((g) => {
      const reward = rewards.data.find((r) => r.id === g.rewardId)
      const coins = balances.data.find((b) => b.personId === g.personId)?.coins ?? 0
      return reward && coins >= reward.costStars ? [{ key: goalKey(g), personId: g.personId, title: reward.title }] : []
    })
    if (seen.current === null) {
      seen.current = new Set(reached.map((r) => r.key))
      return
    }
    const fresh = reached.filter((r) => !seen.current!.has(r.key))
    if (fresh.length === 0) return
    for (const r of fresh) {
      seen.current.add(r.key)
      const name = people.data.find((p) => p.id === r.personId)?.name ?? 'Someone'
      pushToast(`🎉 ${name} saved up for ${r.title}! Ask a parent in the Shop.`)
    }
    if (!sleeping) goalReachedChime()
  }, [goals.isSuccess, goals.data, balances.isSuccess, balances.data, rewards.isSuccess, rewards.data, people.isSuccess, people.data, sleeping, pushToast])

  return null
}
