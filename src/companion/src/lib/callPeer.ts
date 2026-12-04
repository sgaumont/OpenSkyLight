/**
 * The media side of a call (v0.8.214 voice, v0.8.216 video), shared by the phone app and the tablet
 * (which imports it from here): one RTCPeerConnection, the microphone (+ camera), and the other
 * side's sound playing. Non-trickle: we wait for ICE gathering (no STUN/TURN: home Wi-Fi or
 * Tailscale reach each other directly, so it takes milliseconds) and send the whole description
 * in one signal.
 *
 * Video calls also open a small data channel ("ctl") so each side can say when its camera is off
 * (the other side then shows the name instead of a frozen / black picture).
 * v0.8.217: every call opens it, and it also carries each end's call-quality report (callStats.ts);
 * the sound is made sturdier in callTuning.ts.
 */

import { takeRemoteQuality, watchQuality } from './callStats'
import { preferRedAudio, tuneMedia } from './callTuning'

/** Longest wait for our ICE candidates before sending what we have. */
const ICE_WAIT_MS = 2_500

export type Facing = 'user' | 'environment'

/** What the call screen shows (video calls). */
export interface PeerMedia {
  /** our own camera (null: a voice call, or the camera couldn't start) */
  local: MediaStream | null
  /** our microphone's track, voice calls too (v0.8.239: the tablet's diagnostic recording) */
  mic: MediaStreamTrack | null
  /** the other side's sound (+ picture on a video call) */
  remote: MediaStream
  /** the other side's camera is on */
  remoteCamera: boolean
  /** our camera is on (sending) */
  cameraOn: boolean
  facing: Facing
  /** more than one camera (phones: front + back) */
  canFlip: boolean
}

export interface CallPeer {
  setMuted(muted: boolean): void
  /** video calls: our camera on / off (the other side is told) */
  setCamera(on: boolean): void
  /** front ↔ back camera; false when it couldn't switch */
  flipCamera(): Promise<boolean>
  /**
   * Group calls (v0.8.221, the tablet): send this sound instead of our microphone (the tablet's
   * mix for that phone); null goes back to the microphone.
   */
  sendAudio(track: MediaStreamTrack | null): Promise<void>
  /**
   * Group video (v0.8.223, the tablet): send this picture instead of our camera (the tablet's
   * drawing of everyone else for that phone); null goes back to the camera. No renegotiation.
   */
  sendVideo(track: MediaStreamTrack | null): Promise<void>
  /** a message on the call's "ctl" channel (dropped while it isn't open) */
  sendCtl(msg: Record<string, unknown>): void
  close(): void
}

export interface PeerOptions {
  video: boolean
  /** the link dropped for good */
  onLost: () => void
  /** the picture side changed (streams, camera on/off) */
  onMedia: (media: PeerMedia) => void
  /** any other "ctl" message from the other end (group calls, v0.8.221: room / muted / add) */
  onCtl?: (msg: Record<string, unknown>) => void
}

export class NoMicrophoneError extends Error {}

/**
 * Chromium's automatic gain (v0.8.238: the tablet turns it off). It starts a call with a big boost and takes
 * ~15 s to settle, and the Surface's voice distorted (crackle on the phone) until it had. The tablet's level
 * is set in Windows instead; the phone keeps it.
 */
let autoGain = true
export function setAutoGain(on: boolean): void {
  autoGain = on
}
/** the microphone's constraints for a call (also the tablet's group-call mixer) */
export const micConstraints = (): MediaTrackConstraints => ({ echoCancellation: true, noiseSuppression: true, autoGainControl: autoGain })
const videoConstraints = (facing: Facing, exact = false): MediaTrackConstraints => ({
  facingMode: exact ? { exact: facing } : facing,
  width: { ideal: 1280 },
  height: { ideal: 720 },
  frameRate: { ideal: 24, max: 30 }
})

/**
 * Why the camera didn't open (v0.8.236), for the call-quality report: the error and how many cameras the
 * system lists. On Windows, NotReadableError with cameras listed = blocked (Privacy → Camera) or in use by
 * another app; NotFoundError / 0 cameras = the camera is turned off in Device Manager or missing.
 */
