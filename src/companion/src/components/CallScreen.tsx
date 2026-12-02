import { useEffect, useState, type ReactNode } from 'react'
import { namesList } from '@shared/callRoom'
import type { RoomInfo } from '@shared/calls'
import { phoneCalls, TABLET, usePhoneCall } from '../api/calls'
import { useBackHandler } from '../lib/backButton'
import type { PeerMedia } from '../lib/callPeer'
import type { CallView } from '../lib/callStore'
import { BottomSheet } from './ui'
import { VideoView } from './VideoView'

const mmss = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function PhoneGlyph({ size = 28, down = false }: { size?: number; down?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden style={down ? { transform: 'rotate(135deg)' } : undefined}>
      <path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" />
    </svg>
  )
}

/** A video camera (video calls, v0.8.216); `off` draws a line through it. */
export function CameraGlyph({ size = 28, off = false }: { size?: number; off?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="2.5" y="6" width="13" height="12" rx="2.5" />
      <path d="M15.5 10.5l6-3.5v10l-6-3.5" />
      {off && <path d="M3 3l18 18" />}
    </svg>
  )
}

function FlipGlyph({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9a8 8 0 0 1 14.5-3.5L20 7M20 3v4h-4M20 15a8 8 0 0 1-14.5 3.5L4 17M4 21v-4h4" />
    </svg>
  )
}

function AddPersonGlyph({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="10" cy="8" r="3.5" />
      <path d="M3 20c.7-3.6 3.4-5.6 7-5.6s6.3 2 7 5.6M19 8v6M16 11h6" />
    </svg>
  )
}

function MicGlyph({ size = 30, off = false }: { size?: number; off?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  )
}

/** The header's 🎥 and 📞: call Home (the tablet), video (v0.8.216) or voice (v0.8.214). */
export function CallTabletButton() {
  const kind = usePhoneCall((s) => s.view.kind)
  const cls = 'pressable flex h-11 w-11 items-center justify-center rounded-full text-ink-soft disabled:opacity-40'
  return (
    <>
      <button
        type="button"
        onClick={() => void phoneCalls.call(TABLET, true)}
        disabled={kind !== 'idle'}
        aria-label="Video call Home"
        className={cls}
        data-video-call-tablet
      >
        <CameraGlyph size={24} />
      </button>
      <button type="button" onClick={() => void phoneCalls.call(TABLET)} disabled={kind !== 'idle'} aria-label="Call Home" className={cls} data-call-tablet>
        <PhoneGlyph size={22} />
      </button>
    </>
  )
}

/** `compact` (v0.8.223): a 56 px circle in a 64 px column, so five fit across a 390 px phone */
function RoundButton({
  label,
  bg,
  pressed,
  compact = false,
  onClick,
  children
}: {
  label: string
  bg: string
  pressed?: boolean
  compact?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      className={`pressable flex flex-col items-center text-xs font-extrabold whitespace-nowrap [text-shadow:0_1px_3px_rgba(0,0,0,0.6)] ${compact ? 'w-16 gap-1.5' : 'w-18 gap-2'}`}
    >
      <span className={`flex items-center justify-center rounded-full ${compact ? 'h-14 w-14' : 'h-16 w-16'} ${bg}`}>{children}</span>
      {label}
    </button>
  )
}

/**
 * Full screen while a call rings, connects or is on (v0.8.214); a short line after it ends
 * ("No answer", "Call ended"). Video calls (v0.8.216): the other side's picture fills the
 * screen, ours sits in a corner (or fills it while it rings out), with camera on/off and
 * front/back buttons.
 */
