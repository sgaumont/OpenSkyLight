import type { CallQualityGlitch, CallQualityReport } from './calls'

/**
 * Call quality (v0.8.217): turns WebRTC getStats() snapshots, taken every 2 s, into one report of
 * how the call sounded at this end. Pure (no DOM): the unit tests feed it made-up snapshots, and
 * the phone app + tablet run it during a call from companion lib/callStats.ts (`watchQuality`).
 *
 * A "glitch" is a 2 s window where the other side's voice was made up (lost / late packets), the
 * speaker ran dry (this device didn't keep up), or packets went missing. Which one it was tells a
 * Wi-Fi problem from a busy device.
 */

/** this end's report; `side` is filled in by the tablet, which knows which end is which */
export type CallQuality = Omit<CallQualityReport, 'side'>

/** one RTCStats entry (the fields we read; Chromium has more) */
export type Stat = { id: string; type: string; kind?: string; [k: string]: unknown }

/** a window this bad is a glitch */
const GLITCH_CONCEALED_MS = 40
const GLITCH_PLAYOUT_MS = 20
const MAX_GLITCHES = 60

/**
 * Mic noise (v0.8.237): the mic's "floor" is its quietest 2 s window of the last MIC_FLOOR_WINDOWS
 * (30 s). A conversation has pauses here while the other side talks, so a floor this loud means the mic sends constant noise (static, or a loud
 * TV / music next to it): the Surface's mic level turned way up gave static at RMS 0.2–0.3 all call; a quiet
 * moment on a good mic is ≈0.001–0.005. (Steady white noise is pulled down to ≈0.07 by Chromium's noise
 * suppressor within a minute; the Surface's static wasn't.)
 */
export const MIC_FLOOR_WINDOWS = 15
export const MIC_NOISE_FLOOR = 0.05
/** the mic's floor says it's sending static */
export const micIsNoisy = (q: Pick<CallQuality, 'mic'>): boolean => (q.mic.floor ?? 0) >= MIC_NOISE_FLOOR

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const r1 = (v: number): number => Math.round(v * 10) / 10
const r4 = (v: number): number => Math.round(v * 10_000) / 10_000
/** RMS level from WebRTC's totalAudioEnergy (sum of level² × seconds) over totalSamplesDuration */
const rms = (energy: number, seconds: number): number => (seconds > 0 && energy > 0 ? r4(Math.sqrt(energy / seconds)) : 0)
const ms = (seconds: number): number => Math.round(seconds * 1000)

interface Counters {
  packets: number
  lost: number
  /** samples of the other side's voice made up, not counting made-up silence */
  concealed: number
  stretched: number
  /** seconds the speaker made up */
  playout: number
  /** their sound: totalAudioEnergy and totalSamplesDuration */
  energy: number
  duration: number
}

export class QualityMeter {
  private first: { at: number; bytesIn: number; bytesOut: number } | null = null
  private lastAt = 0
  private prev: Counters | null = null
  private now: Counters = { packets: 0, lost: 0, concealed: 0, stretched: 0, playout: 0, energy: 0, duration: 0 }
  private level = 0
  private mic = { level: 0, energy: 0, duration: 0 }
  private prevMic: { energy: number; duration: number } | null = null
  /** the mic's level in each 2 s window, the last MIC_FLOOR_WINDOWS */
  private micWindows: number[] = []
  private rate = 48_000
  private concealEvents = 0
  private playoutEvents = 0
  private jitterMax = 0
  private buffer = 0
  private rttSum = 0
  private rttCount = 0
  private rttMax = 0
  private rtt = 0
  private jitter = 0
  private bytesIn = 0
  private bytesOut = 0
  private audioOut = { packets: 0, bytes: 0 }
  private codec = ''
  private videoCodec = ''
  private path = ''
  private videoIn: CallQuality['videoIn'] = null
  private videoOut: CallQuality['videoOut'] = null
  private echo: CallQuality['echo'] = { returnLossDb: null, enhancementDb: null }
  private glitches: CallQualityGlitch[] = []
  private glitchCount = 0

  constructor(
    private readonly sid: string,
    private readonly video: boolean
  ) {}

