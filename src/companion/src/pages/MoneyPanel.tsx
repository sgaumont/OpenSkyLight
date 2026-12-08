import { useState } from 'react'
import { DateTime } from 'luxon'
import type { AllowanceDto, PersonDto } from '@shared/types'
import { formatDollars, parseDollars, MAX_DOLLAR_CENTS, WEEKDAY_NAMES, weekdayName } from '@shared/money'
import { useDollarMutations } from '../api/hooks'
import { GhostButton, PrimaryButton, TextInput } from '../components/ui'

const PAY_NOTES = ['Cash', 'E-transfer'] as const

/** Why an rpc failed, in words a parent can act on. */
function errorText(e: unknown): string | null {
  return e instanceof Error ? e.message : e ? String(e) : null
}

type Action = 'payout' | 'add' | 'take'

/** "+$3.00 every Saturday", or null with no allowance. */
export function allowanceLine(a: AllowanceDto | null | undefined): string | null {
  return a ? `+${formatDollars(a.cents)} every ${weekdayName(a.weekday)}` : null
}

/**
 * Dollars (OPE-29) inside a kid's sheet: what's owed, Pay out / Add / Take off (each opens its amount
 * box), and the weekly allowance line with Change.
 */
export function DollarsBox({ person, owed, allowance }: { person: PersonDto; owed: number; allowance: AllowanceDto | null }) {
  const [action, setAction] = useState<Action | null>(null)
  const [editingAllowance, setEditingAllowance] = useState(false)
  const pick = (a: Action): void => setAction(action === a ? null : a)
  const tab = (a: Action, label: string) => (
    <button
      type="button"
      aria-pressed={action === a}
      onClick={() => pick(a)}
      className={`pressable min-h-11 flex-1 rounded-xl text-sm font-extrabold ${action === a ? 'bg-ink text-paper' : 'border-2 border-line bg-card text-ink'}`}
      data-money-action={a}
    >
      {label}
    </button>
  )
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-panel p-3" data-money-sheet={person.id}>
      <div className="flex items-baseline gap-2">
        <span className="flex-1 text-base font-extrabold text-ink-soft">Dollars owed</span>
        <span className="text-2xl font-extrabold tabular-nums text-money" data-money-owed>
          {formatDollars(owed)}
        </span>
      </div>
      <div className="flex gap-2">
        {tab('payout', 'Pay out')}
        {tab('add', 'Add')}
        {tab('take', 'Take off')}
      </div>
      {action && <MoneyForm key={action} person={person} owed={owed} action={action} />}
      <div className="flex items-center gap-2 border-t border-line/60 pt-2.5">
        <span className="min-w-0 flex-1 text-sm font-bold text-ink-soft" data-allowance-line>
          {allowance ? (
            <>
              Weekly allowance {allowanceLine(allowance)}
              <span className="block text-xs text-ink-faint" data-allowance-next>
                Next: {DateTime.fromISO(allowance.nextOn).toFormat('ccc LLL d')}
              </span>
            </>
          ) : (
            'No weekly allowance'
          )}
        </span>
        <button
          type="button"
          onClick={() => setEditingAllowance(!editingAllowance)}
          aria-expanded={editingAllowance}
          className="pressable min-h-10 shrink-0 rounded-full bg-paper-deep px-3.5 text-sm font-extrabold text-ink-soft"
          data-allowance-change
        >
          {editingAllowance ? 'Close' : allowance ? 'Change' : 'Set one'}
        </button>
      </div>
      {editingAllowance && <AllowanceEditor person={person} allowance={allowance} onSaved={() => setEditingAllowance(false)} />}
    </div>
  )
}

/** The amount (and note) for one Pay out / Add / Take off. */
function MoneyForm({ person, owed, action }: { person: PersonDto; owed: number; action: Action }) {
  const m = useDollarMutations()
  const [amount, setAmount] = useState(action === 'payout' && owed > 0 ? (owed / 100).toFixed(2) : '')
  const [note, setNote] = useState('')
  const [done, setDone] = useState<string | null>(null)
  const cents = parseDollars(amount)
  const valid = cents !== null && cents > 0 && cents <= MAX_DOLLAR_CENTS && (action !== 'payout' || cents <= owed)
  const pending = m.add.isPending || m.payOut.isPending
  const err = errorText(m.add.error ?? m.payOut.error)
  const submit = (): void => {
    if (!valid || cents === null) return
    const after = (): void => {
      setDone(
        action === 'payout' ? `Paid out ${formatDollars(cents)}` : action === 'add' ? `Added ${formatDollars(cents)}` : `Took off ${formatDollars(cents)}`
      )
      setAmount('')
      setNote('')
    }
    const input = { personId: person.id, cents: action === 'take' ? -cents : cents, ...(note.trim() ? { note: note.trim() } : {}) }
    if (action === 'payout') m.payOut.mutate(input, { onSuccess: after })
    else m.add.mutate(input, { onSuccess: after })
  }
  return (
    <div className="flex flex-col gap-2.5" data-money-form={action}>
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
    </div>
  )
}

/** A kid's weekly allowance: amount + day, or none. */
export function AllowanceEditor({ person, allowance, onSaved }: { person: PersonDto; allowance: AllowanceDto | null; onSaved?: () => void }) {
  const m = useDollarMutations()
  const [amount, setAmount] = useState(allowance ? (allowance.cents / 100).toFixed(2) : '')
  const [weekday, setWeekday] = useState(allowance?.weekday ?? 7)
  const cents = parseDollars(amount)
  const valid = cents !== null && cents > 0 && cents <= MAX_DOLLAR_CENTS
  const changed = !allowance || allowance.cents !== cents || allowance.weekday !== weekday
  return (
    <div className="rounded-2xl bg-card p-3" data-allowance-editor>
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
          <GhostButton
            onClick={() =>
              m.setAllowance.mutate(
                { personId: person.id, cents: 0, weekday },
                {
                  onSuccess: () => {
                    setAmount('')
                    onSaved?.()
                  }
                }
              )
            }
          >
            Turn off
          </GhostButton>
        )}
        <PrimaryButton
          disabled={!valid || !changed || m.setAllowance.isPending}
          onClick={() => cents !== null && m.setAllowance.mutate({ personId: person.id, cents, weekday }, { onSuccess: () => onSaved?.() })}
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