export function CallScreen() {
  const view = usePhoneCall((s) => s.view)
  const ended = usePhoneCall((s) => s.ended)
  const media = usePhoneCall((s) => s.media)
  const room = usePhoneCall((s) => s.room)
  const [adding, setAdding] = useState(false)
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
  const pictures = view.video && view.kind !== 'incoming' ? media : null
  // the big picture: theirs once it's on, ours while it rings out
  const theirs = !!pictures && view.kind === 'active' && pictures.remoteCamera && pictures.remote.getVideoTracks().length > 0
  const ours = pictures?.local && pictures.cameraOn ? pictures.local : null
  const mirror = pictures?.facing === 'user'
  // v0.8.221: a group call (the tablet says who else is on it); v0.8.223: video ones too
  const group = view.kind === 'active' && !!room && room.members.length >= 2
  const canAdd = view.kind === 'active' && !!room && room.addable.length > 0
  if (group && view.kind === 'active' && view.video && room && media) {
    return <GroupVideoScreen view={view} media={media} room={room} now={now} />
  }
  // five buttons (a video call that can grow) need the narrower ones
  const compact = [view.kind === 'active', !!pictures?.local, !!(pictures?.canFlip && pictures.cameraOn), canAdd, true].filter(Boolean).length >= 5
  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col items-center justify-between overflow-hidden bg-[#1f2a3d] px-6 text-white"
      style={{ paddingTop: 'max(4rem, env(safe-area-inset-top))', paddingBottom: 'max(3rem, env(safe-area-inset-bottom))' }}
      data-call-screen={view.kind}
      data-call-video={view.video ? 'on' : undefined}
    >
      {theirs && pictures ? (
        <VideoView stream={pictures.remote} label="Their camera" className="absolute inset-0 h-full w-full" />
      ) : ours && view.kind !== 'active' ? (
        <VideoView stream={ours} mirror={mirror} label="Your camera" className="absolute inset-0 h-full w-full opacity-70" />
      ) : null}
      {view.kind === 'active' && ours && (
        <VideoView
          stream={ours}
          mirror={mirror}
          label="Your camera"
          className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 z-10 aspect-[3/4] w-28 rounded-2xl shadow-float ring-2 ring-white/40"
        />
      )}
      <div className={`relative z-10 flex flex-col items-center gap-3 ${theirs ? '' : 'pt-10'}`}>
        {!theirs && (
          <span className="flex h-28 w-28 items-center justify-center rounded-full bg-white/10">
            {view.video ? <CameraGlyph size={52} /> : <PhoneGlyph size={52} />}
          </span>
        )}
        <h1 className={`font-display font-semibold [text-shadow:0_1px_4px_rgba(0,0,0,0.6)] ${theirs ? 'text-2xl' : 'text-4xl'}`}>
          {group ? 'Group call' : view.party.name}
        </h1>
        <p className="text-lg font-bold text-white/80 tabular-nums [text-shadow:0_1px_3px_rgba(0,0,0,0.6)]" data-call-status>
          {status}
        </p>
        {view.kind === 'incoming' && view.with && view.with.length > 0 && (
          <p className="text-center text-base font-bold" data-call-with>
            with {namesList(view.with)}
          </p>
        )}
        {pictures && view.kind === 'active' && !pictures.remoteCamera && (
          <p className="text-base font-bold text-white/70" data-remote-camera-off>
            {view.party.name}'s camera is off
          </p>
        )}
      </div>
      {group && room && <GroupMembers room={room} />}
      {view.kind === 'incoming' ? (
        <div className="relative z-10 flex w-full max-w-xs justify-between">
          <RoundButton label="Decline" bg="bg-[#e5484d]" onClick={() => phoneCalls.decline()}>
            <PhoneGlyph size={32} down />
          </RoundButton>
          <RoundButton label="Answer" bg="bg-[#30a46c]" onClick={() => void phoneCalls.answer()}>
            {view.video ? <CameraGlyph size={32} /> : <PhoneGlyph size={32} />}
          </RoundButton>
        </div>
      ) : (
        <div className={`relative z-10 flex ${compact ? '-mx-3 w-[calc(100%+1.5rem)] justify-between px-0.5' : 'w-full max-w-sm justify-center gap-3'}`}>
          {view.kind === 'active' && (
            <RoundButton
              label={view.muted ? 'Unmute' : 'Mute'}
              bg={view.muted ? 'bg-white text-[#1f2a3d]' : 'bg-white/20'}
              pressed={view.muted}
              compact={compact}
              onClick={() => phoneCalls.toggleMute()}
            >
              <MicGlyph off={view.muted} />
            </RoundButton>
          )}
          {pictures?.local && <CameraButtons media={pictures} compact={compact} />}
          {canAdd && (
            <RoundButton label="Add" bg="bg-white/20" compact={compact} onClick={() => setAdding(true)}>
              <AddPersonGlyph />
            </RoundButton>
          )}
          {/* in a group call only this phone leaves; the call goes on */}
          <RoundButton label={group ? 'Leave' : 'Hang up'} bg="bg-[#e5484d]" compact={compact} onClick={() => phoneCalls.hangUp()}>
            <PhoneGlyph size={32} down />
          </RoundButton>
        </div>
      )}
      {adding && room && <AddSheet room={room} onClose={() => setAdding(false)} />}
    </div>
  )
}

