import { useState } from 'react'
import { DateTime } from 'luxon'
import { BIN_KINDS, binsLabel, type BinKind, type BinPickup } from '@shared/bins'
import type { PersonDto } from '@shared/types'
import { useBinMutations, useBinStatus } from '../api/hooks'
import { Card, GhostButton, PrimaryButton, TextInput, textOn } from '../components/ui'

/** A bin as a small coloured square with its picture. */
function BinDot({ kind }: { kind: BinKind }) {
  const meta = BIN_KINDS.find((b) => b.kind === kind)!
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: meta.color }} role="img" aria-label={meta.label}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {kind === 'garbage' && <path d="M4 7h16M9 7V4h6v3M6 7l1.2 13h9.6L18 7" />}
        {kind === 'recycling' && <path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3M18 3v4h-4M6 21v-4h4" />}
        {kind === 'food' && <path d="M12 8c-3-3-8-1-8 4s4 9 8 8c4 1 8-3 8-8s-5-7-8-4zM12 8c0-2 1-4 3-5" />}
        {kind === 'yard' && <path d="M5 19c8 0 14-5 14-14-8 0-14 5-14 14zM5 19l7-7" />}
      </svg>
    </span>
  )
}

const dayLine = (p: BinPickup): string => DateTime.fromISO(p.date).toFormat('ccc, LLL d')

/**
 * ⚙ Manage → Bin day (v0.8.204): paste the city's collection calendar link (a long one, easier
 * here than on the tablet's keyboard) and see the next pickups. Reminder time and coins are in
 * the tablet's Settings.
 */
export function BinsCard() {
  const { data: status } = useBinStatus()
  const { setUrl } = useBinMutations()
  const [link, setLink] = useState<string | null>(null)
  return (
    <Card>
      <h2 className="mb-1 font-display text-xl font-semibold">Bin day</h2>
      <p className="mb-2 text-xs font-semibold text-ink-faint">
        The tablet reminds the evening before pickup and keeps reminding until someone says who took the bins out.
      </p>
      {link !== null ? (
        <div className="flex flex-col gap-2">
          <TextInput value={link} onChange={setLink} placeholder="Paste the collection calendar link (.ics)" autoFocus />
          <div className="flex gap-2 [&>*]:flex-1">
            <GhostButton onClick={() => setLink(null)}>Cancel</GhostButton>
            <PrimaryButton onClick={() => setUrl.mutate({ url: link.trim() || null }, { onSuccess: () => setLink(null) })} disabled={setUrl.isPending}>
              {setUrl.isPending ? 'Checking…' : 'Save'}
            </PrimaryButton>
          </div>
          {setUrl.error && <p className="text-sm font-bold text-ember-deep">{setUrl.error.message}</p>}
        </div>
      ) : (
        <GhostButton onClick={() => setLink('')}>{status?.configured ? 'Change the calendar link' : '+ Add the calendar link'}</GhostButton>
      )}
      {status?.error && <p className="mt-2 text-sm font-bold text-ember-deep">Couldn’t read it: {status.error}</p>}
      {status && status.upcoming.length > 0 && (
        <div className="mt-2 flex flex-col" data-bins-upcoming>
          {status.upcoming.map((p) => (
            <div key={p.date} className="flex items-center gap-2 border-b border-line/60 py-1.5 last:border-0">
              <span className="w-24 shrink-0 text-sm font-extrabold text-ink-faint">{dayLine(p)}</span>
              <span className="flex gap-1">
                {p.kinds.map((k) => (
                  <BinDot key={k} kind={k} />
                ))}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-bold">{binsLabel(p.kinds)}</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

/** On the Today tab while the tablet's reminder is up: the bins, and who took them out. */
export function BinReminderCard({ people }: { people: PersonDto[] }) {
  const { data: status } = useBinStatus()
  const { takenOut } = useBinMutations()
  const p = status?.reminder
  if (!p) return null
  const kids = people.filter((x) => x.role === 'child')
  const today = DateTime.now().toISODate()!
  return (
    <div className="rounded-card border-2 border-sun bg-sun-soft p-4 shadow-card" data-bin-reminder>
      <div className="mb-2 flex items-center gap-2.5">
        <span className="flex gap-1">
          {p.kinds.map((k) => (
            <BinDot key={k} kind={k} />
          ))}
        </span>
        <h2 className="min-w-0 flex-1 font-display text-xl font-semibold">{p.date > today ? 'Bins go out tonight' : 'Did the bins go out?'}</h2>
      </div>
      <p className="mb-2 text-sm font-bold text-ink-soft">
        {binsLabel(p.kinds)} · pickup {p.date > today ? 'tomorrow' : p.date === today ? 'today' : dayLine(p)}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-extrabold tracking-wider text-ink-faint uppercase">Who took them out?</span>
        {kids.map((k) => (
          <button
            key={k.id}
            type="button"
            onClick={() => takenOut.mutate({ date: p.date, personId: k.id })}
            className="pressable min-h-11 rounded-full px-4 text-sm font-extrabold"
            style={{ backgroundColor: k.color, color: textOn(k.color) }}
          >
            {k.name}
          </button>
        ))}
        <button
          type="button"
          onClick={() => takenOut.mutate({ date: p.date, personId: null })}
          className="pressable min-h-11 rounded-full bg-card px-4 text-sm font-extrabold text-ink"
        >
          {kids.length > 0 ? 'Parent' : 'Done'}
        </button>
      </div>
    </div>
  )
}
