import { useEffect, useState } from 'react'
import { useStore } from 'zustand'
import { useQuery } from '@tanstack/react-query'
import type { CallPhone, CallSignal } from '@shared/calls'
import { ipcInvoke } from '../../api/client'
import { Dialog } from '../../components/ui'
import { startCallRing, stopCallRing } from '../../lib/alarm'
// the call logic and audio are shared with the phone app (one copy, in the companion's lib)
import { createCallStore, type CallState } from '../../../../companion/src/lib/callStore'

/** The tablet's side of calls (v0.8.214): signals go through main's call hub to one phone. */
export const tabletCalls = createCallStore({
  send: (to, signal) => ipcInvoke('call:send', { to, signal }),
  ring: { start: startCallRing, stop: stopCallRing }
})

const useCall = <T,>(pick: (s: CallState) => T): T => useStore(tabletCalls.store, pick)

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

/**
 * The call pop-up (v0.8.214): over every screen, the screensaver and the sleep screen (z-[95]),
 * while a call rings, connects or is on; then a short "No answer" / "Call ended" line.
 */
export function CallOverlay() {
  const view = useCall((s) => s.view)
  const ended = useCall((s) => s.ended)
  const [now, setNow] = useState(() => Date.now())
  // signals from phones, relayed by main
  useEffect(
    () =>
      window.osl.on('push:call', (d) => {
        const { signal, phone } = d as { signal: CallSignal; phone: CallPhone }
        void tabletCalls.receive(signal, phone)
      }),
    []
  )
  useEffect(() => {
    if (view.kind !== 'active') return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [view.kind])
  useEffect(() => {
    if (!ended) return
    const t = setTimeout(() => tabletCalls.clearEnded(), 5_000)
    return () => clearTimeout(t)
  }, [ended])

  if (view.kind === 'idle') {
    return ended ? (
      <div
        className="fixed top-28 left-1/2 z-[95] -translate-x-1/2 rounded-2xl bg-ink px-6 py-4 text-2xl font-extrabold text-paper shadow-float"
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
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 backdrop-blur-sm" data-call-overlay={view.kind}>
      <div className="flex w-[560px] flex-col items-center gap-8 rounded-[32px] bg-[#1f2a3d] px-10 pt-12 pb-10 text-white shadow-float">
        <span className="flex h-28 w-28 items-center justify-center rounded-full bg-white/10">
          <PhoneGlyph size={56} />
        </span>
        <div className="flex flex-col items-center gap-2">
          <h1 className="font-display text-5xl font-semibold">{view.party.name}</h1>
          <p className="text-2xl font-bold text-white/70 tabular-nums" data-call-status>
            {status}
          </p>
        </div>
        {view.kind === 'incoming' ? (
          <div className="flex w-full justify-around">
            <RoundButton label="Decline" color="#e5484d" onClick={() => tabletCalls.decline()}>
              <PhoneGlyph size={40} down />
            </RoundButton>
            <RoundButton label="Answer" color="#30a46c" onClick={() => void tabletCalls.answer()}>
              <PhoneGlyph size={40} />
            </RoundButton>
          </div>
        ) : (
          <div className="flex w-full justify-center gap-16">
            {view.kind === 'active' && (
              <RoundButton
                label={view.muted ? 'Unmute' : 'Mute'}
                color={view.muted ? '#ffffff' : 'rgba(255,255,255,0.15)'}
                dark={view.muted}
                pressed={view.muted}
                onClick={() => tabletCalls.toggleMute()}
              >
                <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                  <rect x="9" y="3" width="6" height="11" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                  {view.muted && <path d="M4 4l16 16" />}
                </svg>
              </RoundButton>
            )}
            <RoundButton label="Hang up" color="#e5484d" onClick={() => tabletCalls.hangUp()}>
              <PhoneGlyph size={40} down />
            </RoundButton>
          </div>
        )}
      </div>
    </div>
  )
}

function RoundButton({
  label,
  color,
  dark = false,
  pressed,
  onClick,
  children
}: {
  label: string
  color: string
  dark?: boolean
  pressed?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button type="button" onClick={onClick} aria-label={label} aria-pressed={pressed} className="pressable flex flex-col items-center gap-3 text-xl font-extrabold">
      <span className={`flex h-24 w-24 items-center justify-center rounded-full ${dark ? 'text-[#1f2a3d]' : 'text-white'}`} style={{ backgroundColor: color }}>
        {children}
      </span>
      {label}
    </button>
  )
}

/** "📞 Call a phone" (Chat screen): pick one of the phones with Family Skyview open. */
export function CallPhoneButton() {
  const [open, setOpen] = useState(false)
  const busy = useCall((s) => s.view.kind !== 'idle')
  const { data: phones = [] } = useQuery({
    queryKey: ['callPhones'],
    queryFn: () => ipcInvoke('call:phones', undefined),
    enabled: open,
    refetchInterval: open ? 2_000 : false
  })
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={busy}
        className="pressable flex min-h-14 items-center gap-3 rounded-2xl bg-card px-5 text-xl font-extrabold text-ink shadow-card disabled:opacity-50"
        data-call-phone-button
      >
        <span className="text-ember">
          <PhoneGlyph size={26} />
        </span>
        Call a phone
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Call a phone">
        <div className="flex flex-col gap-3" data-call-picker>
          {phones.length === 0 && (
            <p className="py-4 text-center text-xl font-bold text-ink-soft">
              No phones yet. Open Family Skyview on a phone once and it shows up here.
            </p>
          )}
          {phones.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setOpen(false)
                void tabletCalls.call({ id: p.id, name: p.name })
              }}
              className="pressable flex min-h-16 items-center gap-4 rounded-2xl bg-panel px-5 text-left text-2xl font-extrabold"
              data-call-phone={p.id}
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#30a46c] text-white">
                <PhoneGlyph size={24} />
              </span>
              <span className="flex flex-col">
                {p.name}
                {/* v0.8.215: a closed app still rings (Firebase), over the lock screen */}
                {!p.online && <span className="text-lg font-bold text-ink-soft">App closed · it will still ring</span>}
              </span>
            </button>
          ))}
        </div>
      </Dialog>
    </>
  )
}
