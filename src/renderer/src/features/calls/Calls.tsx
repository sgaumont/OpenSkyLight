import { useEffect, useState } from 'react'
import { useStore } from 'zustand'
import { useQuery } from '@tanstack/react-query'
import { MAX_ROOM_PHONES, type CallPhone, type CallSignal } from '@shared/calls'
import { addablePhones, namesList } from '@shared/callRoom'
import { ipcInvoke } from '../../api/client'
import { Dialog } from '../../components/ui'
// the call logic and media are shared with the phone app (one copy, in the companion's lib)
import type { CallController, CallState } from '../../../../companion/src/lib/callStore'
import type { PeerMedia } from '../../../../companion/src/lib/callPeer'
import { setCallQualitySink } from '../../../../companion/src/lib/callStats'
import { VideoView } from '../../../../companion/src/components/VideoView'
import { createRoom, type RoomState } from './room'

/**
 * The tablet's calls (v0.8.214; v0.8.221 group calls): signals go through main's call hub, one leg
 * per phone (see room.ts).
 */
export const tabletRoom = createRoom()

// call quality (v0.8.217): this end's report and the phone's (sent over the call) go to main, which
// keeps the last few for GET /api/call-quality
setCallQualitySink((q, from) => {
  ipcInvoke('call:quality', { ...q, side: from === 'here' ? 'tablet' : 'phone' }).catch(() => undefined)
})

const useRoom = <T,>(pick: (s: RoomState) => T): T => useStore(tabletRoom.store, pick)

const mmss = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** the clock while a call is on (re-renders twice a second) */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [on])
  return now
}

function PhoneGlyph({ size = 28, down = false }: { size?: number; down?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden style={down ? { transform: 'rotate(135deg)' } : undefined}>
      <path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" />
    </svg>
  )
}

function AddPersonGlyph({ size = 38 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="10" cy="8" r="3.5" />
      <path d="M3 20c.7-3.6 3.4-5.6 7-5.6s6.3 2 7 5.6M19 8v6M16 11h6" />
    </svg>
  )
}

/**
 * The call pop-up (v0.8.214): over every screen, the screensaver and the sleep screen (z-[95]),
 * while a call rings, connects or is on; then a short "No answer" / "Call ended" line. One phone:
 * the one-to-one screens; two or more (v0.8.221): the group screen.
 */
export function CallOverlay() {
  const legs = useRoom((s) => s.legs)
  const ended = useRoom((s) => s.ended)
  // signals from phones, relayed by main
  useEffect(
    () =>
      window.osl.on('push:call', (d) => {
        const { signal, phone } = d as { signal: CallSignal; phone: CallPhone }
        void tabletRoom.receive(signal, phone)
      }),
    []
  )
  useEffect(() => {
    if (!ended) return
    const t = setTimeout(() => tabletRoom.clearEnded(), 5_000)
    return () => clearTimeout(t)
  }, [ended])

  if (legs.length === 0) {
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
  if (legs.length === 1) {
    const ctl = tabletRoom.controllerFor(legs[0].phone.id)
    return ctl ? <SingleCall key={legs[0].phone.id} ctl={ctl} /> : null
  }
  return <GroupCall />
}

/** A call with one phone: the same screens as before group calls. */
function SingleCall({ ctl }: { ctl: CallController }) {
  const view = useStore(ctl.store, (s) => s.view)
  const media = useStore(ctl.store, (s) => s.media)
  const video = useRoom((s) => s.video)
  const phones = useRoom((s) => s.phones)
  const [adding, setAdding] = useState(false)
  const now = useNow(view.kind === 'active')
  if (view.kind === 'idle') return null

  const status =
    view.kind === 'incoming'
      ? view.video
        ? 'is video calling…'
        : 'is calling…'
      : view.kind === 'outgoing'
        ? view.video
          ? 'Video calling…'
          : 'Calling…'
        : view.kind === 'connecting'
          ? 'Connecting…'
          : mmss(now - view.since)
  // a video call that's past ringing here: the whole screen (v0.8.216)
  if (view.video && view.kind !== 'incoming' && media) return <VideoCall ctl={ctl} view={view} media={media} status={status} />
  // v0.8.221: a voice call can grow into a group call (group video comes later)
  const canAdd = view.kind === 'active' && !video && addablePhones([{ id: view.party.id, name: view.party.name, state: 'on', muted: false }], phones).length > 0
  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 backdrop-blur-sm" data-call-overlay={view.kind}>
      <div className="flex w-[560px] flex-col items-center gap-8 rounded-[32px] bg-[#1f2a3d] px-10 pt-12 pb-10 text-white shadow-float">
        <span className="flex h-28 w-28 items-center justify-center rounded-full bg-white/10">
          {view.video ? <CameraGlyph size={60} /> : <PhoneGlyph size={56} />}
        </span>
        <div className="flex flex-col items-center gap-2">
          <h1 className="font-display text-5xl font-semibold">{view.party.name}</h1>
          <p className="text-2xl font-bold text-white/70 tabular-nums" data-call-status>
            {status}
          </p>
        </div>
        {view.kind === 'incoming' ? (
          <div className="flex w-full justify-around">
            <RoundButton label="Decline" color="#e5484d" onClick={() => tabletRoom.decline()}>
              <PhoneGlyph size={40} down />
            </RoundButton>
            <RoundButton label="Answer" color="#30a46c" onClick={() => tabletRoom.answer()}>
              {view.video ? <CameraGlyph size={44} /> : <PhoneGlyph size={40} />}
            </RoundButton>
          </div>
        ) : (
          <div className="flex w-full justify-center gap-12">
            {view.kind === 'active' && (
              <RoundButton
                label={view.muted ? 'Unmute' : 'Mute'}
                color={view.muted ? '#ffffff' : 'rgba(255,255,255,0.15)'}
                dark={view.muted}
                pressed={view.muted}
                onClick={() => tabletRoom.toggleMute()}
              >
                <MicGlyph off={view.muted} />
              </RoundButton>
            )}
            {canAdd && (
              <RoundButton label="Add someone" color="rgba(255,255,255,0.15)" onClick={() => setAdding(true)}>
                <AddPersonGlyph />
              </RoundButton>
            )}
            <RoundButton label="Hang up" color="#e5484d" onClick={() => tabletRoom.hangUpAll()}>
              <PhoneGlyph size={40} down />
            </RoundButton>
          </div>
        )}
      </div>
      {adding && <AddSheet onClose={() => setAdding(false)} />}
    </div>
  )
}

