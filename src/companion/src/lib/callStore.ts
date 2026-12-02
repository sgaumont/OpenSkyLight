import { createStore } from 'zustand/vanilla'
import { END_TEXT, type CallPhone, type CallSignal, type RoomInfo } from '@shared/calls'
import { asRoomInfo } from '@shared/callRoom'
import { makeAnswer, makeOffer, NoMicrophoneError, type CallPeer, type PeerMedia } from './callPeer'

/** Who's on the other end (the tablet, or a phone, from the tablet's side). */
export type CallParty = CallPhone

/** `video`: a video call (v0.8.216); both ends start with their camera on. */
export type CallView =
  | { kind: 'idle' }
  | { kind: 'outgoing'; id: string; party: CallParty; video: boolean }
  /** `with` (v0.8.221): a group call, the others the tablet is calling too */
  | { kind: 'incoming'; id: string; party: CallParty; offer: string; video: boolean; with?: string[] }
  | { kind: 'connecting'; id: string; party: CallParty; video: boolean }
  | { kind: 'active'; id: string; party: CallParty; since: number; muted: boolean; video: boolean }

export interface CallState {
  view: CallView
  /** what the last call ended with ("No answer"…), shown for a few seconds */
  ended: { text: string; at: number } | null
  /** the streams and camera state while a call has them (the call screen's pictures) */
  media: PeerMedia | null
  /** the phone, on a call with the tablet (v0.8.221): who else is on it, who could be added */
  room: RoomInfo | null
}

export interface CallTransport {
  /** send a signal to `to` (the phone's id from the tablet; ignored on the phone, it always goes to the tablet) */
  send: (to: string, signal: CallSignal) => Promise<void>
  ring: { start: () => void; stop: () => void }
  /** the tablet (v0.8.221): a phone's "ctl" message about the group call (muted / add) */
  onCtl?: (msg: Record<string, unknown>, callId: string) => void
}

const newId = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36)

/**
 * One device's side of a call (v0.8.214 voice, v0.8.216 video): the same on the phone and the
 * tablet, only the transport differs. One call at a time; a second invite is answered "busy".
 */
