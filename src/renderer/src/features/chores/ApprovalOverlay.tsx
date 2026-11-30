import { useEffect, useState } from 'react'
import { DateTime } from 'luxon'
import type { PendingUnlockDto } from '@shared/types'
import { dayLabel } from '@shared/dayLabel'
import { useAuthMutations, useAuthStatus, useChecklistMutations, usePendingUnlocks, usePeople } from '../../api/hooks'
import { PinDialog } from '../../components/PinDialog'
import { StarIcon } from '../../components/icons'
import { ZONE } from '../../stores/uiStore'
import { useApprovals } from '../../stores/approvalStore'

/** "Not now" hides a request this long, then it asks again — until a parent approves it. */
const SNOOZE_MS = 30 * 60_000

export const keyOf = (u: PendingUnlockDto): string => `${u.personId}:${u.date}:${u.round ?? 0}`

/**
 * A finished Video Games set waiting for a parent, centred over the kiosk (and the screensaver,
 * under the note pop-up) so it can't be missed. Approve asks for the parent PIN when one is set.
 */
export function ApprovalOverlay() {
  const today = DateTime.now().setZone(ZONE).toISODate()!
  const { data: pending = [] } = usePendingUnlocks(today)
  const { data: people = [] } = usePeople()
  const { data: auth } = useAuthStatus()
  const authMutations = useAuthMutations()
  const { approve, sendBack } = useChecklistMutations()
  const snoozed = useApprovals((s) => s.snoozed)
  const snooze = useApprovals((s) => s.snooze)
  const focus = useApprovals((s) => s.focus)
  // what the PIN is being asked for; Send back also takes a second tap (v0.8.193)
  const [askPin, setAskPin] = useState<'approve' | 'sendBack' | null>(null)
  const [confirmBack, setConfirmBack] = useState<string | null>(null)
  const [pinError, setPinError] = useState<string | null>(null)
  // re-checked every minute so a snoozed request comes back
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])

  const waiting = pending
    .filter((u) => u.kind === 'videogames' && (snoozed[keyOf(u)] ?? 0) <= now)
    // a kid who asked for theirs (badge tap) sees theirs first
    .sort((a, b) => Number(b.personId === focus) - Number(a.personId === focus))
  const u = waiting[0]
  if (!u) return null
  const name = people.find((p) => p.id === u.personId)?.name ?? 'Someone'
  const when = dayLabel(u.date, today)
  const locked = (auth?.pinSet ?? false) && !(auth?.unlocked ?? false)

  const req = { checklistId: u.checklistId, personId: u.personId, date: u.date, round: u.round }
  // put the parental lock back on straight away, as closing Settings does
  const relock = { onSettled: () => auth?.pinSet && authMutations.lock.mutate(undefined) }
  const run = (what: 'approve' | 'sendBack'): void => {
    setConfirmBack(null)
    if (what === 'approve') approve.mutate(req, relock)
    else sendBack.mutate(req, relock)
  }
  const ask = (what: 'approve' | 'sendBack'): void => (locked ? setAskPin(what) : run(what))

  return (
    <div
      className="fixed inset-0 z-[84] flex items-center justify-center bg-ink/55 p-10 backdrop-blur-sm"
      // taps here belong to the request, never to the screensaver or screen underneath
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        role="alertdialog"
        aria-label="Waiting for a parent"
        className="animate-pop flex w-full max-w-2xl flex-col items-center gap-6 rounded-3xl bg-card px-10 py-9 text-center shadow-float ring-2 ring-sun"
      >
        <div className="text-base font-extrabold tracking-wider text-ink-faint uppercase">
          Waiting for a parent{waiting.length > 1 ? ` · 1 of ${waiting.length}` : ''}
        </div>
        <p className="font-display text-4xl leading-tight">
          {name} finished ⭐ Video Games{(u.round ?? 1) > 1 ? ` (set ${u.round})` : ''}
          {when ? ` ${when}` : ''}!
        </p>
        <p className="text-3xl font-extrabold text-ember-deep">
          Approve <StarIcon /> {u.stars}?
        </p>
        <div className="flex w-full gap-3 [&>*]:flex-1">
          <button
            type="button"
            onClick={() => snooze(keyOf(u), Date.now() + SNOOZE_MS)}
            className="pressable min-h-16 rounded-2xl bg-paper-deep text-2xl font-extrabold text-ink-soft"
          >
            Not now
          </button>
          <button
            type="button"
            disabled={approve.isPending || sendBack.isPending}
            onClick={() => ask('approve')}
            className="pressable min-h-16 rounded-2xl bg-ember text-2xl font-extrabold text-white shadow-card disabled:opacity-60"
          >
            Approve
          </button>
        </div>
        <button
          type="button"
          disabled={approve.isPending || sendBack.isPending}
          onClick={() => (confirmBack === keyOf(u) ? ask('sendBack') : setConfirmBack(keyOf(u)))}
          className={`pressable -mt-2 min-h-12 rounded-2xl px-6 text-xl font-extrabold ${
            confirmBack === keyOf(u) ? 'bg-ember-soft text-ember-deep' : 'text-ink-soft'
          }`}
          data-send-back
        >
          {confirmBack === keyOf(u) ? 'Tap again: un-tick it so they do it again' : 'Not done yet? Send it back'}
        </button>
      </div>
      <PinDialog
        open={askPin !== null}
        title={askPin === 'sendBack' ? 'Parent PIN to send it back' : 'Parent PIN to approve'}
        autoAccept
        error={pinError}
        onClose={() => {
          setAskPin(null)
          setPinError(null)
        }}
        onSubmit={(pin) =>
          authMutations.verifyPin.mutate(
            { pin },
            {
              onSuccess: (res) => {
                if (!res.valid) return setPinError('Wrong PIN — try again')
                setPinError(null)
                setAskPin(null)
                if (askPin) run(askPin)
              }
            }
          )
        }
      />
    </div>
  )
}
