import { useState } from 'react'
import { DateTime } from 'luxon'
import type { AllowanceDto, PersonDto } from '@shared/types'
import { formatDollars, parseDollars, MAX_DOLLAR_CENTS, WEEKDAY_NAMES, weekdayName } from '@shared/money'
import { useAllowances, useDollarLog, useDollarMutations } from '../api/hooks'
import { BottomSheet, Card, DollarIcon, EmptyNote, GhostButton, PersonAvatar, PrimaryButton, TextInput } from '../components/ui'

const LOG_PAGE = 20
const PAY_NOTES = ['Cash', 'E-transfer'] as const

/** Why an rpc failed, in words a parent can act on. */
function errorText(e: unknown): string | null {
  return e instanceof Error ? e.message : e ? String(e) : null
}

/**
 * Dollars (OPE-29): real money the parents owe each kid. One row per kid with what's owed and their
 * weekly allowance; tapping it opens Pay out / Add / Take off and the allowance. History is the
 * dollars log only (stars and gems have their own).
 */
export function DollarsCard({ people, dollarsOf }: { people: PersonDto[]; dollarsOf: (id: string) => number }) {
  const kids = people.filter((p) => p.role === 'child')
  const { data: allowances = [] } = useAllowances()
  const [open, setOpen] = useState<PersonDto | null>(null)
  const [history, setHistory] = useState(false)
  if (kids.length === 0) return null
  const row = 'pressable flex w-full items-center gap-2.5 border-b border-line/60 py-2 text-left last:border-0'
  return (
    <>
      <Card>
        <div className="mb-1 flex items-center gap-2">
          <h2 className="flex-1 font-display text-xl font-semibold">
            <DollarIcon /> Dollars owed
          </h2>
          <button
            type="button"
            onClick={() => setHistory(true)}
            className="pressable rounded-full border-2 border-line px-3 py-1 text-sm font-extrabold text-ink-soft"
          >
            History
          </button>
        </div>
        {kids.map((p) => {
          const a = allowances.find((x) => x.personId === p.id)
          return (
            <button key={p.id} type="button" onClick={() => setOpen(p)} className={row} data-dollars-row={p.id} aria-label={`${p.name}: dollars owed`}>
              <PersonAvatar name={p.name} color={p.color} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-bold">{p.name}</span>
                {a && (
                  <span className="block truncate text-xs font-bold text-ink-faint" data-allowance-line>
                    +{formatDollars(a.cents)} every {weekdayName(a.weekday)}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-lg font-extrabold tabular-nums text-money" data-dollars-owed>
                {formatDollars(dollarsOf(p.id))}
              </span>
              <span className="shrink-0 pl-1 text-xl font-bold text-ink-faint">›</span>
            </button>
          )
        })}
      </Card>
      {open && (
        <MoneySheet
          person={open}
          owed={dollarsOf(open.id)}
          allowance={allowances.find((x) => x.personId === open.id) ?? null}
          onClose={() => setOpen(null)}
        />
      )}
      {history && <DollarLogSheet people={kids} onClose={() => setHistory(false)} />}
    </>
  )
}

type Action = 'payout' | 'add' | 'take'

/** One kid's money: what's owed, Pay out / Add / Take off, and their weekly allowance. */
function MoneySheet({ person, owed, allowance, onClose }: { person: PersonDto; owed: number; allowance: AllowanceDto | null; onClose: () => void }) {
  const m = useDollarMutations()
  const [action, setAction] = useState<Action>(owed > 0 ? 'payout' : 'add')
  const [amount, setAmount] = useState(owed > 0 ? (owed / 100).toFixed(2) : '')
  const [note, setNote] = useState('')
  const [done, setDone] = useState<string | null>(null)
  const cents = parseDollars(amount)
  const valid = cents !== null && cents > 0 && cents <= MAX_DOLLAR_CENTS && (action !== 'payout' || cents <= owed)
  const pending = m.add.isPending || m.payOut.isPending
  const err = errorText(m.add.error ?? m.payOut.error)

  const pick = (a: Action): void => {
    setAction(a)
    setNote('')
    setAmount(a === 'payout' && owed > 0 ? (owed / 100).toFixed(2) : '')
    setDone(null)
  }
  const submit = (): void => {
    if (!valid || cents === null) return
    const after = (): void => {
      setDone(
        action === 'payout'
          ? `Paid out ${formatDollars(cents)}`
          : action === 'add'
            ? `Added ${formatDollars(cents)}`
            : `Took off ${formatDollars(cents)}`
      )
      setAmount('')
      setNote('')
    }
    const input = { personId: person.id, cents: action === 'take' ? -cents : cents, ...(note.trim() ? { note: note.trim() } : {}) }
    if (action === 'payout') m.payOut.mutate(input, { onSuccess: after })
    else m.add.mutate(input, { onSuccess: after })
  }

  const tab = (a: Action, label: string) => (
    <button
      type="button"
      aria-pressed={action === a}
      onClick={() => pick(a)}
      className={`pressable flex-1 rounded-full py-2 text-sm font-extrabold ${action === a ? 'bg-ink text-paper' : 'bg-paper-deep text-ink-soft'}`}
      data-money-action={a}
    >
      {label}
    </button>
  )

  return (
    <BottomSheet onClose={onClose} label={`${person.name}'s dollars`}>
      <div className="flex flex-col gap-4" data-money-sheet={person.id}>
        <div className="flex items-center gap-3">
          <PersonAvatar name={person.name} color={person.color} />
          <h2 className="min-w-0 flex-1 truncate font-display text-xl font-semibold">{person.name}'s dollars</h2>
          <GhostButton onClick={onClose}>Close</GhostButton>
        </div>
        <div className="text-center">
          <div className="text-4xl font-extrabold tabular-nums text-money" data-money-owed>
            {formatDollars(owed)}
          </div>
          <div className="text-sm font-bold text-ink-faint">owed to {person.name}</div>
        </div>

        <div className="flex gap-2">
          {tab('payout', 'Pay out')}
          {tab('add', 'Add')}
          {tab('take', 'Take off')}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-2xl font-extrabold text-money">$</span>
          <TextInput value={amount} onChange={setAmount} placeholder="0.00" inputMode="decimal" />
        </div>
        {action === 'payout' ? (
          <div className="flex gap-2">
            {PAY_NOTES.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={note === n}
                onClick={() => setNote(note === n ? '' : n)}
                className={`pressable rounded-full px-3.5 py-1.5 text-sm font-extrabold ${note === n ? 'bg-ink text-paper' : 'bg-paper-deep text-ink-soft'}`}
              >
                {n}
              </button>
            ))}
          </div>
        ) : (
          <TextInput value={note} onChange={setNote} placeholder={action === 'add' ? 'What for? (optional)' : 'Why? (optional)'} />
        )}
        {action === 'payout' && cents !== null && cents > owed && <p className="text-sm font-bold text-ember-deep">Only {formatDollars(owed)} is owed.</p>}
        {err && <p className="text-sm font-bold text-ember-deep">{err}</p>}
        {done && (
          <p className="text-sm font-bold text-money" data-money-done>
            ✓ {done}
          </p>
        )}
        <PrimaryButton disabled={!valid || pending} onClick={submit}>
          <span data-money-submit>
            {action === 'payout' ? 'Pay out' : action === 'add' ? 'Add' : 'Take off'}
            {cents ? ` ${formatDollars(cents)}` : ''}
          </span>
        </PrimaryButton>

        <AllowanceEditor person={person} allowance={allowance} />
      </div>
    </BottomSheet>
  )
}