const MEMBER_COLORS = ['#d95b3a', '#3f8f6a', '#b86b9c', '#4d6fa8', '#b8742c']

/** everyone else on a group call (v0.8.221): Home first; a green ring while they talk */
function GroupMembers({ room }: { room: RoomInfo }) {
  return (
    <div className="relative z-10 grid w-full max-w-sm grid-cols-2 gap-x-4 gap-y-6" data-call-members>
      {room.members.map((m, i) => {
        const ringing = m.state === 'ringing'
        return (
          <div key={m.id} className="flex min-w-0 flex-col items-center gap-2" data-call-member={m.id}>
            <span
              aria-hidden
              className={`flex h-20 w-20 items-center justify-center rounded-full text-3xl font-extrabold ${ringing ? 'border-2 border-dashed border-white/40 text-white/60' : ''}`}
              style={
                ringing
                  ? undefined
                  : { backgroundColor: MEMBER_COLORS[i % MEMBER_COLORS.length], boxShadow: m.talking ? '0 0 0 4px #1f2a3d, 0 0 0 8px #4cc38a' : undefined }
              }
            >
              {m.name.trim().charAt(0).toUpperCase()}
            </span>
            <span className="max-w-full truncate text-base font-extrabold">{m.name}</span>
            <span className="text-xs font-bold text-white/75">
              {ringing ? 'Ringing…' : m.muted ? <span className="text-[#ff9d90]">Muted</span> : m.talking ? <span className="text-[#4cc38a]">Talking</span> : ' '}
            </span>
          </div>
        )
      })}
    </div>
  )
}

/** "Add to the call" (v0.8.221): the tablet rings that phone and connects it to everyone */
function AddSheet({ room, onClose }: { room: RoomInfo; onClose: () => void }) {
  return (
    <BottomSheet onClose={onClose} label="Add to the call">
      <div className="flex flex-col gap-3 text-ink" data-call-add-sheet>
        <div>
          <h2 className="text-xl font-extrabold">Add to the call</h2>
          <p className="text-sm font-bold text-ink-soft">On the call: {namesList(room.members.map((m) => m.name))}</p>
        </div>
        {room.addable.map((p) => (
          <div key={p.id} className="flex min-h-16 items-center gap-3 rounded-2xl bg-panel py-2 pr-2 pl-4">
            <span className="min-w-0 flex-1 truncate text-lg font-extrabold">{p.name}</span>
            <button
              type="button"
              aria-label={`Add ${p.name} to the call`}
              onClick={() => {
                phoneCalls.add(p.id)
                onClose()
              }}
              className="pressable flex min-h-12 items-center gap-2 rounded-full bg-[#2b7a4b] pr-[18px] pl-3.5 text-base font-extrabold text-white"
              data-call-add={p.id}
            >
              <AddPersonGlyph size={22} />
              Add
            </button>
          </div>
        ))}
        {room.addable.length === 0 && <p className="py-3 text-center text-base font-bold text-ink-soft">Everyone is on the call already.</p>}
        <p className="text-xs font-bold text-ink-soft">Home rings them and connects them to everyone.</p>
      </div>
    </BottomSheet>
  )
}

