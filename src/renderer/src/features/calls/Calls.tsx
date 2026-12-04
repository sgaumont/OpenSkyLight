import { useEffect, useState } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { useQuery } from '@tanstack/react-query'
import { HOME_MEMBER_ID, isCallsOnly, MAX_ROOM_PHONES, type CallPhone, type CallSignal } from '@shared/calls'
import { addablePhones, namesList } from '@shared/callRoom'
import { ipcInvoke } from '../../api/client'
import { Dialog } from '../../components/ui'
// the call logic and media are shared with the phone app (one copy, in the companion's lib)
import type { CallController, CallState } from '../../../../companion/src/lib/callStore'
import { setAutoGain, type PeerMedia } from '../../../../companion/src/lib/callPeer'
import { setCallQualitySink } from '../../../../companion/src/lib/callStats'
import { micIsNoisy } from '@shared/callQuality'
import { keepMicWarm } from './micWarmer'
import { VideoView } from '../../../../companion/src/components/VideoView'
import { createRoom, type RoomLegView, type RoomState } from './room'

/**
 * The tablet's calls (v0.8.214; v0.8.221 group calls): signals go through main's call hub, one leg
 * per phone (see room.ts).
 */
export const tabletRoom = createRoom()

// call quality (v0.8.217): this end's report and the phone's (sent over the call) go to main, which
// keeps the last few for GET /api/call-quality
// v0.8.238: no automatic gain on the tablet's mic (its level is set in Windows); see callPeer.ts setAutoGain
setAutoGain(false)
// v0.8.240: the mic stays switched on, so calls never catch the Surface's 20 s switch-on swing (micWarmer.ts)
keepMicWarm()

// v0.8.237: the tablet's own report (every 10 s) also says whether its mic is sending constant noise
const micNoise = createStore<{ noisy: boolean; dismissed: boolean }>(() => ({ noisy: false, dismissed: false }))
setCallQualitySink((q, from) => {
  ipcInvoke('call:quality', { ...q, side: from === 'here' ? 'tablet' : 'phone' }).catch(() => undefined)
  if (from === 'here' && !q.final) micNoise.setState({ noisy: micIsNoisy(q) })
})

/**
 * The tablet's mic is sending constant noise (v0.8.237): the phone hears static that turning its
 * volume down doesn't fix. Says where the fix is; goes away once the mic quiets down, or for the rest of
 * the call when tapped.
 */
function MicNoiseWarning() {
  const show = useStore(micNoise, (s) => s.noisy && !s.dismissed)
  if (!show) return null
  return (
    <button
      type="button"
      className="fixed top-4 left-1/2 z-[96] max-w-[90vw] -translate-x-1/2 rounded-2xl bg-[#ffcc66] px-6 py-3 text-center text-xl font-bold text-black shadow-float"
      role="alert"
      data-mic-noise
      onClick={() => micNoise.setState({ dismissed: true })}
    >
      The tablet's microphone is picking up a lot of noise.
      <span className="block text-base font-semibold">Turn its level down: Windows Settings → Sound → Input → Input volume.</span>
      <span className="block text-sm font-medium opacity-70">Tap to hide</span>
    </button>
  )
}

const useRoom = <T,>(pick: (s: RoomState) => T): T => useStore(tabletRoom.store, pick)

/** a call store that never has anything (a hook needs some store while there's no leg) */
const EMPTY_CALL = createStore<CallState>(() => ({ view: { kind: 'idle' }, ended: null, media: null, room: null }))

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
 * the one-to-one screens; two or more (v0.8.221): the group screen (v0.8.223: a grid of
 * pictures on a video call).
 */
export function CallOverlay() {
  const legs = useRoom((s) => s.legs)
  const ended = useRoom((s) => s.ended)
  const video = useRoom((s) => s.video)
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
  // the next call starts without the last one's warning
  useEffect(() => {
    if (legs.length === 0) micNoise.setState({ noisy: false, dismissed: false })
  }, [legs.length])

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
    return ctl ? (
      <>
        <SingleCall key={legs[0].phone.id} ctl={ctl} />
        <MicNoiseWarning />
      </>
    ) : null
  }
  return (
    <>
      {video ? <GroupVideoCall /> : <GroupCall />}
      <MicNoiseWarning />
    </>
  )
}