/**
 * A video call on the tablet (v0.8.216): the phone's picture fills the screen (whole, not
 * cropped: phones send it upright), ours in the corner; Mute / Camera / Flip / Hang up along the
 * bottom. While it rings out, our own picture is the background.
 */
function VideoCall({
  ctl,
  view,
  media,
  status
}: {
  ctl: CallController
  view: Exclude<CallState['view'], { kind: 'idle' }>
  media: PeerMedia
  status: string
}) {
  const theirs = view.kind === 'active' && media.remoteCamera && media.remote.getVideoTracks().length > 0
  const ours = media.local && media.cameraOn ? media.local : null
  const muted = view.kind === 'active' && view.muted
  return (
    <div className="fixed inset-0 z-[95] overflow-hidden bg-[#10161f] text-white" data-call-overlay={view.kind} data-call-video="on">
      {theirs ? (
        <VideoView stream={media.remote} label="Their camera" className="absolute inset-0 h-full w-full !object-contain" />
      ) : ours && view.kind !== 'active' ? (
        <VideoView stream={ours} mirror={media.facing === 'user'} label="Your camera" className="absolute inset-0 h-full w-full opacity-60" />
      ) : null}
      {view.kind === 'active' && ours && (
        <VideoView
          stream={ours}
          mirror={media.facing === 'user'}
          label="Your camera"
          className="absolute top-6 right-6 aspect-video w-72 rounded-3xl shadow-float ring-2 ring-white/40"
        />
      )}
      <div className={`absolute inset-x-0 top-0 flex flex-col items-center gap-2 ${theirs ? 'pt-6' : 'pt-36'}`}>
        {!theirs && (
          <span className="mb-4 flex h-28 w-28 items-center justify-center rounded-full bg-white/10">
            <CameraGlyph size={60} />
          </span>
        )}
        <h1 className={`font-display font-semibold [text-shadow:0_2px_6px_rgba(0,0,0,0.7)] ${theirs ? 'text-3xl' : 'text-5xl'}`}>{view.party.name}</h1>
        <p className="text-2xl font-bold text-white/80 tabular-nums [text-shadow:0_2px_6px_rgba(0,0,0,0.7)]" data-call-status>
          {status}
        </p>
        {view.kind === 'active' && !media.remoteCamera && (
          <p className="text-xl font-bold text-white/70" data-remote-camera-off>
            {view.party.name}'s camera is off
          </p>
        )}
      </div>
      <div className="absolute inset-x-0 bottom-0 flex justify-center gap-14 bg-gradient-to-t from-black/60 to-transparent pt-16 pb-10">
        {view.kind === 'active' && (
          <RoundButton
            label={muted ? 'Unmute' : 'Mute'}
            color={muted ? '#ffffff' : 'rgba(255,255,255,0.2)'}
            dark={muted}
            pressed={muted}
            onClick={() => tabletRoom.toggleMute()}
          >
            <MicGlyph off={muted} />
          </RoundButton>
        )}
        {media.local && (
          <RoundButton
            label={media.cameraOn ? 'Camera off' : 'Camera on'}
            color={media.cameraOn ? 'rgba(255,255,255,0.2)' : '#ffffff'}
            dark={!media.cameraOn}
            pressed={!media.cameraOn}
            onClick={() => ctl.toggleCamera()}
          >
            <CameraGlyph size={40} off={!media.cameraOn} />
          </RoundButton>
        )}
        {media.local && media.canFlip && media.cameraOn && (
          <RoundButton label="Flip" color="rgba(255,255,255,0.2)" onClick={() => void ctl.flipCamera()}>
            <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M4 9a8 8 0 0 1 14.5-3.5L20 7M20 3v4h-4M20 15a8 8 0 0 1-14.5 3.5L4 17M4 21v-4h4" />
            </svg>
          </RoundButton>
        )}
        <RoundButton label="Hang up" color="#e5484d" onClick={() => tabletRoom.hangUpAll()}>
          <PhoneGlyph size={40} down />
        </RoundButton>
      </div>
    </div>
  )
}

