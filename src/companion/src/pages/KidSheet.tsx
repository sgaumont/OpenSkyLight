import { useState } from 'react'
import { DateTime } from 'luxon'
import type { AllowanceDto, Currency, PersonDto } from '@shared/types'
import { formatDollars } from '@shared/money'
import { useAdjustStars, useDollarLog, useGameTimeLog } from '../api/hooks'
import { BottomSheet, CurrencyIcon, EmptyNote, GhostButton, PersonAvatar, PrimaryButton, TextInput } from '../components/ui'
import { STEP_BUTTON } from './choreSetup'
import { DollarsBox } from './MoneyPanel'

const LOG_PAGE = 20

/** A − amount + row: one star (or gem) a tap. */
function AmountStepper({
  currency,
  value,
  who,
  onStep
}: {
  currency: Currency
  /** null: the "Everyone" sheet, which shows "each" */
  value: number | null
  who: string
  onStep: (delta: 1 | -1) => void
}) {
  const word = currency === 'coins' ? 'gems' : 'bones'
  return (
    <div className="flex shrink-0 items-center gap-2" data-stepper={currency}>
      <button type="button" aria-label={`Fewer ${word} for ${who}`} onClick={() => onStep(-1)} className={STEP_BUTTON}>
        −
      </button>
      {value === null ? (
        <span className="min-w-16 text-center text-sm font-extrabold text-ink-faint">
          <CurrencyIcon currency={currency} /> each
        </span>
      ) : (
        <span className={`min-w-16 text-center text-lg font-extrabold tabular-nums ${currency === 'coins' ? 'text-ink' : 'text-ember-deep'}`}>
          <CurrencyIcon currency={currency} /> {value}
        </span>
      )}
      <button type="button" aria-label={`More ${word} for ${who}`} onClick={() => onStep(1)} className={STEP_BUTTON}>
        +
      </button>
    </div>
  )
}

/**
 * Everything about one kid in one sheet: stars and gems (− / +, or type a new total), dollars owed
 * (Pay out / Add / Take off, weekly allowance), and one history of all three. With who = 'all' it's
 * just the stars and gems − / + for every kid at once.
 */
export function KidSheet({
  who,
  kids,
  starsOf,
  gemsOf,
  dollarsOf,
  allowance,
  onClose
}: {
  who: PersonDto | 'all'
  kids: PersonDto[]
  starsOf: (id: string) => number
  gemsOf: (id: string) => number
  dollarsOf: (id: string) => number
  allowance: AllowanceDto | null
  onClose: () => void
}) {
  const adjust = useAdjustStars()
  const [typing, setTyping] = useState(false)
  const step = (currency: Currency, delta: 1 | -1): void => {
    const targets = who === 'all' ? kids : [who]
    targets.forEach((p) => adjust.mutate({ personId: p.id, delta, ...(currency === 'coins' ? { currency } : {}) }))
  }
  const name = who === 'all' ? 'everyone' : who.name
  return (
    <BottomSheet onClose={onClose} label={who === 'all' ? 'Everyone' : who.name}>
      <div className="flex flex-col gap-4" data-kid-sheet={who === 'all' ? 'all' : who.id} data-balance-sheet={who === 'all' ? 'all' : who.id}>
        <div className="flex items-center gap-2.5">
          {who === 'all' ? (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper-deep text-xs font-extrabold text-ink-soft">All</span>
          ) : (
            <PersonAvatar name={who.name} color={who.color} />
          )}
          <h2 className="min-w-0 flex-1 truncate font-display text-xl font-semibold">{who === 'all' ? 'Everyone at once' : who.name}</h2>
          <GhostButton onClick={onClose}>Close</GhostButton>
        </div>

        {who !== 'all' && typing ? (
          <TypeTotal person={who} stars={starsOf(who.id)} gems={gemsOf(who.id)} onDone={() => setTyping(false)} />
        ) : (
          <div className="flex flex-col gap-2.5 rounded-2xl bg-panel p-3">
            {(['stars', 'coins'] as const).map((currency) => (
              <div key={currency} className="flex items-center gap-2">
                <span className="flex-1 text-base font-extrabold text-ink-soft">{currency === 'coins' ? 'Gems' : 'Bones'}</span>
                <AmountStepper
                  currency={currency}
                  value={who === 'all' ? null : currency === 'coins' ? gemsOf(who.id) : starsOf(who.id)}
                  who={name}
                  onStep={(delta) => step(currency, delta)}
                />
              </div>
            ))}
            {who !== 'all' && (
              <button
                type="button"
                onClick={() => setTyping(true)}
                className="pressable self-start py-1 text-sm font-extrabold text-ember-deep"
                data-type-total
              >
                Type a new total…
              </button>
            )}
            {adjust.error && <p className="text-sm font-bold text-ember-deep">{adjust.error.message}</p>}
          </div>
        )}

        {who === 'all' ? (
          <PrimaryButton onClick={onClose}>Done</PrimaryButton>
        ) : (
          <>
            <DollarsBox person={who} owed={dollarsOf(who.id)} allowance={allowance} />
            <KidHistory personId={who.id} />
          </>
        )}
      </div>
    </BottomSheet>
  )
}

