/**
 * Sturdier call sound (v0.8.217; the user heard short crackles on the phone during video calls,
 * the phone in another room): Opus with redundancy (RED) comes first, the voice is marked high
 * priority, the picture is capped at VIDEO_MAX_BPS so it can't crowd the voice out, and the jitter
 * buffer keeps at least AUDIO_BUFFER_MS in hand. Used by callPeer.ts (phone app + tablet).
 */

/** the picture's ceiling (720p at 24 fps still looks fine at this on a phone or the tablet) */
export const VIDEO_MAX_BPS = 1_200_000
/** the least sound kept in hand against late packets (Wi-Fi power saving delivers them in bursts) */
export const AUDIO_BUFFER_MS = 100

/**
 * Opus with redundancy (RED, RFC 2198) first: each packet also carries the one before it, so a
 * single packet lost on a weak Wi-Fi link isn't heard. Both ends are Chromium; where RED isn't
 * offered nothing changes. The caller calls it before its offer, the answerer before its answer.
 */
export function preferRedAudio(pc: RTCPeerConnection): void {
  const caps = typeof RTCRtpReceiver !== 'undefined' ? RTCRtpReceiver.getCapabilities?.('audio') : null
  if (!caps) return
  const isRed = (c: RTCRtpCodec): boolean => c.mimeType.toLowerCase() === 'audio/red'
  if (!caps.codecs.some(isRed)) return
  const order = [...caps.codecs.filter(isRed), ...caps.codecs.filter((c) => !isRed(c))]
  for (const t of pc.getTransceivers()) {
    if (t.receiver.track.kind !== 'audio' || t.currentDirection === 'stopped') continue
    try {
      t.setCodecPreferences(order)
    } catch {
      // this WebView won't take it: plain Opus
    }
  }
}

/** Once connected: the voice goes first, the picture has a ceiling, the jitter buffer a floor. */
export async function tuneMedia(pc: RTCPeerConnection): Promise<void> {
  for (const sender of pc.getSenders()) {
    const kind = sender.track?.kind
    if (!kind) continue
    try {
      const p = sender.getParameters()
      if (!p.encodings?.length) continue
      for (const e of p.encodings) {
        if (kind === 'audio') {
          // bitrate share between our streams; networkPriority marks the packets (DSCP) where the OS allows
          e.priority = 'high'
          e.networkPriority = 'high'
        } else {
          e.maxBitrate = VIDEO_MAX_BPS
        }
      }
      await sender.setParameters(p)
    } catch {
      // not supported here: the defaults stay
    }
  }
  for (const receiver of pc.getReceivers()) {
    // Chromium 114+; elsewhere it's just an unused property
    if (receiver.track.kind === 'audio') (receiver as RTCRtpReceiver & { jitterBufferTarget?: number | null }).jitterBufferTarget = AUDIO_BUFFER_MS
  }
}