/** a member's circle colour on the group screens, by their place in the call */
const MEMBER_COLORS = ['#3f8f6a', '#b86b9c', '#4d6fa8', '#b8742c']

/**
 * A group call on the tablet (v0.8.221, voice): a big circle per phone (a green ring while they
 * talk; Muted / Ringing… under the name), Mute, Add someone, End for all (the tablet connects
 * everyone, so its End ends the call for every phone).
 */
function GroupCall() {
  const legs = useRoom((s) => s.legs)
  const muted = useRoom((s) => s.muted)
  const talking = useRoom((s) => s.talking)
  const since = useRoom((s) => s.since)
  const notice = useRoom((s) => s.notice)
  const phones = useRoom((s) => s.phones)
  const [adding, setAdding] = useState(false)
  const now = useNow(true)
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => tabletRoom.clearNotice(), 4_000)
    return () => clearTimeout(t)
  }, [notice])
  const canAdd =
    addablePhones(
      legs.map((l) => ({ id: l.phone.id, name: l.phone.name, state: 'on', muted: false })),
      phones
    ).length > 0
  return (
    <div className="fixed inset-0 z-[95] flex flex-col bg-[#1f2a3d] px-8 pt-6 pb-8 text-white" data-call-overlay="group" data-call-group={legs.length}>
      <div className="flex items-baseline gap-4">
        <span className="font-display text-3xl font-semibold">Group call</span>
        <span className="text-2xl font-bold text-white/75 tabular-nums" data-call-status>
          {since ? mmss(now - since) : 'Calling…'}
        </span>
      </div>
      <div className="flex flex-1 flex-wrap content-center items-center justify-center gap-x-16 gap-y-10">
        {legs.map((l, i) => {
          const ringing = l.kind === 'outgoing' || l.kind === 'incoming'
          const isTalking = l.kind === 'active' && talking.includes(l.phone.id)
          return (
            <div key={l.phone.id} className="flex w-56 flex-col items-center gap-4" data-call-member={l.phone.id} data-member-state={ringing ? 'ringing' : l.kind}>
              <span
                aria-hidden
                className={`flex h-40 w-40 items-center justify-center rounded-full text-7xl font-extrabold ${ringing ? 'border-[3px] border-dashed border-white/40 text-white/60' : ''}`}
                style={
                  ringing
                    ? undefined
                    : { backgroundColor: MEMBER_COLORS[i % MEMBER_COLORS.length], boxShadow: isTalking ? '0 0 0 8px #1f2a3d, 0 0 0 14px #4cc38a' : undefined }
                }
              >
                {l.phone.name.trim().charAt(0).toUpperCase()}
              </span>
              <span className="max-w-full truncate text-3xl font-extrabold">{l.phone.name}</span>
              <span className="flex items-center gap-2 text-lg font-bold text-white/75">
                {ringing ? (
                  <>
                    Ringing…
                    <button type="button" className="pressable rounded-full border-2 border-white/30 px-4 py-1 text-base font-extrabold" onClick={() => tabletRoom.drop(l.phone.id)}>
                      Stop
                    </button>
                  </>
                ) : l.kind === 'connecting' ? (
                  'Connecting…'
                ) : l.muted ? (
                  <span className="flex items-center gap-1.5 text-[#ff9d90]">
                    <MicGlyph off size={20} /> Muted
                  </span>
                ) : isTalking ? (
                  <span className="text-[#4cc38a]">Talking</span>
                ) : (
                  <span className="opacity-0">·</span>
                )}
              </span>
            </div>
          )
        })}
      </div>
      {notice && (
        <p className="mb-4 self-center rounded-2xl bg-white/10 px-5 py-2 text-xl font-bold" role="status" data-call-notice>
          {notice.text}
        </p>
      )}
      <div className="flex justify-center gap-12">
        <RoundButton
          label={muted ? 'Unmute' : 'Mute'}
          color={muted ? '#ffffff' : 'rgba(255,255,255,0.15)'}
          dark={muted}
          pressed={muted}
          onClick={() => tabletRoom.toggleMute()}
        >
          <MicGlyph off={muted} />
        </RoundButton>
        {canAdd && (
          <RoundButton label="Add someone" color="rgba(255,255,255,0.15)" onClick={() => setAdding(true)}>
            <AddPersonGlyph />
          </RoundButton>
        )}
        <RoundButton label="End for all" color="#e5484d" onClick={() => tabletRoom.hangUpAll()}>
          <PhoneGlyph size={40} down />
        </RoundButton>
      </div>
      {adding && <AddSheet onClose={() => setAdding(false)} />}
    </div>
  )
}