/** Set a kid's stars or gems by typing the new total; saved as one manual adjustment. */
function TypeTotal({ person, stars, gems, onDone }: { person: PersonDto; stars: number; gems: number; onDone: () => void }) {
  const [currency, setCurrency] = useState<Currency>('stars')
  const current = currency === 'coins' ? gems : stars
  return <TypeAmount key={currency} person={person} currency={currency} onCurrency={setCurrency} current={current} onDone={onDone} />
}

function TypeAmount({
  person,
  currency,
  onCurrency,
  current,
  onDone
}: {
  person: PersonDto
  currency: Currency
  onCurrency: (c: Currency) => void
  current: number
  onDone: () => void
}) {
  const adjust = useAdjustStars()
  const [text, setText] = useState(String(current))
  // a whole number, negatives too ("−" from a phone keyboard counts as a minus)
  const typed = text.trim().replace('−', '-')
  const target = /^-?\d+$/.test(typed) ? Number(typed) : null
  const save = (): void => {
    if (target === null) return
    adjust.mutate({ personId: person.id, delta: target - current, currency }, { onSuccess: onDone })
  }
  const chip = (c: Currency, label: string) => (
    <button
      type="button"
      aria-pressed={currency === c}
      onClick={() => onCurrency(c)}
      className={`pressable flex-1 rounded-full py-2 text-sm font-extrabold ${currency === c ? 'bg-ink text-paper' : 'bg-paper-deep text-ink-soft'}`}
    >
      <CurrencyIcon currency={c} /> {label}
    </button>
  )
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-panel p-3" data-type-total-form>
      <div className="flex gap-2">
        {chip('stars', 'Bones')}
        {chip('coins', 'Gems')}
      </div>
      <div className="flex items-center gap-2">
        <span className="flex-1 text-sm font-extrabold text-ink-faint">
          now <CurrencyIcon currency={currency} /> {current}, new total:
        </span>
        <div className="w-28">
          <TextInput value={text} onChange={setText} inputMode="numeric" />
        </div>
      </div>
      {adjust.error && <p className="text-sm font-bold text-ember-deep">{adjust.error.message}</p>}
      <div className="flex gap-2 [&>*]:flex-1">
        <GhostButton onClick={onDone}>Cancel</GhostButton>
        <PrimaryButton onClick={save} disabled={target === null || target === current || adjust.isPending}>
          Save
        </PrimaryButton>
      </div>
    </div>
  )
}

type LogFilter = 'all' | 'stars' | 'coins' | 'dollars'

interface Line {
  id: string
  at: string
  note: string
  currency: 'stars' | 'coins' | 'dollars'
  delta: number
  after: number
}

