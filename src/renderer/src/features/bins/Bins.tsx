import { DateTime } from 'luxon'
import { BIN_KINDS, binsLabel, type BinKind, type BinPickup } from '@shared/bins'
import { useBinMutations, useBinStatus, usePeople } from '../../api/hooks'
import { useToasts } from '../../stores/toastStore'
import { ZONE } from '../../stores/uiStore'
import { initials, textOn } from '../../lib/format'

/** A bin as a coloured tile with a drawn picture (not emoji: Windows 10 draws some as boxes). */
export function BinBadge({ kind, size = 56 }: { kind: BinKind; size?: number }) {
  const meta = BIN_KINDS.find((b) => b.kind === kind)!
  const icon = size * 0.6
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-2xl"
      style={{ width: size, height: size, backgroundColor: meta.color, borderRadius: size * 0.25 }}
      role="img"
      aria-label={meta.label}
      data-bin-kind={kind}
    >
      <svg width={icon} height={icon} viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {kind === 'garbage' && <path d="M4 7h16M9 7V4h6v3M6 7l1.2 13h9.6L18 7M10 11v6M14 11v6" />}
        {kind === 'recycling' && <path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3M18 3v4h-4M6 21v-4h4" />}
        {kind === 'food' && <path d="M12 8c-3-3-8-1-8 4s4 9 8 8c4 1 8-3 8-8s-5-7-8-4zM12 8c0-2 1-4 3-5" />}
        {kind === 'yard' && <path d="M5 19c8 0 14-5 14-14-8 0-14 5-14 14zM5 19l7-7" />}
      </svg>
    </span>
  )
}

const today = (): string => DateTime.now().setZone(ZONE).toISODate()!

/** "Bins go out tonight" / "… this morning" / "Did the bins go out?" by where we are against the pickup. */
export function reminderTitle(p: BinPickup): string {
  const t = today()
  if (p.date > t) return 'Bins go out tonight'
  if (p.date === t) return DateTime.now().setZone(ZONE).hour < 12 ? 'Bins go out this morning' : 'Did the bins go out?'
  return 'Did the bins go out?'
}

function whenLine(p: BinPickup): string {
  const t = today()
  const day = DateTime.fromISO(p.date, { zone: ZONE })
  if (p.date > t) return `pickup tomorrow (${day.toFormat('cccc')}) morning`
  if (p.date === t) return 'pickup today'
  return `pickup was ${day.toFormat('cccc, LLL d')}`
}

/**
 * The bin reminder under the header on Home, AM and PM: from the evening before (Settings → Bin day)
 * until someone taps who took them out. It never goes away by itself, and it makes no sound.
 */
export function BinBanner() {
  const { data: status } = useBinStatus()
  const { data: people = [] } = usePeople()
  const { takenOut } = useBinMutations()
  const toast = useToasts((s) => s.push)
  const p = status?.reminder
  if (!p) return null
  const kids = people.filter((x) => x.role === 'child')
  const answer = (personId: string | null): void => {
    takenOut.mutate(
      { date: p.date, personId },
      {
        onSuccess: () => {
          const who = people.find((x) => x.id === personId)
          toast(who ? `Thanks, ${who.name}!${status.coins ? ` +${status.coins} coins` : ''}` : 'Bins are out')
        }
      }
    )
  }
  return (
    <div
      className="mx-5 mt-4 flex shrink-0 items-center gap-5 rounded-3xl border-2 border-sun bg-sun-soft px-5 py-4 text-ink"
      data-bin-banner
    >
      <div className="flex gap-2">
        {p.kinds.map((k) => (
          <BinBadge key={k} kind={k} size={60} />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-display text-[32px] leading-tight font-semibold">{reminderTitle(p)}</span>
        <span className="truncate text-xl font-bold text-ink-soft">
          {binsLabel(p.kinds)} · {whenLine(p)}
        </span>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <span className="text-[15px] font-extrabold tracking-wider text-ink-soft uppercase">Who took them out?</span>
        <div className="flex gap-2.5">
          {kids.map((k) => (
            <button
              key={k.id}
              type="button"
              onClick={() => answer(k.id)}
              aria-label={`${k.name} took them out`}
              className="pressable flex h-14 w-14 items-center justify-center rounded-full text-xl font-extrabold"
              style={{ backgroundColor: k.color, color: textOn(k.color) }}
            >
              {initials(k.name)}
            </button>
          ))}
          <button
            type="button"
            onClick={() => answer(null)}
            className="pressable h-14 rounded-full bg-card px-5 text-lg font-extrabold text-ink"
          >
            {kids.length > 0 ? 'Parent' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** The screensaver's line for it, under the date like a weather warning (gold outline, no sound). */
export function ScreensaverBins() {
  const { data: status } = useBinStatus()
  const p = status?.reminder
  if (!p) return null
  return (
    <div
      className="mt-3 inline-flex items-center gap-3.5 rounded-2xl border-2 border-[#f0c46b]/85 bg-black/45 px-4 py-2.5 text-white drop-shadow-lg"
      data-screensaver-bins
    >
      {p.kinds.map((k) => (
        <BinBadge key={k} kind={k} size={44} />
      ))}
      <span className="flex flex-col">
        <span className="text-[26px] leading-tight font-extrabold">{reminderTitle(p).replace('Bins go out', 'Bins out')}</span>
        <span className="text-lg font-bold text-white/75">{binsLabel(p.kinds)}</span>
      </span>
    </div>
  )
}