/** A call with one phone: the same screens as before group calls. */
function SingleCall({ ctl }: { ctl: CallController }) {
  const view = useStore(ctl.store, (s) => s.view)
  const media = useStore(ctl.store, (s) => s.media)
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
  // v0.8.221: a call can grow into a group call (v0.8.223: video ones too, in VideoCall)
  const canAdd = view.kind === 'active' && addablePhones([{ id: view.party.id, name: view.party.name, state: 'on', muted: false }], phones).length > 0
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
  const phones = useRoom((s) => s.phones)
  const [adding, setAdding] = useState(false)
  const theirs = view.kind === 'active' && media.remoteCamera && media.remote.getVideoTracks().length > 0
  const ours = media.local && media.cameraOn ? media.local : null
  const muted = view.kind === 'active' && view.muted
  // v0.8.223: a video call grows into a group video call
  const canAdd = view.kind === 'active' && addablePhones([{ id: view.party.id, name: view.party.name, state: 'on', muted: false }], phones).length > 0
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
            onClick={() => tabletRoom.toggleCamera()}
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
        {canAdd && (
          <RoundButton label="Add someone" color="rgba(255,255,255,0.2)" onClick={() => setAdding(true)}>
            <AddPersonGlyph />
          </RoundButton>
        )}
        <RoundButton label="Hang up" color="#e5484d" onClick={() => tabletRoom.hangUpAll()}>
          <PhoneGlyph size={40} down />
        </RoundButton>
      </div>
      {adding && <AddSheet onClose={() => setAdding(false)} />}
    </div>
  )
}

/** a phone's tile in the tablet's group video grid (v0.8.223): its picture, or why there isn't one */
function PhoneTile({
  leg,
  ctl,
  color,
  talking,
  place
}: {
  leg: RoomLegView
  ctl: CallController
  color: string
  talking: boolean
  place: React.CSSProperties
}) {
  const media = useStore(ctl.store, (s) => s.media)
  const ringing = leg.kind === 'outgoing' || leg.kind === 'incoming'
  const picture = leg.kind === 'active' && !!media?.remoteCamera && media.remote.getVideoTracks().length > 0 ? media.remote : null
  return (
    <figure
      className={`relative m-0 flex min-h-0 flex-col items-center justify-center gap-3 overflow-hidden rounded-3xl ${
        ringing ? 'border-2 border-dashed border-[#5a5045] bg-[#1c1813]' : 'bg-[#262019]'
      }`}
      style={{ ...place, ...(talking && !ringing ? { boxShadow: 'inset 0 0 0 4px #4cc38a' } : {}) }}
      data-call-member={leg.phone.id}
      data-member-state={ringing ? 'ringing' : leg.kind}
    >
      {picture ? (
        <VideoView stream={picture} label={`${leg.phone.name}'s camera`} className="absolute inset-0 h-full w-full !object-contain" />
      ) : (
        <>
          <span
            aria-hidden
            className={`flex h-28 w-28 items-center justify-center rounded-full text-5xl font-extrabold ${ringing ? 'opacity-70' : ''}`}
            style={{ backgroundColor: color }}
          >
            {leg.phone.name.trim().charAt(0).toUpperCase()}
          </span>
          {ringing ? (
            <>
              <span className="text-[22px] font-extrabold">Ringing {leg.phone.name}…</span>
              <button
                type="button"
                className="pressable min-h-12 rounded-full border-2 border-[#5a5045] px-5 text-lg font-extrabold"
                onClick={() => tabletRoom.drop(leg.phone.id)}
              >
                Stop ringing
              </button>
            </>
          ) : (
            <span className="text-xl font-bold text-[#cfc6b6]">{leg.kind === 'connecting' ? 'Connecting…' : 'Camera off'}</span>
          )}
        </>
      )}
      {/* a talking ring over the picture too (the inset shadow sits under a <video>) */}
      {talking && picture && <span aria-hidden className="pointer-events-none absolute inset-0 rounded-3xl shadow-[inset_0_0_0_4px_#4cc38a]" />}
      {!ringing && (
        <figcaption className="absolute bottom-3.5 left-4 flex items-center gap-2 rounded-full bg-black/55 py-1.5 pr-3.5 pl-3 text-xl font-extrabold">
          {leg.muted && (
            <span className="text-[#ff8a7a]" role="img" aria-label="Muted">
              <MicGlyph off size={20} />
            </span>
          )}
          {leg.phone.name}
        </figcaption>
      )}
    </figure>
  )
}