/** "Add to the call" (v0.8.221): the phones not on it yet; each joins the way the call is (voice). */
function AddSheet({ onClose }: { onClose: () => void }) {
  const legs = useRoom((s) => s.legs)
  const phones = useRoom((s) => s.phones)
  const addable = addablePhones(
    legs.map((l) => ({ id: l.phone.id, name: l.phone.name, state: 'on', muted: false })),
    phones
  )
  return (
    <Dialog open onClose={onClose} title="Add to the call">
      <p className="-mt-2 mb-4 text-lg font-bold text-ink-soft">On the call: {namesList(legs.map((l) => l.phone.name))}</p>
      <div className="flex flex-col gap-3" data-call-add-sheet>
        {addable.length === 0 && <p className="py-4 text-center text-xl font-bold text-ink-soft">Everyone is on the call already.</p>}
        {addable.map((p) => (
          <div key={p.id} className="flex min-h-[92px] items-center gap-4 rounded-[18px] bg-panel py-2.5 pr-3.5 pl-6">
            <span className="min-w-0 flex-1 truncate text-[26px] font-extrabold">{p.name}</span>
            <button
              type="button"
              aria-label={`Add ${p.name} to the call`}
              onClick={() => {
                tabletRoom.add(p)
                onClose()
              }}
              className="pressable flex min-h-[72px] items-center gap-2.5 rounded-full bg-[#2b7a4b] pr-7 pl-5 text-[22px] font-extrabold text-white"
              data-call-add={p.id}
            >
              <AddPersonGlyph size={30} />
              Add
            </button>
          </div>
        ))}
      </div>
    </Dialog>
  )
}

function MicGlyph({ off = false, size = 38 }: { off?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  )
}