async function describeCamError(e: unknown): Promise<string> {
  const what = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
  let count = '?'
  try {
    count = String((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').length)
  } catch {
    // keep '?'
  }
  return `${what} (cameras listed: ${count})`.slice(0, 200)
}

/** The microphone, and the camera for a video call (a call still starts without a camera). */
async function capture(video: boolean): Promise<{ mic: MediaStream; cam: MediaStreamTrack | null; camError: string | null }> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new NoMicrophoneError('Calls need the Family Skyview app (or the secure https address in a browser)')
  }
  let camError: string | null = null
  if (video) {
    try {
      const both = await navigator.mediaDevices.getUserMedia({ audio: micConstraints(), video: videoConstraints('user') })
      const cam = both.getVideoTracks()[0] ?? null
      if (cam) both.removeTrack(cam)
      return { mic: both, cam, camError: cam ? null : 'no video track' }
    } catch (e) {
      // no camera (or it's busy / not allowed): the call goes on with sound, and still shows theirs
      camError = await describeCamError(e)
    }
  }
  try {
    return { mic: await navigator.mediaDevices.getUserMedia({ audio: micConstraints(), video: false }), cam: null, camError }
  } catch {
    throw new NoMicrophoneError("The microphone isn't available: allow it for this app and try again")
  }
}

function iceGathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const t = setTimeout(done, ICE_WAIT_MS)
    function done(): void {
      clearTimeout(t)
      pc.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    function check(): void {
      if (pc.iceGatheringState === 'complete') done()
    }
    pc.addEventListener('icegatheringstatechange', check)
  })
}

