/**
 * The audio side of a voice call (v0.8.214), shared by the phone app and the tablet (which imports
 * it from here): one RTCPeerConnection, the microphone, and the other side's sound playing.
 * Non-trickle: we wait for ICE gathering (no STUN/TURN: home Wi-Fi or Tailscale reach each other
 * directly, so it takes milliseconds) and send the whole description in one signal.
 */

/** Longest wait for our ICE candidates before sending what we have. */
const ICE_WAIT_MS = 2_500

export interface CallPeer {
  setMuted(muted: boolean): void
  close(): void
}

export class NoMicrophoneError extends Error {}

async function microphone(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new NoMicrophoneError('Calls need the Family Skyview app (or the secure https address in a browser)')
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false
    })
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

async function open(onLost: () => void): Promise<{ pc: RTCPeerConnection; peer: CallPeer }> {
  const mic = await microphone()
  const pc = new RTCPeerConnection({ iceServers: [] })
  for (const track of mic.getTracks()) pc.addTrack(track, mic)
  const speaker = new Audio()
  speaker.autoplay = true
  pc.ontrack = (e) => {
    speaker.srcObject = e.streams[0] ?? new MediaStream([e.track])
    void speaker.play().catch(() => {})
  }
  let closed = false
  // a link that drops and doesn't come back within a few seconds ends the call
  let lostTimer: ReturnType<typeof setTimeout> | null = null
  pc.onconnectionstatechange = () => {
    // the link's state on <html data-call-link> (what the real-app check looks for)
    document.documentElement.dataset.callLink = pc.connectionState
    if (closed) return
    if (pc.connectionState === 'failed') onLost()
    else if (pc.connectionState === 'disconnected') lostTimer ??= setTimeout(() => !closed && onLost(), 8_000)
    else if (pc.connectionState === 'connected' && lostTimer) {
      clearTimeout(lostTimer)
      lostTimer = null
    }
  }
  const peer: CallPeer = {
    setMuted(muted) {
      for (const t of mic.getAudioTracks()) t.enabled = !muted
    },
    close() {
      closed = true
      delete document.documentElement.dataset.callLink
      if (lostTimer) clearTimeout(lostTimer)
      for (const t of mic.getTracks()) t.stop()
      speaker.pause()
      speaker.srcObject = null
      pc.close()
    }
  }
  return { pc, peer }
}

/** The caller: the microphone, and an offer to send in the invite. */
export async function makeOffer(onLost: () => void): Promise<{ peer: CallPeer; sdp: string; accept: (answer: string) => Promise<void> }> {
  const { pc, peer } = await open(onLost)
  try {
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

/** The one being called, on Answer: the microphone, and the answer to send back. */
export async function makeAnswer(offer: string, onLost: () => void): Promise<{ peer: CallPeer; sdp: string }> {
  const { pc, peer } = await open(onLost)
  try {
    await pc.setRemoteDescription({ type: 'offer', sdp: offer })
    await pc.setLocalDescription(await pc.createAnswer())
    await iceGathered(pc)
  } catch (e) {
    peer.close()
    throw e
  }
  return { peer, sdp: pc.localDescription!.sdp }
}
