import { createStore } from 'zustand/vanilla'
import { HOME_MEMBER_ID, MAX_ROOM_PHONES, type CallPhone, type CallPhoneEntry, type CallSignal } from '@shared/calls'
import { addablePhones, mixPlan, roomInfoFor, type RoomLeg } from '@shared/callRoom'
import { ipcInvoke } from '../../api/client'
import { startCallRing, stopCallRing } from '../../lib/alarm'
// one leg per phone is the same call logic the phone app uses (one copy, in the companion's lib)
import { createCallStore, type CallController, type CallState, type CallView } from '../../../../companion/src/lib/callStore'

/**
 * The tablet's call (v0.8.221): a room of up to MAX_ROOM_PHONES legs, one per phone, each an
 * ordinary one-to-one call (callStore + callPeer). With one leg it is exactly the old call. With
 * two or more connected, each phone is sent a mix (WebAudio) of the tablet's microphone and the
 * other phones, never its own voice (mix-minus), so every phone keeps its one connection and its
 * own echo canceller; the tablet plays every phone through each leg's own <audio>. Every phone is
 * told who's on the call over its "ctl" channel ({ room }), and can ask to add someone ({ add }).
 */

export interface RoomLegView {
  phone: CallPhone
  kind: CallView['kind']
  /** the phone said it muted itself */
  muted: boolean
}

export interface RoomState {
  /** in the order they were called */
  legs: RoomLegView[]
  /** a video call (every leg is the same kind) */
  video: boolean
  /** we muted ourselves (the whole room hears nothing from the tablet) */
  muted: boolean
  /** member ids talking right now (HOME_MEMBER_ID and phone ids; group calls only) */
  talking: string[]
  /** when the first leg connected */
  since: number | null
  /** the last call ended: "No answer", "Call ended"… (shown for a few seconds) */
  ended: { text: string; at: number } | null
  /** one phone left / didn't answer while the call goes on ("Grandma: No answer") */
  notice: { text: string; at: number } | null
  /** phones the tablet can ring (for "Add someone") */
  phones: CallPhone[]
}

interface Leg {
  phone: CallPhone
  ctl: CallController
  muted: boolean
  unsub: () => void
}

const AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
/** RMS above this (after the browser's own processing) counts as talking… */
const TALKING_RMS = 0.03
/** …and keeps counting for this long after it drops (no flicker between words) */
const TALKING_HOLD_MS = 700

/** The WebAudio side of a group call: one source per phone + the microphone, one mix per phone. */
function createMixer() {
  const ctx = new AudioContext()
  void ctx.resume().catch(() => undefined)
  const micGain = ctx.createGain()
  const homeAnalyser = ctx.createAnalyser()
  homeAnalyser.fftSize = 512
  let closed = false
  let mic: MediaStream | null = null
  void navigator.mediaDevices
    .getUserMedia({ audio: AUDIO, video: false })
    .then((s) => {
      if (closed) return s.getTracks().forEach((t) => t.stop())
      mic = s
      ctx.createMediaStreamSource(s).connect(micGain)
    })
    .catch(() => undefined)
  const sources = new Map<string, { track: MediaStreamTrack; node: MediaStreamAudioSourceNode; analyser: AnalyserNode }>()
  const mixes = new Map<string, MediaStreamAudioDestinationNode>()
  const buf = new Float32Array(512)
  const rms = (a: AnalyserNode): number => {
    a.getFloatTimeDomainData(buf)
    let sum = 0
    for (const v of buf) sum += v * v
    return Math.sqrt(sum / buf.length)
  }
  return {
    /** wire it for these connected phones (their incoming sound tracks) */
    plan(connected: { id: string; track: MediaStreamTrack }[]): void {
      for (const [id, s] of sources) {
        if (!connected.some((c) => c.id === id && c.track === s.track)) {
          s.node.disconnect()
          sources.delete(id)
        }
      }
      for (const c of connected) {
        if (sources.has(c.id)) continue
        // a remote track is only heard in WebAudio while a media element plays it: each leg's <audio> does
        const node = ctx.createMediaStreamSource(new MediaStream([c.track]))
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 512
        sources.set(c.id, { track: c.track, node, analyser })
      }
      for (const id of mixes.keys()) if (!connected.some((c) => c.id === id)) mixes.delete(id)
      for (const c of connected) if (!mixes.has(c.id)) mixes.set(c.id, ctx.createMediaStreamDestination())
      micGain.disconnect()
      micGain.connect(homeAnalyser)
      for (const s of sources.values()) {
        s.node.disconnect()
        s.node.connect(s.analyser)
      }
      for (const [id, members] of Object.entries(mixPlan(connected.map((c) => c.id)))) {
        const mix = mixes.get(id)
        if (!mix) continue
        for (const m of members) (m === HOME_MEMBER_ID ? micGain : sources.get(m)?.node)?.connect(mix)
      }
    },
    trackFor(id: string): MediaStreamTrack | null {
      return mixes.get(id)?.stream.getAudioTracks()[0] ?? null
    },
    setMicMuted(muted: boolean): void {
      micGain.gain.value = muted ? 0 : 1
    },
    /** RMS now: the microphone (HOME_MEMBER_ID) and each phone */
    levels(): Map<string, number> {
      const out = new Map<string, number>([[HOME_MEMBER_ID, rms(homeAnalyser)]])
      for (const [id, s] of sources) out.set(id, rms(s.analyser))
      return out
    },
    close(): void {
      closed = true
      mic?.getTracks().forEach((t) => t.stop())
      for (const s of sources.values()) s.node.disconnect()
      void ctx.close().catch(() => undefined)
    }
  }
}
type Mixer = ReturnType<typeof createMixer>

