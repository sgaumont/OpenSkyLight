import { useState } from 'react'
import type { Currency, PersonDto, RedemptionDto, RewardDto, SavingGoalDto } from '@shared/types'
import { amountLabel } from '@shared/currency'
import { goalProgress, type GoalProgress } from '@shared/savingGoal'
import { useAllowances, useBalances, useGoalMutations, useGoals, usePeople, useRedemptions, useRewardMutations, useRewards } from '../../api/hooks'
import { formatDollars, weekdayName } from '@shared/money'
import { ControllerIcon, CurrencyIcon, DollarIcon, StarIcon } from '../../components/icons'
import { BigButton, Dialog } from '../../components/ui'
import { useToasts } from '../../stores/toastStore'
import { GameTimeBadge } from '../shell/Header'
import { UseTimeDialog } from '../shell/UseTimeDialog'

/**
 * The tablet's Shop screen (opened from a kid's star badge in the header): the rewards set up in
 * Settings → Chores, each with a badge per kid. A dynamic reward (Video Game Time) opens the
 * − N + "use your time?" pop-up; a static one (a pack of gum, ⭐ 5) asks to spend that much. Either
 * way it's a request: nothing comes off until a parent OKs it (phone, or Settings → Chores), and a
 * dynamic reward's timer starts then. Stars already asked for are set aside meanwhile.
 */
