import { useEffect, useState } from 'react'
import { phoneCalls, TABLET, usePhoneCall } from '../api/calls'
import { useBackHandler } from '../lib/backButton'

const mmss = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function PhoneGlyph({ size = 28, down = false }: { size?: number; down?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden style={down ? { transform: 'rotate(135deg)' } : undefined}>
      <path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" />
    </svg>
  )
}

/** The header's 📞: calls the tablet (v0.8.214). */
export function CallTabletButton() {
  const kind = usePhoneCall((s) => s.view.kind)
  return (
    <button
      type="button"
      onClick={() => void phoneCalls.call(TABLET)}
      disabled={kind !== 'idle'}
      aria-label="Call the tablet"
      className="pressable flex h-11 w-11 items-center justify-center rounded-full text-ink-soft disabled:opacity-40"
      data-call-tablet
    >
      <PhoneGlyph size={22} />
    </button>
  )
}

/**
 * Full screen while a call rings, connects or is on (v0.8.214, step 1: the app has to be open);
 * a short line after it ends ("No answer", "Call ended").
 */
export function CallScreen() {
  const view = usePhoneCall((s) => s.view)
  const ended = usePhoneCall((s) => s.ended)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (view.kind !== 'active') return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [view.kind])
  useEffect(() => {
    if (!ended) return
    const t = setTimeout(() => phoneCalls.clearEnded(), 4_000)
    return () => clearTimeout(t)
  }, [ended])
  // Android back: declines a ringing call, hangs up the rest (the call screen is never left behind)
  useBackHandler(view.kind !== 'idle', () => (view.kind === 'incoming' ? phoneCalls.decline() : phoneCalls.hangUp()))

  if (view.kind === 'idle') {
    return ended ? (
      <div
        className="fixed inset-x-4 top-20 z-[60] rounded-2xl bg-ink px-4 py-3 text-center text-base font-extrabold text-paper shadow-card"
        role="status"
        data-call-ended
      >
        {ended.text}
      </div>
    ) : null
  }

  const status =
    view.kind === 'incoming'
      ? 'is calling…'
      : view.kind === 'outgoing'
        ? 'Calling…'
        : view.kind === 'connecting'
          ? 'Connecting…'
          : mmss(now - view.since)
  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col items-center justify-between bg-[#1f2a3d] px-6 text-white"
      style={{ paddingTop: 'max(4rem, env(safe-area-inset-top))', paddingBottom: 'max(3rem, env(safe-area-inset-bottom))' }}
      data-call-screen={view.kind}
    >
      <div className="flex flex-col items-center gap-3 pt-10">
        <span className="flex h-28 w-28 items-center justify-center rounded-full bg-white/10">
          <PhoneGlyph size={52} />
        </span>
        <h1 className="font-display text-4xl font-semibold">{view.party.name}</h1>
        <p className="text-lg font-bold text-white/70 tabular-nums" data-call-status>
          {status}
        </p>
      </div>
      {view.kind === 'incoming' ? (
        <div className="flex w-full max-w-xs justify-between">
          <button
            type="button"
            onClick={() => phoneCalls.decline()}
            className="pressable flex flex-col items-center gap-2 text-sm font-extrabold"
            aria-label="Decline"
          >
            <span className="flex h-18 w-18 items-center justify-center rounded-full bg-[#e5484d]">
              <PhoneGlyph size={32} down />
            </span>
            Decline
          </button>
          <button
            type="button"
            onClick={() => void phoneCalls.answer()}
            className="pressable flex flex-col items-center gap-2 text-sm font-extrabold"
            aria-label="Answer"
          >
            <span className="flex h-18 w-18 items-center justify-center rounded-full bg-[#30a46c]">
              <PhoneGlyph size={32} />
            </span>
            Answer
          </button>
        </div>
      ) : (
        <div className="flex w-full max-w-xs justify-center gap-12">
          {view.kind === 'active' && (
            <button
              type="button"
              onClick={() => phoneCalls.toggleMute()}
              aria-pressed={view.muted}
              className="pressable flex flex-col items-center gap-2 text-sm font-extrabold"
            >
              <span className={`flex h-18 w-18 items-center justify-center rounded-full ${view.muted ? 'bg-white text-[#1f2a3d]' : 'bg-white/15'}`}>
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                  <rect x="9" y="3" width="6" height="11" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                  {view.muted && <path d="M4 4l16 16" />}
                </svg>
              </span>
              {view.muted ? 'Unmute' : 'Mute'}
            </button>
          )}
          <button
            type="button"
            onClick={() => phoneCalls.hangUp()}
            className="pressable flex flex-col items-center gap-2 text-sm font-extrabold"
            aria-label="Hang up"
          >
            <span className="flex h-18 w-18 items-center justify-center rounded-full bg-[#e5484d]">
              <PhoneGlyph size={32} down />
            </span>
            Hang up
          </button>
        </div>
      )}
    </div>
  )
}