export function createCallStore(transport: CallTransport) {
  const store = createStore<CallState>(() => ({ view: { kind: 'idle' }, ended: null, media: null, room: null }))
  let peer: CallPeer | null = null
  let accept: ((sdp: string) => Promise<void>) | null = null

  const set = (view: CallView, endedText?: string): void =>
    store.setState({ view, ...(endedText ? { ended: { text: endedText, at: Date.now() } } : {}) })

  /** media updates for the call that's on now (a late one from a closed peer is dropped) */
  const mediaFor =
    (id: string) =>
    (media: PeerMedia): void => {
      const v = store.getState().view
      if (v.kind !== 'idle' && v.id === id) store.setState({ media })
    }

  /** a "ctl" message for the call that's on now: the tablet's room info, else the transport's */
  const ctlFor =
    (id: string) =>
    (msg: Record<string, unknown>): void => {
      const v = store.getState().view
      if (v.kind === 'idle' || v.id !== id) return
      if ('room' in msg) {
        const room = asRoomInfo(msg.room)
        if (room) store.setState({ room })
        return
      }
      transport.onCtl?.(msg, id)
    }

  function cleanup(endedText?: string): void {
    transport.ring.stop()
    peer?.close()
    peer = null
    accept = null
    store.setState({ media: null, room: null })
    set({ kind: 'idle' }, endedText)
  }

  /** the link dropped for good */
  function lost(): void {
    const v = store.getState().view
    if (v.kind === 'idle') return
    void transport.send(v.party.id, { t: 'end', id: v.id, reason: 'failed' }).catch(() => {})
    cleanup(END_TEXT.failed)
  }

  return {
    store,

    /** `withNames` (v0.8.221, the tablet): a group call, the others it is calling too */
    async call(party: CallParty, video = false, withNames?: string[]): Promise<void> {
      if (store.getState().view.kind !== 'idle') return
      const id = newId()
      set({ kind: 'outgoing', id, party, video })
      try {
        const offer = await makeOffer({ video, onLost: lost, onMedia: mediaFor(id), onCtl: ctlFor(id) })
        // hung up while the microphone was starting
        if (store.getState().view.kind !== 'outgoing') return offer.peer.close()
        peer = offer.peer
        accept = offer.accept
        await transport.send(party.id, {
          t: 'invite',
          id,
          sdp: offer.sdp,
          ...(video ? { video: true } : {}),
          ...(withNames?.length ? { with: withNames } : {})
        })
      } catch (e) {
        cleanup(e instanceof NoMicrophoneError ? e.message : END_TEXT.failed)
      }
    },

    async answer(): Promise<void> {
      const v = store.getState().view
      if (v.kind !== 'incoming') return
      transport.ring.stop()
      set({ kind: 'connecting', id: v.id, party: v.party, video: v.video })
      try {
        const answer = await makeAnswer(v.offer, { video: v.video, onLost: lost, onMedia: mediaFor(v.id), onCtl: ctlFor(v.id) })
        if (store.getState().view.kind !== 'connecting') return answer.peer.close()
        peer = answer.peer
        await transport.send(v.party.id, { t: 'accept', id: v.id, sdp: answer.sdp })
        set({ kind: 'active', id: v.id, party: v.party, since: Date.now(), muted: false, video: v.video })
      } catch (e) {
        void transport.send(v.party.id, { t: 'end', id: v.id, reason: 'failed' }).catch(() => {})
        cleanup(e instanceof NoMicrophoneError ? e.message : END_TEXT.failed)
      }
    },

    decline(): void {
      const v = store.getState().view
      if (v.kind !== 'incoming') return
      void transport.send(v.party.id, { t: 'decline', id: v.id }).catch(() => {})
      cleanup()
    },

    hangUp(): void {
      const v = store.getState().view
      if (v.kind === 'idle' || v.kind === 'incoming') return
      void transport.send(v.party.id, { t: 'end', id: v.id, reason: 'hung-up' }).catch(() => {})
      cleanup(END_TEXT['hung-up'])
    },

    toggleMute(): void {
      const v = store.getState().view
      if (v.kind !== 'active') return
      peer?.setMuted(!v.muted)
      // group calls (v0.8.221): the tablet shows the others that we're muted
      peer?.sendCtl({ muted: !v.muted })
      set({ ...v, muted: !v.muted })
    },

    /** the phone (v0.8.221): ask the tablet to ring another phone into this call */
    add(phoneId: string): void {
      if (store.getState().view.kind !== 'active') return
      peer?.sendCtl({ add: phoneId })
    },

    /** the tablet (v0.8.221): a message to this phone on the call's "ctl" channel */
    sendCtl(msg: Record<string, unknown>): void {
      peer?.sendCtl(msg)
    },

    /** the tablet (v0.8.221): send this phone a mix instead of the microphone (null = the microphone) */
    async sendAudio(track: MediaStreamTrack | null): Promise<void> {
      await peer?.sendAudio(track)
    },

    /** the tablet (v0.8.223): send this phone a group picture instead of the camera (null = the camera) */
    async sendVideo(track: MediaStreamTrack | null): Promise<void> {
      await peer?.sendVideo(track)
    },

    /** video calls: our camera off / on */
    toggleCamera(): void {
      const m = store.getState().media
      if (!m?.local) return
      peer?.setCamera(!m.cameraOn)
    },

    /** video calls: front ↔ back camera */
    async flipCamera(): Promise<void> {
      await peer?.flipCamera()
    },

    /** a signal from the other side */
    async receive(signal: CallSignal, party: CallParty): Promise<void> {
      const v = store.getState().view
      if (signal.t === 'invite') {
        // the same invite again (handed over once more after the event stream reconnected)
        if (v.kind !== 'idle' && v.id === signal.id) return
        if (v.kind !== 'idle') {
          void transport.send(party.id, { t: 'end', id: signal.id, reason: 'busy' }).catch(() => {})
          return
        }
        set({
          kind: 'incoming',
          id: signal.id,
          party,
          offer: signal.sdp,
          video: !!signal.video,
          ...(signal.with?.length ? { with: signal.with.slice(0, 8) } : {})
        })
        // v0.8.218: it may be answered already: Answer tapped on the phone's notification before the
        // invite got here answers inside that set() (the native glue's subscriber), and a ring
        // started now would go on for the whole call
        const now = store.getState().view
        if (now.kind === 'incoming' && now.id === signal.id) transport.ring.start()
        return
      }
      if (v.kind === 'idle' || v.id !== signal.id) return
      if (signal.t === 'accept') {
        if (v.kind !== 'outgoing' || !accept) return
        try {
          await accept(signal.sdp)
          set({ kind: 'active', id: v.id, party: v.party, since: Date.now(), muted: false, video: v.video })
        } catch {
          lost()
        }
        return
      }
      // the caller gave up while it rang here: a missed call
      const missed = v.kind === 'incoming' && signal.t === 'end' && (signal.reason === 'hung-up' || signal.reason === 'no-answer')
      cleanup(signal.t === 'decline' ? END_TEXT.declined : missed ? `Missed call from ${v.party.name}` : END_TEXT[signal.reason])
    },

    /** clear the "call ended" line */
    clearEnded(): void {
      store.setState({ ended: null })
    }
  }
}

export type CallController = ReturnType<typeof createCallStore>