async function open(opts: PeerOptions, role: 'offer' | 'answer'): Promise<{ pc: RTCPeerConnection; peer: CallPeer }> {
  const { mic, cam: firstCam, camError } = await capture(opts.video)
  const pc = new RTCPeerConnection({ iceServers: [] })
  // one local stream (sound + picture), so the other side gets them together
  const local = new MediaStream(mic.getAudioTracks())
  const micTrack = mic.getAudioTracks()[0] ?? null
  let audioSender: RTCRtpSender | null = null
  for (const track of mic.getAudioTracks()) audioSender = pc.addTrack(track, local)
  let cam = firstCam
  let videoSender: RTCRtpSender | null = null
  /** the camera goes out (false while the tablet sends a group picture instead, v0.8.223) */
  let sendingOwn = true
  if (cam) {
    local.addTrack(cam)
    videoSender = pc.addTrack(cam, local)
  } else if (opts.video && role === 'offer') {
    // no camera here, but we still want to see theirs (v0.8.223: sendrecv with no track sends
    // nothing, and lets the tablet send a group picture on it later)
    videoSender = pc.addTransceiver('video', { direction: 'sendrecv' }).sender
  }

  const remote = new MediaStream()
  // the call's sound only (v0.8.219): its own stream of the audio tracks, no picture
  const heard = new MediaStream()
  const speaker = new Audio()
  speaker.autoplay = true
  speaker.srcObject = heard
  let facing: Facing = 'user'
  let cameraOn = !!cam
  let remoteCamera = opts.video
  let canFlip = false
  const emit = (): void => opts.onMedia({ local: cam ? local : null, mic: mic.getAudioTracks()[0] ?? null, remote, remoteCamera, cameraOn, facing, canFlip })

  pc.ontrack = (e) => {
    if (!remote.getTracks().includes(e.track)) remote.addTrack(e.track)
    if (e.track.kind === 'audio' && !heard.getTracks().includes(e.track)) heard.addTrack(e.track)
    void speaker.play().catch(() => {})
    emit()
  }

  // video calls: "my camera is on / off" both ways
  let ctl: RTCDataChannel | null = null
  const tell = (): void => {
    if (ctl?.readyState === 'open') ctl.send(JSON.stringify({ cam: cameraOn }))
  }
  const useChannel = (ch: RTCDataChannel): void => {
    ctl = ch
    ch.onopen = tell
    if (ch.readyState === 'open') tell()
    ch.onmessage = (e) => {
      try {
        const m = JSON.parse(String(e.data)) as { cam?: unknown; q?: unknown }
        if (!m || typeof m !== 'object') return
        if (typeof m.cam === 'boolean') {
          remoteCamera = m.cam
          emit()
        }
        takeRemoteQuality(m)
        if (m.cam === undefined && m.q === undefined) opts.onCtl?.(m as Record<string, unknown>)
      } catch {
        // not ours
      }
    }
  }
  // every call (v0.8.217: voice too, for the quality reports); an older peer only reads `cam`
  if (role === 'offer') useChannel(pc.createDataChannel('ctl'))
  pc.ondatachannel = (e) => useChannel(e.channel)
  const quality = watchQuality(
    pc,
    opts.video,
    (msg) => {
      if (ctl?.readyState === 'open') ctl.send(msg)
    },
    camError
  )

  if (cam && navigator.mediaDevices.enumerateDevices) {
    void navigator.mediaDevices
      .enumerateDevices()
      .then((ds) => {
        canFlip = ds.filter((d) => d.kind === 'videoinput').length > 1
        emit()
      })
      .catch(() => {})
  }

  let closed = false
  // a link that drops and doesn't come back within a few seconds ends the call
  let lostTimer: ReturnType<typeof setTimeout> | null = null
  pc.onconnectionstatechange = () => {
    // the link's state on <html data-call-link> (what the real-app check looks for)
    document.documentElement.dataset.callLink = pc.connectionState
    if (closed) return
    if (pc.connectionState === 'connected') {
      quality.start() // once (later calls do nothing)
      void tuneMedia(pc)
    }
    if (pc.connectionState === 'failed') opts.onLost()
    else if (pc.connectionState === 'disconnected') lostTimer ??= setTimeout(() => !closed && opts.onLost(), 8_000)
    else if (pc.connectionState === 'connected' && lostTimer) {
      clearTimeout(lostTimer)
      lostTimer = null
    }
  }

  const peer: CallPeer = {
    setMuted(muted) {
      for (const t of mic.getAudioTracks()) t.enabled = !muted
    },
    setCamera(on) {
      if (!cam) return
      cam.enabled = on
      cameraOn = on
      tell()
      emit()
    },
    async flipCamera() {
      if (!cam || !videoSender) return false
      const next: Facing = facing === 'user' ? 'environment' : 'user'
      // the old camera has to let go first on most phones
      const old = cam
      old.stop()
      let fresh: MediaStreamTrack | null = null
      try {
        fresh = (await navigator.mediaDevices.getUserMedia({ video: videoConstraints(next, true) })).getVideoTracks()[0] ?? null
      } catch {
        fresh = null
      }
      const ok = !!fresh
      if (!fresh) {
        // no other camera: back to the one we had
        const again = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(facing) }).catch(() => null)
        fresh = again?.getVideoTracks()[0] ?? null
        if (!fresh) return false
      }
      if (closed) {
        fresh.stop()
        return false
      }
      fresh.enabled = cameraOn
      // a group picture keeps going out; the new camera is used once it's back to one-to-one
      if (sendingOwn) await videoSender.replaceTrack(fresh)
      local.removeTrack(old)
      local.addTrack(fresh)
      cam = fresh
      if (ok) facing = next
      emit()
      return ok
    },
    async sendAudio(track) {
      if (closed || !audioSender) return
      await audioSender.replaceTrack(track ?? micTrack).catch(() => undefined)
    },
    async sendVideo(track) {
      if (closed || !videoSender) return
      sendingOwn = !track
      await videoSender.replaceTrack(track ?? cam).catch(() => undefined)
    },
    sendCtl(msg) {
      if (ctl?.readyState === 'open') ctl.send(JSON.stringify(msg))
    },
    close() {
      closed = true
      delete document.documentElement.dataset.callLink
      if (lostTimer) clearTimeout(lostTimer)
      quality.stop() // the final report, before the channel closes
      for (const t of mic.getTracks()) t.stop()
      cam?.stop()
      ctl?.close()
      speaker.pause()
      speaker.srcObject = null
      pc.close()
    }
  }
  emit()
  return { pc, peer }
}

/** The caller: the microphone (+ camera), and an offer to send in the invite. */
export async function makeOffer(opts: PeerOptions): Promise<{ peer: CallPeer; sdp: string; accept: (answer: string) => Promise<void> }> {
  const { pc, peer } = await open(opts, 'offer')
  try {
    preferRedAudio(pc)
    await pc.setLocalDescription(await pc.createOffer())
    await iceGathered(pc)
  } catch (e) {
    peer.close()
    throw e
  }
  return {
    peer,
    sdp: pc.localDescription!.sdp,
    accept: (answer) => pc.setRemoteDescription({ type: 'answer', sdp: answer })
  }
}

/** The one being called, on Answer: the microphone (+ camera), and the answer to send back. */
export async function makeAnswer(offer: string, opts: PeerOptions): Promise<{ peer: CallPeer; sdp: string }> {
  const { pc, peer } = await open(opts, 'answer')
  try {
    await pc.setRemoteDescription({ type: 'offer', sdp: offer })
    preferRedAudio(pc)
    await pc.setLocalDescription(await pc.createAnswer())
    await iceGathered(pc)
  } catch (e) {
    peer.close()
    throw e
  }
  return { peer, sdp: pc.localDescription!.sdp }
}