  /**
   * One getStats() snapshot; `at` in ms. `sendCodec`: the audio codec negotiated for sending (the
   * sender's first codec, e.g. "audio/red"), since the stats name the Opus inside RED.
   */
  add(stats: Iterable<Stat>, at: number, sendCodec?: string): void {
    if (sendCodec) this.codec = sendCodec.replace(/^audio\//i, '').toLowerCase()
    const byId = new Map<string, Stat>()
    for (const s of stats) byId.set(s.id, s)
    let bytesIn = 0
    let bytesOut = 0
    let pairId: string | null = null
    for (const s of byId.values()) {
      if (s.type === 'transport' && typeof s.selectedCandidatePairId === 'string') pairId = s.selectedCandidatePairId
    }
    for (const s of byId.values()) {
      if (s.type === 'inbound-rtp' && s.kind === 'audio') {
        const codec = typeof s.codecId === 'string' ? byId.get(s.codecId) : undefined
        if (codec) {
          if (!sendCodec) this.codec = String(codec.mimeType ?? '').replace(/^audio\//i, '').toLowerCase()
          if (num(codec.clockRate) > 0) this.rate = num(codec.clockRate)
        }
        this.now.packets = num(s.packetsReceived)
        this.now.lost = Math.max(0, num(s.packetsLost))
        this.now.concealed = Math.max(0, num(s.concealedSamples) - num(s.silentConcealedSamples))
        this.now.stretched = num(s.insertedSamplesForDeceleration) + num(s.removedSamplesForAcceleration)
        this.now.energy = num(s.totalAudioEnergy)
        this.now.duration = num(s.totalSamplesDuration)
        this.level = num(s.audioLevel)
        this.concealEvents = num(s.concealmentEvents)
        this.jitter = num(s.jitter)
        this.jitterMax = Math.max(this.jitterMax, this.jitter)
        const emitted = num(s.jitterBufferEmittedCount)
        if (emitted > 0) this.buffer = num(s.jitterBufferDelay) / emitted
        bytesIn += num(s.bytesReceived)
      } else if (s.type === 'media-playout' && (s.kind === undefined || s.kind === 'audio')) {
        this.now.playout = num(s.synthesizedSamplesDuration)
        this.playoutEvents = num(s.synthesizedSamplesEvents)
      } else if (s.type === 'media-source' && s.kind === 'audio') {
        this.mic = { level: num(s.audioLevel), energy: num(s.totalAudioEnergy), duration: num(s.totalSamplesDuration) }
        this.echo = {
          returnLossDb: typeof s.echoReturnLoss === 'number' ? r1(s.echoReturnLoss) : null,
          enhancementDb: typeof s.echoReturnLossEnhancement === 'number' ? r1(s.echoReturnLossEnhancement) : null
        }
      } else if (s.type === 'inbound-rtp' && s.kind === 'video') {
        bytesIn += num(s.bytesReceived)
        this.videoIn = { kbps: 0, fps: r1(num(s.framesPerSecond)), freezes: num(s.freezeCount), framesDropped: num(s.framesDropped) }
      } else if (s.type === 'outbound-rtp' && s.kind === 'video') {
        bytesOut += num(s.bytesSent)
        const codec = typeof s.codecId === 'string' ? byId.get(s.codecId) : undefined
        if (codec) this.videoCodec = String(codec.mimeType ?? '').replace(/^video\//i, '').toLowerCase()
        const lim = (s.qualityLimitationDurations ?? {}) as Record<string, unknown>
        this.videoOut = {
          kbps: 0,
          fps: r1(num(s.framesPerSecond)),
          width: num(s.frameWidth),
          height: num(s.frameHeight),
          cpuLimitedS: r1(num(lim.cpu)),
          bandwidthLimitedS: r1(num(lim.bandwidth))
        }
      } else if (s.type === 'outbound-rtp' && s.kind === 'audio') {
        bytesOut += num(s.bytesSent)
        this.audioOut = { packets: num(s.packetsSent), bytes: num(s.bytesSent) }
      }
    }
    // the network path in use: its round trip, and what kind of link it is
    const pair = pairId ? byId.get(pairId) : [...byId.values()].find((s) => s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded')
    if (pair) {
      this.rtt = num(pair.currentRoundTripTime)
      if (this.rtt > 0) {
        this.rttSum += this.rtt
        this.rttCount += 1
        this.rttMax = Math.max(this.rttMax, this.rtt)
      }
      const local = typeof pair.localCandidateId === 'string' ? byId.get(pair.localCandidateId) : undefined
      const remote = typeof pair.remoteCandidateId === 'string' ? byId.get(pair.remoteCandidateId) : undefined
      if (local) {
        this.path = [local.candidateType, local.protocol, local.networkType, remote ? `→ ${String(remote.candidateType ?? '')}` : '']
          .filter((x) => typeof x === 'string' && x)
          .join(' ')
          .slice(0, 120)
      }
    }
    this.bytesIn = bytesIn
    this.bytesOut = bytesOut
    if (!this.first) this.first = { at, bytesIn, bytesOut }
    this.lastAt = at

    if (this.prev) {
      const lost = Math.max(0, this.now.lost - this.prev.lost)
      const concealedMs = Math.round(((this.now.concealed - this.prev.concealed) / this.rate) * 1000)
      const stretchMs = Math.round(((this.now.stretched - this.prev.stretched) / this.rate) * 1000)
      const playoutMs = ms(this.now.playout - this.prev.playout)
      if (concealedMs >= GLITCH_CONCEALED_MS || playoutMs >= GLITCH_PLAYOUT_MS || lost > 0) {
        this.glitchCount += 1
        this.glitches.push({
          t: Math.round((at - this.first.at) / 1000),
          lost,
          concealedMs: Math.max(0, concealedMs),
          playoutMs: Math.max(0, playoutMs),
          stretchMs: Math.max(0, stretchMs),
          jitterMs: ms(this.jitter),
          rttMs: ms(this.rtt),
          inLevel: rms(this.now.energy - this.prev.energy, this.now.duration - this.prev.duration)
        })
        if (this.glitches.length > MAX_GLITCHES) this.glitches.shift()
      }
    }
    this.prev = { ...this.now }

    // the mic's level in this window (only once it has run a while: a muted or missing mic adds no time)
    if (this.prevMic && this.mic.duration - this.prevMic.duration >= 0.5) {
      this.micWindows.push(rms(this.mic.energy - this.prevMic.energy, this.mic.duration - this.prevMic.duration))
      if (this.micWindows.length > MIC_FLOOR_WINDOWS) this.micWindows.shift()
    }
    this.prevMic = { energy: this.mic.energy, duration: this.mic.duration }
  }

  report(final: boolean, at = new Date()): CallQuality {
    const seconds = this.first ? Math.max(0, (this.lastAt - this.first.at) / 1000) : 0
    const kbps = (bytes: number, from: number): number => (seconds > 0 ? Math.round(((bytes - from) * 8) / seconds / 1000) : 0)
    // the two video directions share the byte totals with their audio; audio is ~30-60 kbps of it
    return {
      sid: this.sid,
      at: at.toISOString(),
      video: this.video,
      final,
      seconds: Math.round(seconds),
      codec: this.codec,
      videoCodec: this.videoCodec,
      path: this.path,
      rttMs: { avg: this.rttCount ? ms(this.rttSum / this.rttCount) : 0, max: ms(this.rttMax) },
      audioIn: {
        packets: this.now.packets,
        lost: this.now.lost,
        concealedMs: Math.round((this.now.concealed / this.rate) * 1000),
        concealEvents: this.concealEvents,
        jitterMaxMs: ms(this.jitterMax),
        bufferMs: ms(this.buffer),
        playoutMs: ms(this.now.playout),
        playoutEvents: this.playoutEvents,
        stretchMs: Math.round((this.now.stretched / this.rate) * 1000),
        level: r4(this.level),
        levelAvg: rms(this.now.energy, this.now.duration),
        durationS: Math.round(this.now.duration)
      },
      mic: {
        level: r4(this.mic.level),
        levelAvg: rms(this.mic.energy, this.mic.duration),
        ...(this.micWindows.length >= MIC_FLOOR_WINDOWS ? { floor: Math.min(...this.micWindows) } : {})
      },
      audioOut: {
        packets: this.audioOut.packets,
        bytesPerPacket: this.audioOut.packets > 0 ? Math.round(this.audioOut.bytes / this.audioOut.packets) : 0
      },
      videoIn: this.videoIn ? { ...this.videoIn, kbps: kbps(this.bytesIn, this.first?.bytesIn ?? 0) } : null,
      videoOut: this.videoOut ? { ...this.videoOut, kbps: kbps(this.bytesOut, this.first?.bytesOut ?? 0) } : null,
      echo: this.echo,
      glitchCount: this.glitchCount,
      glitches: [...this.glitches]
    }
  }
}