/** A kid's weekly allowance: amount + day, or none. */
function AllowanceEditor({ person, allowance }: { person: PersonDto; allowance: AllowanceDto | null }) {
  const m = useDollarMutations()
  const [amount, setAmount] = useState(allowance ? (allowance.cents / 100).toFixed(2) : '')
  const [weekday, setWeekday] = useState(allowance?.weekday ?? 7)
  const cents = parseDollars(amount)
  const valid = cents !== null && cents > 0 && cents <= MAX_DOLLAR_CENTS
  const changed = !allowance || allowance.cents !== cents || allowance.weekday !== weekday
  return (
    <div className="rounded-2xl bg-panel p-3" data-allowance-editor>
      <div className="mb-2 flex items-baseline gap-2">
        <h3 className="flex-1 text-base font-extrabold">Weekly allowance</h3>
        {allowance && (
          <span className="text-xs font-bold text-ink-faint" data-allowance-next>
            Next: {DateTime.fromISO(allowance.nextOn).toFormat('ccc LLL d')}
          </span>
        )}
      </div>
      <div className="mb-2 flex items-center gap-2">
        <span className="text-xl font-extrabold text-money">$</span>
        <TextInput value={amount} onChange={setAmount} placeholder="0.00" inputMode="decimal" />
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {WEEKDAY_NAMES.map((name, i) => (
          <button
            key={name}
            type="button"
            aria-pressed={weekday === i + 1}
            aria-label={name}
            onClick={() => setWeekday(i + 1)}
            className={`pressable min-w-11 rounded-full px-2.5 py-1.5 text-sm font-extrabold ${weekday === i + 1 ? 'bg-ink text-paper' : 'bg-paper-deep text-ink-soft'}`}
          >
            {name.slice(0, 3)}
          </button>
        ))}
      </div>
      <div className="flex gap-2 [&>*]:flex-1">
        {allowance && (
          <GhostButton onClick={() => m.setAllowance.mutate({ personId: person.id, cents: 0, weekday }, { onSuccess: () => setAmount('') })}>
            Turn off
          </GhostButton>
        )}
        <PrimaryButton
          disabled={!valid || !changed || m.setAllowance.isPending}
          onClick={() => cents !== null && m.setAllowance.mutate({ personId: person.id, cents, weekday })}
        >
          <span data-allowance-save>{allowance ? 'Save' : `Every ${weekdayName(weekday)}`}</span>
        </PrimaryButton>
      </div>
      <p className="mt-2 text-xs font-semibold text-ink-faint">
        Added by the tablet every {weekdayName(weekday)}, starting next {weekdayName(weekday)}. If the tablet was off, it catches up.
      </p>
    </div>
  )
}