function CameraGlyph({ size = 28, off = false }: { size?: number; off?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="2.5" y="6" width="13" height="12" rx="2.5" />
      <path d="M15.5 10.5l6-3.5v10l-6-3.5" />
      {off && <path d="M3 3l18 18" />}
    </svg>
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

/** a round 72 px call button in the picker (mockup: name · camera · phone) */
function PickButton({ label, onClick, data, children }: { label: string; onClick: () => void; data: Record<string, string>; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="pressable flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-full bg-[#2b7a4b] text-white"
      {...data}
    >
      {children}
    </button>
  )
}

function Tick({ on, label, onClick, disabled }: { on: boolean; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={`pressable flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40 ${
        on ? 'bg-[#2b7a4b] text-white' : 'border-[3px] border-ink-faint bg-card'
      }`}
    >
      {on && (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      )}
    </button>
  )
}

/**
 * "📞 Call a phone" (Chat screen). v0.8.221 (the user's mockup): each phone is a row — tick box,
 * name, then 🎥 video and 📞 voice for just that phone; "Everyone" calls every phone at once; tick
 * two or more and a bar calls them together (group calls are voice for now).
 */
export function CallPhoneButton() {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const busy = useRoom((s) => s.legs.length > 0)
  const { data: phones = [] } = useQuery({
    queryKey: ['callPhones'],
    queryFn: () => ipcInvoke('call:phones', undefined),
    enabled: open,
    refetchInterval: open ? 2_000 : false
  })
  const close = (): void => {
    setOpen(false)
    setPicked([])
  }
  const start = (list: CallPhone[], video = false): void => {
    close()
    tabletRoom.call(
      list.map((p) => ({ id: p.id, name: p.name })),
      video
    )
  }
  const pickedPhones = phones.filter((p) => picked.includes(p.id))
  const toggle = (id: string): void => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]))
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
      <Dialog open={open} onClose={close} title="Call a phone">
        {phones.length > 1 && (
          <p className="-mt-2 mb-4 text-lg font-bold text-ink-soft">
            {picked.length ? `${picked.length} picked · tap a name again to untick it` : 'Tick names to call several at once'}
          </p>
        )}
        <div className="flex flex-col gap-3" data-call-picker>
          {phones.length === 0 && (
            <p className="py-4 text-center text-xl font-bold text-ink-soft">
              No phones yet. Open Family Skyview on a phone once and it shows up here.
            </p>
          )}
          {phones.length > 1 && picked.length === 0 && (
            <div className="flex min-h-[92px] items-center gap-4 rounded-[18px] bg-sun-soft py-2.5 pr-3.5 pl-4" data-call-everyone>
              <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-sun text-ink">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="9" cy="8" r="3.2" />
                  <path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
                  <circle cx="17" cy="9" r="2.5" />
                  <path d="M16.5 13.6c2.4.3 4 1.9 4.5 4.4" />
                </svg>
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[26px] font-extrabold">Everyone</span>
                <span className="truncate text-lg font-bold text-ink-soft">{namesList(phones.slice(0, MAX_ROOM_PHONES).map((p) => p.name))}</span>
              </span>
              <PickButton label="Call everyone" onClick={() => start(phones.slice(0, MAX_ROOM_PHONES))} data={{ 'data-call-everyone-voice': '' }}>
                <PhoneGlyph size={32} />
              </PickButton>
            </div>
          )}
          {phones.map((p) => {
            const on = picked.includes(p.id)
            return (
              <div
                key={p.id}
                className={`flex min-h-[92px] items-center gap-4 rounded-[18px] border-2 py-2.5 pr-3.5 pl-4 ${on ? 'border-[#2b7a4b] bg-[#2b7a4b]/15' : 'border-transparent bg-panel'}`}
                data-call-row={p.id}
              >
                {phones.length > 1 && (
                  <Tick on={on} label={`Pick ${p.name}`} onClick={() => toggle(p.id)} disabled={!on && picked.length >= MAX_ROOM_PHONES} />
                )}
                <span className="min-w-0 flex-1 truncate text-[26px] font-extrabold">{p.name}</span>
                {picked.length === 0 && (
                  <>
                    <PickButton label={`Video call ${p.name}`} onClick={() => start([p], true)} data={{ 'data-call-video-phone': p.id }}>
                      <CameraGlyph size={34} />
                    </PickButton>
                    <PickButton label={`Call ${p.name}`} onClick={() => start([p])} data={{ 'data-call-phone': p.id }}>
                      <PhoneGlyph size={32} />
                    </PickButton>
                  </>
                )}
              </div>
            )
          })}
        </div>
        {picked.length > 0 && (
          <div className="mt-4 flex items-center gap-3 border-t border-line pt-4" data-call-picked-bar>
            <span className="min-w-0 flex-1 truncate text-[22px] font-extrabold">Call {namesList(pickedPhones.map((p) => p.name))}</span>
            {pickedPhones.length === 1 && (
              <button
                type="button"
                onClick={() => start(pickedPhones, true)}
                className="pressable flex min-h-[72px] items-center gap-2.5 rounded-full bg-[#2b7a4b] pr-6 pl-5 text-[22px] font-extrabold text-white"
                data-call-picked-video
              >
                <CameraGlyph size={30} />
                Video
              </button>
            )}
            <button
              type="button"
              onClick={() => start(pickedPhones)}
              className="pressable flex min-h-[72px] items-center gap-2.5 rounded-full bg-[#2b7a4b] pr-6 pl-5 text-[22px] font-extrabold text-white"
              data-call-picked-voice
            >
              <PhoneGlyph size={28} />
              Voice
            </button>
          </div>
        )}
      </Dialog>
    </>
  )
}