/** our own picture in the group video grid: "You (Home)" */
function HomeTile({ ctl, talking, place }: { ctl: CallController | null; talking: boolean; place: React.CSSProperties }) {
  const camera = useRoom((s) => s.camera)
  const muted = useRoom((s) => s.muted)
  // every leg captures the same camera: `ctl` is one of them
  const local = useStore(ctl?.store ?? EMPTY_CALL, (s) => s.media?.local ?? null)
  return (
    <figure
      className="relative m-0 flex min-h-0 flex-col items-center justify-center gap-3 overflow-hidden rounded-3xl bg-[#4a3d2f]"
      style={place}
      data-call-member="home"
      data-member-state="active"
    >
      {camera && local ? (
        <VideoView stream={local} mirror label="Your camera" className="absolute inset-0 h-full w-full" />
      ) : (
        <>
          <span aria-hidden className="flex h-28 w-28 items-center justify-center rounded-full bg-[#d95b3a] text-5xl font-extrabold">
            H
          </span>
          <span className="text-xl font-bold text-[#cfc6b6]">Camera off</span>
        </>
      )}
      {talking && <span aria-hidden className="pointer-events-none absolute inset-0 rounded-3xl shadow-[inset_0_0_0_4px_#4cc38a]" />}
      <figcaption className="absolute bottom-3.5 left-4 flex items-center gap-2 rounded-full bg-black/55 py-1.5 pr-3.5 pl-3 text-xl font-extrabold">
        {muted && (
          <span className="text-[#ff8a7a]" role="img" aria-label="Muted">
            <MicGlyph off size={20} />
          </span>
        )}
        You (Home)
      </figcaption>
    </figure>
  )
}

/**
 * A group video call on the tablet (v0.8.223, the user's mockup): a grid with every phone's
 * picture (or "Camera off" / "Ringing…" + Stop ringing) and ours last; Mute, Camera, Add someone,
 * End for all. Each phone is sent its own drawing of everyone else (compositor.ts).
 */