/** The dollars log, newest first, for one kid or everyone. */
function DollarLogSheet({ people, onClose }: { people: PersonDto[]; onClose: () => void }) {
  const [personId, setPersonId] = useState<string | null>(null)
  const [limit, setLimit] = useState(LOG_PAGE)
  const { data: entries = [] } = useDollarLog(personId, limit)
  const byId = new Map(people.map((p) => [p.id, p]))
  return (
    <BottomSheet onClose={onClose} label="Dollars history">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="flex-1 font-display text-xl font-semibold">Dollars history</h2>
        <GhostButton onClick={onClose}>Close</GhostButton>
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        {[{ id: null as string | null, name: 'Everyone' }, ...people].map((p) => (
          <button
            key={p.id ?? 'all'}
            type="button"
            aria-pressed={personId === p.id}
            onClick={() => {
              setPersonId(p.id)
              setLimit(LOG_PAGE)
            }}
            className={`pressable rounded-full px-3.5 py-1.5 text-sm font-extrabold ${personId === p.id ? 'bg-ink text-paper' : 'bg-paper-deep text-ink-soft'}`}
          >
            {p.name}
          </button>
        ))}
      </div>
      {entries.length === 0 ? (
        <EmptyNote>Nothing yet — allowance, chores that pay and payouts show up here.</EmptyNote>
      ) : (
        <div className="flex flex-col divide-y divide-line/60">
          {entries.map((e) => {
            const p = byId.get(e.personId)
            const t = DateTime.fromISO(e.at)
            return (
              <div key={e.id} className="flex items-start gap-2.5 py-2.5" data-dollar-entry>
                {p && <PersonAvatar name={p.name} color={p.color} size="sm" />}
                <div className="min-w-0 flex-1">
                  <div className="text-base font-bold break-words">{e.note}</div>
                  <div className="text-xs font-bold text-ink-faint">
                    {t.toFormat('ccc LLL d')} · {t.toFormat('h:mm a').toLowerCase()}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={`text-base font-extrabold tabular-nums ${e.delta > 0 ? 'text-money' : 'text-ember-deep'}`}>
                    {e.delta > 0 ? '+' : ''}
                    {formatDollars(e.delta)}
                  </div>
                  <div className="text-xs font-bold text-ink-faint tabular-nums">→ {formatDollars(e.balanceAfter)}</div>
                </div>
              </div>
            )
          })}
        </div>
      )}
      {entries.length === limit && (
        <div className="mt-3">
          <GhostButton onClick={() => setLimit(limit + LOG_PAGE)}>Show more</GhostButton>
        </div>
      )}
    </BottomSheet>
  )
}