/** One kid's stars, gems and dollars history, newest first, with All / Stars / Gems / Dollars chips. */
function KidHistory({ personId }: { personId: string }) {
  const [filter, setFilter] = useState<LogFilter>('all')
  const [limit, setLimit] = useState(LOG_PAGE)
  const points = useGameTimeLog(personId, limit)
  const money = useDollarLog(personId, limit)
  const pointLines: Line[] =
    filter === 'dollars'
      ? []
      : (points.data ?? [])
          .filter((e) => filter === 'all' || e.currency === filter)
          .map((e) => ({ id: `p${e.id}`, at: e.at, note: e.note, currency: e.currency, delta: e.delta, after: e.balanceAfter }))
  const moneyLines: Line[] =
    filter === 'stars' || filter === 'coins'
      ? []
      : (money.data ?? []).map((e) => ({ id: `d${e.id}`, at: e.at, note: e.note, currency: 'dollars' as const, delta: e.delta, after: e.balanceAfter }))
  const lines = [...pointLines, ...moneyLines].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit)
  const pointsFull = filter !== 'dollars' && (points.data?.length ?? 0) >= limit
  const moneyFull = filter !== 'stars' && filter !== 'coins' && (money.data?.length ?? 0) >= limit
  const more = pointsFull || moneyFull
  const chip = (f: LogFilter, label: string) => (
    <button
      type="button"
      aria-pressed={filter === f}
      onClick={() => {
        setFilter(f)
        setLimit(LOG_PAGE)
      }}
      className={`pressable rounded-full px-3.5 py-1.5 text-sm font-extrabold ${filter === f ? 'bg-ink text-paper' : 'bg-paper-deep text-ink-soft'}`}
      data-history-filter={f}
    >
      {f !== 'all' && <CurrencyIcon currency={f} />} {label}
    </button>
  )
  return (
    <div data-kid-history>
      <h3 className="mb-2 font-display text-lg font-semibold">History</h3>
      <div className="mb-2 flex flex-wrap gap-2">
        {chip('all', 'All')}
        {chip('stars', 'Bones')}
        {chip('coins', 'Gems')}
        {chip('dollars', 'Dollars')}
      </div>
      {lines.length === 0 ? (
        <EmptyNote>Nothing yet. Bones, gems and dollars earned, spent or changed show up here.</EmptyNote>
      ) : (
        <div className="flex flex-col divide-y divide-line/60">
          {lines.map((e) => {
            const t = DateTime.fromISO(e.at)
            const dollars = e.currency === 'dollars'
            const up = e.delta > 0
            return (
              <div key={e.id} className="flex items-start gap-2.5 py-2.5" data-log-entry={e.currency}>
                <div className="min-w-0 flex-1">
                  <div className="text-base font-bold break-words">{e.note}</div>
                  <div className="text-xs font-bold text-ink-faint">
                    {t.toFormat('ccc LLL d')} · {t.toFormat('h:mm a').toLowerCase()}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div
                    className={`text-base font-extrabold tabular-nums ${up ? (dollars ? 'text-money' : 'text-[#2F8A3E]') : 'text-ember-deep'}`}
                  >
                    {dollars ? (
                      `${up ? '+' : ''}${formatDollars(e.delta)}`
                    ) : (
                      <>
                        {up ? '+' : '−'}
                        <CurrencyIcon currency={e.currency} /> {Math.abs(e.delta)}
                      </>
                    )}
                  </div>
                  <div className="text-xs font-bold text-ink-faint tabular-nums">
                    → {dollars ? formatDollars(e.after) : <><CurrencyIcon currency={e.currency} /> {e.after}</>}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
      {more && (
        <div className="mt-3">
          <GhostButton onClick={() => setLimit(limit + LOG_PAGE)}>Show more</GhostButton>
        </div>
      )}
    </div>
  )
}