function GroupVideoCall() {
  const legs = useRoom((s) => s.legs)
  const muted = useRoom((s) => s.muted)
  const camera = useRoom((s) => s.camera)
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
  // our own picture comes from a connected leg if there is one (all capture the same camera)
  const homeLeg = (legs.find((l) => l.kind === 'active') ?? legs[0])?.phone.id ?? null
  // the phones + us: 2 columns up to 4 pictures, 3 for 5
  const count = legs.length + 1
  const cols = count <= 4 ? 2 : 3
  const rows = Math.ceil(count / cols)
  // each picture spans two half-columns, so a short last row can sit in the middle (3 = 2 + 1 centred)
  const lastRow = (rows - 1) * cols
  const shift = cols - (count - lastRow)
  const place = (i: number): React.CSSProperties => ({ gridColumn: i === lastRow && shift > 0 ? `${shift + 1} / span 2` : 'span 2' })
  return (
    <div
      className="fixed inset-0 z-[95] flex flex-col gap-4 bg-[#0f0d0a] px-8 pt-6 pb-7 text-white"
      data-call-overlay="group"
      data-call-video="on"
      data-call-group={legs.length}
    >
      <div className="flex items-baseline gap-4">
        <span className="font-display text-3xl font-semibold">Group call</span>
        <span className="truncate text-2xl font-bold text-[#cfc6b6] tabular-nums" data-call-status>
          {namesList(legs.map((l) => l.phone.name))} · {since ? mmss(now - since) : 'Calling…'}
        </span>
      </div>
      <div
        className="grid min-h-0 flex-1 gap-4"
        style={{ gridTemplateColumns: `repeat(${cols * 2}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}
        data-call-grid
      >
        {legs.map((l, i) => {
          const ctl = tabletRoom.controllerFor(l.phone.id)
          return ctl ? (
            <PhoneTile
              key={l.phone.id}
              leg={l}
              ctl={ctl}
              color={MEMBER_COLORS[i % MEMBER_COLORS.length]}
              talking={l.kind === 'active' && talking.includes(l.phone.id)}
              place={place(i)}
            />
          ) : null
        })}
        <HomeTile key={homeLeg ?? 'none'} ctl={homeLeg ? tabletRoom.controllerFor(homeLeg) : null} talking={talking.includes(HOME_MEMBER_ID)} place={place(legs.length)} />
      </div>
      {notice && (
        <p className="self-center rounded-2xl bg-white/10 px-5 py-2 text-xl font-bold" role="status" data-call-notice>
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
        <RoundButton
          label={camera ? 'Camera off' : 'Camera on'}
          color={camera ? 'rgba(255,255,255,0.15)' : '#ffffff'}
          dark={!camera}
          pressed={!camera}
          onClick={() => tabletRoom.toggleCamera()}
        >
          <CameraGlyph size={40} off={!camera} />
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

/** "Add to the call" (v0.8.221): the phones not on it yet; each joins the way the call is (voice or video). */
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

/** a round 72 px call button in the picker, greyed out when it can't be used yet */
function PickButton({
  label,
  onClick,
  data,
  disabled,
  children
}: {
  label: string
  onClick: () => void
  data: Record<string, string>
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="pressable flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-full bg-[#2b7a4b] text-white disabled:bg-ink-faint/40 disabled:text-white/80"
      {...data}
    >
      {children}
    </button>
  )
}

/** a tick box for "call this one too" (v0.8.221, back in v0.8.225) */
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
 * "📞 Call a phone" (Chat screen). v0.8.222 (user's layout): a top row that calls the household,
 * then each phone — a name with 🎥 video and 📞 voice beside it. v0.8.223: the top row's 🎥 starts
 * a group video call. v0.8.225 (user, now that grandparents have calls-only phones): the top row is
 * "Parents" (household phones only, never the grandparents), the grandparents get their own
 * heading, and tick boxes are back: tick up to MAX_ROOM_PHONES people and a bar calls them
 * together, video or voice; while anyone is ticked the rows' own buttons step aside.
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
  // a phone that dropped off the list (it's refreshed every 2 s) no longer counts as picked
  const pickedPhones = phones.filter((p) => picked.includes(p.id))
  const full = pickedPhones.length >= MAX_ROOM_PHONES
  const ticking = pickedPhones.length > 0
  const toggle = (id: string): void =>
    setPicked((now) => {
      if (now.includes(id)) return now.filter((x) => x !== id)
      const still = now.filter((x) => phones.some((p) => p.id === x))
      return still.length >= MAX_ROOM_PHONES ? still : [...still, id]
    })
  const household = phones.filter((p) => !isCallsOnly(p))
  const grandparents = phones.filter(isCallsOnly)
  const parents = household.slice(0, MAX_ROOM_PHONES)

  const row = (p: CallPhone): React.ReactNode => {
    const on = picked.includes(p.id)
    return (
      <div
        key={p.id}
        className={`flex min-h-[92px] items-center gap-4 rounded-[18px] border-2 py-2.5 pr-3.5 pl-4 ${on ? 'border-[#2b7a4b] bg-[#2b7a4b]/15' : 'border-transparent bg-panel'}`}
        data-call-row={p.id}
      >
        {phones.length > 1 && <Tick on={on} label={`Pick ${p.name}`} onClick={() => toggle(p.id)} disabled={!on && full} />}
        {phones.length > 1 ? (
          // the name ticks too (the tick box is the one screen readers use)
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            onClick={() => toggle(p.id)}
            disabled={!on && full}
            className="min-w-0 flex-1 truncate text-left text-[26px] font-extrabold disabled:opacity-60"
          >
            {p.name}
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[26px] font-extrabold">{p.name}</span>
        )}
        {!ticking && (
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
  }
  const heading = (text: string, data: string): React.ReactNode => (
    <h3 className="mt-2 text-base font-extrabold tracking-wide text-ink-soft uppercase" data-call-section={data}>
      {text}
    </h3>
  )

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
          <p className="-mt-2 mb-4 text-lg font-bold text-ink-soft" data-call-pick-hint>
            {ticking
              ? `${pickedPhones.length} picked · tap a name again to untick it${full ? ` · up to ${MAX_ROOM_PHONES} at once` : ''}`
              : 'Tick names to call several at once'}
          </p>
        )}
        <div className="flex max-h-[62vh] flex-col gap-3 overflow-y-auto" data-call-picker>
          {phones.length === 0 && (
            <p className="py-4 text-center text-xl font-bold text-ink-soft">
              No phones yet. Open Family Skyview on a phone once and it shows up here.
            </p>
          )}
          {household.length > 1 && !ticking && (
            <div className="flex min-h-[92px] items-center gap-4 rounded-[18px] bg-sun-soft py-2.5 pr-3.5 pl-6" data-call-everyone>
              <span className="min-w-0 flex-1 truncate text-[26px] font-extrabold">Parents</span>
              <PickButton label="Video call the parents" onClick={() => start(parents, true)} data={{ 'data-call-everyone-video': '' }}>
                <CameraGlyph size={34} />
              </PickButton>
              <PickButton label="Call the parents" onClick={() => start(parents)} data={{ 'data-call-everyone-voice': '' }}>
                <PhoneGlyph size={32} />
              </PickButton>
            </div>
          )}
          {grandparents.length > 0 && household.length > 0 && heading('Family', 'family')}
          {household.map(row)}
          {grandparents.length > 0 && heading('Grandparents', 'grandparents')}
          {grandparents.map(row)}
        </div>
        {ticking && (
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4" data-call-picked-bar>
            {/* the names get their own line: the dialog is too narrow for them beside the buttons */}
            <span className="w-full text-[22px] leading-tight font-extrabold">Call {namesList(pickedPhones.map((p) => p.name))}</span>
            <button
              type="button"
              onClick={() => start(pickedPhones, true)}
              className="pressable flex min-h-[72px] items-center gap-2.5 rounded-full bg-[#2b7a4b] pr-6 pl-5 text-[22px] font-extrabold text-white"
              data-call-picked-video
            >
              <CameraGlyph size={30} />
              Video
            </button>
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