function CameraButtons({ media, compact = false }: { media: PeerMedia; compact?: boolean }) {
  return (
    <>
      <RoundButton
        label={media.cameraOn ? 'Camera off' : 'Camera on'}
        bg={media.cameraOn ? 'bg-white/20' : 'bg-white text-[#1f2a3d]'}
        pressed={!media.cameraOn}
        compact={compact}
        onClick={() => phoneCalls.toggleCamera()}
      >
        <CameraGlyph off={!media.cameraOn} />
      </RoundButton>
      {media.canFlip && media.cameraOn && (
        <RoundButton label="Flip" bg="bg-white/20" compact={compact} onClick={() => void phoneCalls.flipCamera()}>
          <FlipGlyph />
        </RoundButton>
      )}
    </>
  )
}

/**
 * A group video call on the phone (v0.8.223, the user's mockup). The tablet draws everyone else
 * into the one picture it sends (Home big on top, the other phones below, names / Muted / the
 * talking ring included), so this screen shows that picture whole, ours in its corner, and Mute /
 * Camera / Flip / Add / Leave. Who's on it is also listed for screen readers.
 */
function GroupVideoScreen({ view, media, room, now }: { view: Extract<CallView, { kind: 'active' }>; media: PeerMedia; room: RoomInfo; now: number }) {
  const [adding, setAdding] = useState(false)
  const picture = media.remote.getVideoTracks().length > 0 ? media.remote : null
  const ours = media.local && media.cameraOn ? media.local : null
  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col gap-2.5 bg-[#0f0d0a] px-3 text-white"
      style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))', paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
      data-call-screen="active"
      data-call-video="on"
      data-call-group-video
    >
      <div className="flex items-baseline gap-2.5 px-1">
        <h1 className="text-lg font-extrabold">Group call</h1>
        <p className="text-[15px] font-bold text-[#cfc6b6] tabular-nums" data-call-status>
          {mmss(now - view.since)}
        </p>
      </div>
      <ul className="sr-only" data-call-members>
        {room.members.map((m) => (
          <li key={m.id} data-call-member={m.id}>
            {m.name}
            {m.state === 'ringing' ? ', ringing' : m.muted ? ', muted' : m.talking ? ', talking' : ''}
          </li>
        ))}
      </ul>
      <div className="relative min-h-0 flex-1">
        {picture && <VideoView stream={picture} label="Everyone on the call" className="absolute inset-0 h-full w-full !bg-transparent !object-contain" />}
        {ours && (
          <VideoView
            stream={ours}
            mirror={media.facing === 'user'}
            label="Your camera"
            className="absolute top-2.5 right-2.5 z-10 aspect-[3/4] w-[92px] rounded-[14px] shadow-float ring-2 ring-white/60"
          />
        )}
      </div>
      <div className="flex justify-evenly px-0.5 pt-1.5">
        <RoundButton
          label={view.muted ? 'Unmute' : 'Mute'}
          bg={view.muted ? 'bg-white text-[#1f2a3d]' : 'bg-white/20'}
          pressed={view.muted}
          compact
          onClick={() => phoneCalls.toggleMute()}
        >
          <MicGlyph size={26} off={view.muted} />
        </RoundButton>
        {media.local && <CameraButtons media={media} compact />}
        {room.addable.length > 0 && (
          <RoundButton label="Add" bg="bg-white/20" compact onClick={() => setAdding(true)}>
            <AddPersonGlyph size={26} />
          </RoundButton>
        )}
        <RoundButton label="Leave" bg="bg-[#e5484d]" compact onClick={() => phoneCalls.hangUp()}>
          <PhoneGlyph size={28} down />
        </RoundButton>
      </div>
      {adding && <AddSheet room={room} onClose={() => setAdding(false)} />}
    </div>
  )
}