export function ShopView() {
  const { data: people = [] } = usePeople()
  const { data: balances = [] } = useBalances()
  const { data: rewards = [] } = useRewards()
  const kids = people.filter((p) => p.role === 'child')
  const [picked, setPicked] = useState<{ personId: string; reward: RewardDto } | null>(null)
  const { data: redemptions = [] } = useRedemptions()
  const { data: goals = [] } = useGoals()
  const goalOf = (personId: string | undefined): SavingGoalDto | null => goals.find((g) => g.personId === personId) ?? null
  const balance = (id: string | null | undefined, currency: Currency = 'stars'): number => {
    const b = balances.find((x) => x.personId === id)
    return (currency === 'coins' ? b?.coins : b?.balance) ?? 0
  }
  const waiting = redemptions.filter((r) => r.status === 'pending' && !r.charged)
  const requestFor = (personId: string | undefined, rewardId: string | undefined): RedemptionDto | null =>
    waiting.find((r) => r.personId === personId && r.rewardId === rewardId) ?? null
  /** what they can still ask for: their balance less their other requests in that currency (this one can be changed) */
  const available = (personId: string | undefined, rewardId: string | undefined, currency: Currency = 'stars'): number =>
    balance(personId, currency) -
    waiting
      .filter((r) => r.personId === personId && r.rewardId !== rewardId && r.currency === currency)
      .reduce((n, r) => n + r.starsSpent, 0)
  const person = kids.find((k) => k.id === picked?.personId) ?? null
  return (
    <div className="h-full overflow-y-auto px-5 pb-4" data-shop-view>
      <h2 className="mb-3 px-1 font-display text-3xl font-semibold text-ink" data-shop-title>
        💵 Kid's Shop 💵
      </h2>
      <div className="flex flex-col gap-3">
        <MoneyCard kids={kids} dollarsOf={(id) => balances.find((b) => b.personId === id)?.dollars ?? 0} />
        {rewards.length === 0 && (
          <p className="rounded-3xl bg-card px-7 py-6 text-lg font-bold text-ink-faint shadow-card">
            Nothing in the shop yet — a parent can add rewards in Settings → Chores.
          </p>
        )}
        {rewards.map((r) => (
          <div key={r.id} className="flex items-center gap-5 rounded-3xl bg-card px-7 py-5 shadow-card" data-shop-item={r.id} data-shop-kind={r.kind}>
            <RewardIcon reward={r} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-display text-3xl">{r.title}</span>
              <span className="block text-base font-bold text-ink-faint" data-shop-price>
                {r.kind === 'static' ? (
                  <span className="text-ember-deep" data-shop-currency={r.currency}>
                    <CurrencyIcon currency={r.currency} /> {r.costStars}
                  </span>
                ) : (
                  <>
                    <StarIcon /> 1 a minute{r.bonusMinutes > 0 ? ` · +${r.bonusMinutes} min bonus` : ''}
                  </>
                )}
              </span>
            </span>
            {kids.length === 0 ? (
              <span className="text-lg font-bold text-ink-faint">Add the kids in Settings → Family</span>
            ) : (
              <div className="flex shrink-0 items-start gap-5">
                {kids.map((p) => (
                  // fixed width, so a goal bar under one badge doesn't shift that column out of line
                  <div key={p.id} className="flex w-24 flex-col items-center gap-1.5">
                    <GameTimeBadge
                      person={p}
                      stars={balance(p.id, r.currency)}
                      currency={r.currency}
                      onClick={() => setPicked({ personId: p.id, reward: r })}
                    />
                    <span className="max-w-24 truncate text-sm font-extrabold text-ink-soft">
                      {requestFor(p.id, r.id) ? <span data-request-badge>⏳ asked</span> : p.name}
                    </span>
                    {goalOf(p.id)?.rewardId === r.id && (
                      <GoalBar person={p} progress={goalProgress(available(p.id, r.id, 'coins'), r.costStars)} />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <UseTimeDialog
        person={picked?.reward.kind === 'dynamic' ? person : null}
        reward={picked?.reward ?? null}
        balance={available(picked?.personId, picked?.reward.id)}
        request={requestFor(picked?.personId, picked?.reward.id)}
        onClose={() => setPicked(null)}
      />
      {picked?.reward.kind === 'static' && person && (
        <BuyDialog
          person={person}
          reward={picked.reward}
          balance={available(person.id, picked.reward.id, picked.reward.currency)}
          request={requestFor(person.id, picked.reward.id)}
          goal={goalOf(person.id)}
          goalTitle={rewards.find((x) => x.id === goalOf(person.id)?.rewardId)?.title ?? null}
          onClose={() => setPicked(null)}
        />
      )}
    </div>
  )
}

/** A reward's emoji (Video Game Time's controller drawn as the app's icon), or a star. */
function RewardIcon({ reward }: { reward: RewardDto }) {
  if (reward.icon === '🎮') return <ControllerIcon className="shrink-0 text-4xl text-ember-deep" />
  if (reward.icon) return <span className="w-10 shrink-0 text-center text-4xl leading-none">{reward.icon}</span>
  return <StarIcon className="shrink-0 text-4xl text-ember-deep" />
}

/**
 * Real money Mom and Dad owe each kid (OPE-29): shown, never spent here. Parents add it, set the
 * weekly allowance and pay it out from their phones.
 */
function MoneyCard({ kids, dollarsOf }: { kids: PersonDto[]; dollarsOf: (id: string) => number }) {
  const { data: allowances = [] } = useAllowances()
  const shown = kids.filter((k) => dollarsOf(k.id) !== 0 || allowances.some((a) => a.personId === k.id))
  if (shown.length === 0) return null
  return (
    <div className="flex items-center gap-6 rounded-3xl bg-card px-7 py-4 shadow-card" data-money-card>
      <span className="shrink-0">
        <span className="block font-display text-2xl">
          <DollarIcon /> Money
        </span>
        <span className="block text-sm font-bold text-ink-faint">owed to you</span>
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap justify-end gap-x-8 gap-y-2">
        {shown.map((k) => {
          const a = allowances.find((x) => x.personId === k.id)
          return (
            <div key={k.id} className="flex items-center gap-3" data-money-kid={k.id}>
              <span className="h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: k.color }} aria-hidden />
              <span className="flex flex-col leading-tight">
                <span className="text-base font-extrabold text-ink-soft">{k.name}</span>
                {a && <span className="text-xs font-bold text-ink-faint">+{formatDollars(a.cents)} every {weekdayName(a.weekday)}</span>}
              </span>
              <span className="text-3xl font-extrabold tabular-nums text-money" data-money-amount>
                {formatDollars(dollarsOf(k.id))}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Under a kid's badge on the reward they're saving up for: 🎯 and how close they are. */
function GoalBar({ person, progress, large = false }: { person: PersonDto; progress: GoalProgress; large?: boolean }) {
  return (
    <span
      className={`flex flex-col items-center gap-1 ${large ? 'w-full max-w-sm' : 'w-24'}`}
      data-goal-bar
      data-goal-reached={progress.reached ? 'true' : 'false'}
    >
      <span
        className={`block w-full overflow-hidden rounded-full bg-line ${large ? 'h-4' : 'h-2.5'}`}
        role="progressbar"
        aria-label={`${person.name}: ${progress.have} of ${progress.cost} gems saved`}
        aria-valuemin={0}
        aria-valuemax={progress.cost}
        aria-valuenow={progress.have}
      >
        <span className="block h-full rounded-full" style={{ width: `${Math.round(progress.ratio * 100)}%`, backgroundColor: person.color }} />
      </span>
      <span className={`font-extrabold tabular-nums whitespace-nowrap text-ink-soft ${large ? 'text-lg' : 'text-sm'}`} data-goal-text>
        {progress.reached ? '🎉 Saved up!' : `🎯 ${progress.have} / ${progress.cost}`}
      </span>
    </span>
  )
}

/** A static reward: ask a parent to spend its price on it — or, short on coins, save up for it. */
function BuyDialog({
  person,
  reward,
  balance,
  request,
  goal,
  goalTitle,
  onClose
}: {
  person: PersonDto
  reward: RewardDto
  balance: number
  request: RedemptionDto | null
  /** what this kid is saving up for, if anything */
  goal: SavingGoalDto | null
  goalTitle: string | null
  onClose: () => void
}) {
  const { redeem } = useRewardMutations()
  const goalMutations = useGoalMutations()
  const pushToast = useToasts((s) => s.push)
  const short = reward.costStars - balance
  const c = reward.currency
  const isGoal = goal?.rewardId === reward.id
  // only coin rewards can be saved up for (stars are for screen time)
  const canSave = c === 'coins' && reward.kind === 'static'
  const saveUp = () =>
    goalMutations.set.mutate(
      { personId: person.id, rewardId: reward.id },
      {
        onSuccess: () => {
          pushToast(`🎯 ${person.name} is saving up for ${reward.title}`)
          onClose()
        }
      }
    )
  const stopSaving = () => goalMutations.clear.mutate({ personId: person.id }, { onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={`${person.name} · ${reward.title}`}>
      <div className="flex flex-col items-center gap-5 text-center" data-buy-dialog>
        <span className="text-5xl font-extrabold text-ember-deep tabular-nums">
          <CurrencyIcon currency={c} /> {reward.costStars}
        </span>
        {request ? (
          <>
            <p className="font-display text-2xl" data-request-waiting>
              ⏳ Already asked — waiting for a parent to OK it.
            </p>
            <BigButton onClick={onClose}>OK</BigButton>
          </>
        ) : short > 0 && isGoal ? (
          <>
            <GoalBar person={person} progress={goalProgress(balance, reward.costStars)} large />
            <p className="font-display text-2xl" data-goal-saving>
              {amountLabel(short, c)} more to go!
            </p>
            <div className="flex w-full gap-3 [&>*]:flex-1">
              <BigButton variant="ghost" disabled={goalMutations.clear.isPending} onClick={stopSaving}>
                Stop saving
              </BigButton>
              <BigButton onClick={onClose}>OK</BigButton>
            </div>
          </>
        ) : short > 0 ? (
          <>
            <p className="font-display text-2xl">
              {amountLabel(short, c)} more to go — you have {balance}.
            </p>
            {canSave && goal && goalTitle && (
              <p className="-mt-2 text-base font-bold text-ink-faint" data-goal-other>
                Saving up for {goalTitle} now
              </p>
            )}
            {canSave ? (
              <div className="flex w-full gap-3">
                <BigButton variant="ghost" className="flex-1" onClick={onClose}>
                  OK
                </BigButton>
                <BigButton disabled={goalMutations.set.isPending} className="flex-[2] whitespace-nowrap" onClick={saveUp}>
                  <span data-save-up>🎯 Save up for this</span>
                </BigButton>
              </div>
            ) : (
              <BigButton onClick={onClose}>OK</BigButton>
            )}
          </>
        ) : (
          <>
            {isGoal && (
              <p className="font-display text-3xl" data-goal-done>
                🎉 You saved up for it!
              </p>
            )}
            <p className="font-display text-3xl">Spend {amountLabel(reward.costStars, c)} on {reward.title}?</p>
            <p className="-mt-2 text-base font-bold text-ink-faint">{balance - reward.costStars} left over · a parent has to OK it first</p>
            <div className="flex w-full gap-3 [&>*]:flex-1">
              <BigButton variant="ghost" onClick={onClose}>
                No
              </BigButton>
              <BigButton
                disabled={redeem.isPending}
                onClick={() =>
                  redeem.mutate(
                    { rewardId: reward.id, personId: person.id },
                    {
                      onSuccess: () => {
                        pushToast(`⏳ Asked a parent: ${reward.title} for ${person.name}`)
                        onClose()
                      }
                    }
                  )
                }
              >
                Ask a parent
              </BigButton>
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}