export function createRoom() {
  const store = createStore<RoomState>(() => ({
    legs: [],
    video: false,
    muted: false,
    talking: [],
    since: null,
    ended: null,
    notice: null,
    phones: []
  }))
  const legs = new Map<string, Leg>()
  let mixer: Mixer | null = null
  let ticker: ReturnType<typeof setInterval> | null = null
  let lastTalk = new Map<string, number>()
  let phonesAt = 0

  const viewOf = (leg: Leg): CallView => leg.ctl.store.getState().view
  const roomLegs = (): RoomLeg[] =>
    [...legs.values()]
      .filter((l) => viewOf(l).kind !== 'idle')
      .map((l) => ({ id: l.phone.id, name: l.phone.name, state: viewOf(l).kind === 'active' ? 'on' : 'ringing', muted: l.muted }))

  /** tell every phone on the call who's on it */
  function broadcast(): void {
    const s = store.getState()
    const talking = new Set(s.talking)
    const rl = roomLegs()
    for (const leg of legs.values()) {
      if (viewOf(leg).kind !== 'active') continue
      leg.ctl.sendCtl({ room: roomInfoFor(leg.phone.id, rl, { muted: s.muted }, talking, s.phones) })
    }
  }

  function publish(): void {
    const views = [...legs.values()].map((l) => ({ phone: l.phone, kind: viewOf(l).kind, muted: l.muted }))
    const s = store.getState()
    const anyActive = views.some((v) => v.kind === 'active')
    store.setState({ legs: views, since: anyActive ? (s.since ?? Date.now()) : views.length ? s.since : null })
    broadcast()
  }

  async function refreshPhones(): Promise<void> {
    phonesAt = Date.now()
    const list = (await ipcInvoke('call:phones', undefined).catch(() => [])) as CallPhoneEntry[]
    store.setState({ phones: list.map((p) => ({ id: p.id, name: p.name })) })
  }

  /** every 300 ms while there are legs: who's talking, the phone list now and then, the room info */
  function tick(): void {
    if (legs.size === 0) {
      if (ticker) clearInterval(ticker)
      ticker = null
      return
    }
    if (Date.now() - phonesAt > 5_000) void refreshPhones()
    if (mixer) {
      const now = Date.now()
      for (const [id, level] of mixer.levels()) if (level > TALKING_RMS) lastTalk.set(id, now)
      const muted = store.getState().muted
      const talking = [...lastTalk.entries()]
        .filter(([id, at]) => now - at < TALKING_HOLD_MS && !(id === HOME_MEMBER_ID && muted))
        .map(([id]) => id)
        .sort()
      if (talking.join() !== store.getState().talking.join()) {
        store.setState({ talking })
        broadcast()
      }
    }
  }
  setInterval(() => {
    // the room info again every few seconds: a phone's channel may not have been open the first time
    if (legs.size > 0) broadcast()
  }, 3_000)

  /** the phones that are connected (and their sound has arrived) get a mix once there are two */
  function remix(): void {
    const connected = [...legs.values()]
      .map((l) => ({ id: l.phone.id, leg: l, track: l.ctl.store.getState().media?.remote.getAudioTracks()[0] ?? null }))
      .filter((c) => viewOf(c.leg).kind === 'active' && c.track)
    if (connected.length >= 2) {
      mixer ??= createMixer()
      mixer.setMicMuted(store.getState().muted)
      mixer.plan(connected.map((c) => ({ id: c.id, track: c.track! })))
      for (const c of connected) void c.leg.ctl.sendAudio(mixer.trackFor(c.id))
    } else if (mixer) {
      for (const l of legs.values()) void l.ctl.sendAudio(null)
      mixer.close()
      mixer = null
      lastTalk = new Map()
      store.setState({ talking: [] })
    }
  }

  function newLeg(phone: CallPhone): Leg {
    const leg: Leg = { phone, muted: false, unsub: () => undefined, ctl: null as unknown as CallController }
    leg.ctl = createCallStore({
      send: (to, signal) => ipcInvoke('call:send', { to, signal }),
      ring: { start: startCallRing, stop: stopCallRing },
      onCtl: (msg) => onPhoneCtl(leg, msg)
    })
    leg.unsub = leg.ctl.store.subscribe((s: CallState, prev: CallState) => onLegChange(leg, s, prev))
    legs.set(phone.id, leg)
    if (!ticker) {
      ticker = setInterval(tick, 300)
      void refreshPhones()
    }
    return leg
  }

  function onLegChange(leg: Leg, s: CallState, prev: CallState): void {
    if (s.view.kind === 'idle' && prev.view.kind !== 'idle') {
      leg.unsub()
      legs.delete(leg.phone.id)
      const text = s.ended?.text
      if (legs.size === 0) {
        store.setState({ ended: text ? { text, at: Date.now() } : null, notice: null, muted: false, video: false })
      } else if (text) {
        store.setState({ notice: { text: `${leg.phone.name}: ${text}`, at: Date.now() } })
      }
    } else if (s.view.kind === 'active' && prev.view.kind !== 'active' && store.getState().muted && !s.view.muted) {
      // a phone that joins a muted tablet hears it muted too
      leg.ctl.toggleMute()
    }
    if (s.view !== prev.view || s.media !== prev.media) remix()
    publish()
  }

  function onPhoneCtl(leg: Leg, msg: Record<string, unknown>): void {
    if (typeof msg.muted === 'boolean') {
      leg.muted = msg.muted
      publish()
    } else if (typeof msg.add === 'string') {
      const phone = store.getState().phones.find((p) => p.id === msg.add)
      if (phone) room.add(phone)
    }
  }

  const room = {
    store,

    /** call one phone, or several at once (a group call) */
    call(phones: CallPhone[], video = false): void {
      if (legs.size > 0 || phones.length === 0) return
      const list = phones.slice(0, MAX_ROOM_PHONES)
      // group calls are voice for now (group video is the next step)
      if (list.length > 1) video = false
      store.setState({ video, ended: null, notice: null, muted: false })
      for (const p of list) {
        const others = list.filter((o) => o.id !== p.id).map((o) => o.name)
        void newLeg(p).ctl.call(p, video, others)
      }
      publish()
    },

    /** ring another phone into the call that's on (the tablet's Add, or a phone asked) */
    add(phone: CallPhone): void {
      if (legs.size === 0 || legs.has(phone.id) || legs.size >= MAX_ROOM_PHONES) return
      // group calls are voice for now (group video is the next step)
      if (store.getState().video) return
      if (!addablePhones(roomLegs(), [phone]).length) return
      const others = [...legs.values()].map((l) => l.phone.name)
      void newLeg(phone).ctl.call(phone, store.getState().video, others)
      publish()
    },

    /** a signal from a phone, relayed by main */
    async receive(signal: CallSignal, phone: CallPhone): Promise<void> {
      if (signal.t === 'invite') {
        // a phone calls Home (main says "busy" while the tablet is on a call)
        if (legs.size > 0) return
        store.setState({ video: !!signal.video, ended: null, notice: null, muted: false })
        const leg = newLeg(phone)
        await leg.ctl.receive(signal, phone)
        return
      }
      await legs.get(phone.id)?.ctl.receive(signal, phone)
    },

    answer(): void {
      for (const l of legs.values()) if (viewOf(l).kind === 'incoming') void l.ctl.answer()
    },
    decline(): void {
      for (const l of legs.values()) if (viewOf(l).kind === 'incoming') l.ctl.decline()
    },
    /** End: every phone (the tablet connects them, so the call is over for everyone) */
    hangUpAll(): void {
      for (const l of [...legs.values()]) {
        if (viewOf(l).kind === 'incoming') l.ctl.decline()
        else l.ctl.hangUp()
      }
    },
    /** take one phone off the call (or stop ringing it) */
    drop(phoneId: string): void {
      legs.get(phoneId)?.ctl.hangUp()
    },
    toggleMute(): void {
      const muted = !store.getState().muted
      store.setState({ muted })
      mixer?.setMicMuted(muted)
      for (const l of legs.values()) {
        const v = viewOf(l)
        if (v.kind === 'active' && v.muted !== muted) l.ctl.toggleMute()
      }
      publish()
    },
    /** the one leg's own controller (camera, flip; a one-to-one call's screen) */
    controllerFor(phoneId: string): CallController | null {
      return legs.get(phoneId)?.ctl ?? null
    },
    clearEnded(): void {
      store.setState({ ended: null })
    },
    clearNotice(): void {
      store.setState({ notice: null })
    }
  }
  return room
}

export type Room = ReturnType<typeof createRoom>
