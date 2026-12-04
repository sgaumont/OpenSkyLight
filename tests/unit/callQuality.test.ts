import { describe, expect, it } from 'vitest'
import { MIC_FLOOR_WINDOWS, MIC_NOISE_FLOOR, micIsNoisy, QualityMeter } from '../../src/shared/callQuality'
import { createCallQualityLog, deviceLine } from '../../src/main/calls/callQuality'
import { callQualitySchema } from '../../src/shared/ipc/schemas'
import type { CallQualityReport, PhoneAudio } from '../../src/shared/calls'

/** A Chromium-like getStats() snapshot of a video call; counters are cumulative, like the real ones. */
function snapshot(o: {
  packets: number
  lost?: number
  concealed?: number
  silent?: number
  playout?: number
  jitter?: number
  rtt?: number
  bytesIn?: number
  bytesOut?: number
  cpu?: number
  codec?: string
  /** our mic's totalAudioEnergy so far (default: RMS 0.01 the whole time) */
  micEnergy?: number
}) {
  return [
    { id: 'T1', type: 'transport', selectedCandidatePairId: 'CP1' },
    { id: 'CP1', type: 'candidate-pair', localCandidateId: 'L1', remoteCandidateId: 'R1', currentRoundTripTime: o.rtt ?? 0.02, nominated: true, state: 'succeeded' },
    { id: 'L1', type: 'local-candidate', candidateType: 'host', protocol: 'udp', networkType: 'wifi' },
    { id: 'R1', type: 'remote-candidate', candidateType: 'host', protocol: 'udp' },
    { id: 'CA', type: 'codec', mimeType: `audio/${o.codec ?? 'red'}`, clockRate: 48000 },
    { id: 'CV', type: 'codec', mimeType: 'video/VP8', clockRate: 90000 },
    {
      id: 'IA',
      type: 'inbound-rtp',
      kind: 'audio',
      codecId: 'CA',
      packetsReceived: o.packets,
      packetsLost: o.lost ?? 0,
      concealedSamples: o.concealed ?? 0,
      silentConcealedSamples: o.silent ?? 0,
      concealmentEvents: 0,
      insertedSamplesForDeceleration: 0,
      removedSamplesForAcceleration: 0,
      jitter: o.jitter ?? 0.005,
      jitterBufferDelay: 4_800,
      jitterBufferEmittedCount: 48_000,
      bytesReceived: 0,
      // their voice at RMS 0.05 for every second so far (energy = level² × seconds), 0.08 right now
      audioLevel: 0.08,
      totalAudioEnergy: 0.0025 * (o.packets / 50),
      totalSamplesDuration: o.packets / 50
    },
    { id: 'OA', type: 'outbound-rtp', kind: 'audio', packetsSent: o.packets, bytesSent: o.packets * 84 },
    { id: 'MP', type: 'media-playout', kind: 'audio', synthesizedSamplesDuration: o.playout ?? 0, synthesizedSamplesEvents: o.playout ? 1 : 0 },
    { id: 'MS', type: 'media-source', kind: 'audio', echoReturnLoss: 12.34, echoReturnLossEnhancement: 20.06, audioLevel: 0.002, totalAudioEnergy: o.micEnergy ?? 0.0001 * (o.packets / 50), totalSamplesDuration: o.packets / 50 },
    { id: 'IV', type: 'inbound-rtp', kind: 'video', bytesReceived: o.bytesIn ?? 0, framesPerSecond: 24, freezeCount: 0, framesDropped: 1 },
    {
      id: 'OV',
      type: 'outbound-rtp',
      kind: 'video',
      codecId: 'CV',
      bytesSent: o.bytesOut ?? 0,
      framesPerSecond: 23.96,
      frameWidth: 1280,
      frameHeight: 720,
      qualityLimitationDurations: { none: 10, cpu: o.cpu ?? 0, bandwidth: 0, other: 0 }
    }
  ]
}

describe('call quality meter (v0.8.217)', () => {
  it('reads the codec, path, round trip, picture and echo numbers', () => {
    const m = new QualityMeter('abcd1234', true)
    m.add(snapshot({ packets: 0 }), 0)
    m.add(snapshot({ packets: 500, rtt: 0.04, bytesIn: 250_000, bytesOut: 300_000 - 500 * 84 }), 10_000)
    const r = m.report(false, new Date('2026-12-02T18:00:00Z'))
    expect(r).toMatchObject({
      sid: 'abcd1234',
      video: true,
      final: false,
      seconds: 10,
      codec: 'red',
      videoCodec: 'vp8',
      path: 'host udp wifi → host',
      rttMs: { avg: 30, max: 40 },
      echo: { returnLossDb: 12.3, enhancementDb: 20.1 },
      glitchCount: 0
    })
    expect(r.audioIn.bufferMs).toBe(100)
    expect(r.audioOut).toEqual({ packets: 500, bytesPerPacket: 84 })
    // RMS from energy over duration: their voice 0.05 on average (0.08 now), our mic 0.01
    expect(r.audioIn).toMatchObject({ level: 0.08, levelAvg: 0.05, durationS: 10 })
    expect(r.mic).toEqual({ level: 0.002, levelAvg: 0.01 })
    // 250 000 bytes in 10 s = 200 kbps; 300 000 out = 240 kbps
    expect(r.videoIn).toMatchObject({ kbps: 200, fps: 24, framesDropped: 1 })
    expect(r.videoOut).toMatchObject({ kbps: 240, width: 1280, height: 720 })
  })

  it('the codec is the one negotiated for sending (the stats name the Opus inside RED)', () => {
    const m = new QualityMeter('abcd1234', false)
    m.add(snapshot({ packets: 0, codec: 'opus' }), 0, 'audio/red')
    expect(m.report(false).codec).toBe('red')
    const plain = new QualityMeter('abcd1234', false)
    plain.add(snapshot({ packets: 0, codec: 'opus' }), 0)
    expect(plain.report(false).codec).toBe('opus')
  })

  it('a window with made-up voice, a dry speaker or lost packets is a glitch; a clean one is not', () => {
    const m = new QualityMeter('abcd1234', true)
    m.add(snapshot({ packets: 0 }), 0)
    m.add(snapshot({ packets: 100 }), 2_000) // clean
    // 4 800 samples at 48 kHz = 100 ms made up, 3 packets lost
    m.add(snapshot({ packets: 197, lost: 3, concealed: 4_800, jitter: 0.09 }), 4_000)
    m.add(snapshot({ packets: 297, lost: 3, concealed: 4_800 }), 6_000) // clean again
    // made-up silence isn't a glitch (nobody hears it)
    m.add(snapshot({ packets: 397, lost: 3, concealed: 14_400, silent: 9_600 }), 8_000)
    // the speaker ran dry for 30 ms (a busy device), nothing lost
    m.add(snapshot({ packets: 497, lost: 3, concealed: 14_400, silent: 9_600, playout: 0.03 }), 10_000)
    const r = m.report(true)
    expect(r.glitchCount).toBe(2)
    expect(r.glitches[0]).toEqual({ t: 4, lost: 3, concealedMs: 100, playoutMs: 0, stretchMs: 0, jitterMs: 90, rttMs: 20, inLevel: 0.05 })
    expect(r.glitches[1]).toMatchObject({ t: 10, lost: 0, concealedMs: 0, playoutMs: 30 })
    expect(r.audioIn).toMatchObject({ packets: 497, lost: 3, concealedMs: 100, playoutMs: 30, jitterMaxMs: 90 })
  })

  it('keeps the last 60 glitches but counts them all', () => {
    const m = new QualityMeter('abcd1234', false)
    m.add(snapshot({ packets: 0 }), 0)
    for (let i = 1; i <= 70; i++) m.add(snapshot({ packets: i * 100, lost: i }), i * 2_000)
    const r = m.report(true)
    expect(r.glitchCount).toBe(70)
    expect(r.glitches).toHaveLength(60)
    expect(r.glitches[59].t).toBe(140)
  })

  it('a report passes the IPC schema once the tablet says whose it is', () => {
    const m = new QualityMeter('abcd1234', true)
    m.add(snapshot({ packets: 0 }), 0)
    m.add(snapshot({ packets: 100, lost: 2, concealed: 3_000 }), 2_000)
    const report = { ...m.report(true), side: 'phone' as const }
    expect(callQualitySchema.safeParse(report).success).toBe(true)
    expect(callQualitySchema.safeParse({ ...report, side: 'laptop' }).success).toBe(false)
    expect(callQualitySchema.safeParse({ ...report, seconds: -1 }).success).toBe(false)
    expect(callQualitySchema.safeParse({ ...report, glitches: Array(61).fill(report.glitches[0]) }).success).toBe(false)
  })

  it("why the camera didn't open rides along, bounded (v0.8.236)", () => {
    const m = new QualityMeter('abcd1234', true)
    m.add(snapshot({ packets: 0 }), 0)
    const camError = 'NotReadableError: Could not start video source (cameras listed: 2)'
    const parsed = callQualitySchema.safeParse({ ...m.report(true), side: 'tablet' as const, camError })
    expect(parsed.success && parsed.data.camError).toBe(camError)
    expect(callQualitySchema.safeParse({ ...m.report(true), camError: 'x'.repeat(201) }).success).toBe(false)
  })

  it('the mic floor is the quietest 2 s of the last 30 s; static all along is noisy, talking with pauses is not (v0.8.237)', () => {
    /** a call whose mic is at these RMS levels, one per 2 s window */
    const run = (levels: number[]) => {
      const m = new QualityMeter('abcd1234', true)
      let energy = 0
      m.add(snapshot({ packets: 0, micEnergy: 0 }), 0)
      levels.forEach((l, i) => {
        energy += l * l * 2
        m.add(snapshot({ packets: (i + 1) * 100, micEnergy: energy }), (i + 1) * 2_000)
      })
      return m.report(false)
    }
    const fill = (n: number, ...levels: number[]) => Array.from({ length: n }, (_, i) => levels[i % levels.length])
    // not before 30 s
    expect(run(fill(MIC_FLOOR_WINDOWS - 1, 0.3)).mic.floor).toBeUndefined()
    // the Surface at full mic level: static the whole call
    const statik = run(fill(MIC_FLOOR_WINDOWS + 1, 0.3, 0.25, 0.21, 0.28))
    expect(statik.mic.floor).toBeCloseTo(0.21, 3)
    expect(micIsNoisy(statik)).toBe(true)
    // someone talking loudly, quiet for a moment while the other side talks
    const talk = run([...fill(MIC_FLOOR_WINDOWS, 0.15, 0.2, 0.12), 0.01, 0.2])
    expect(talk.mic.floor).toBeCloseTo(0.01, 3)
    expect(micIsNoisy(talk)).toBe(false)
    // the static went away (mic level turned down): the oldest windows roll off
    const fixed = run([...fill(MIC_FLOOR_WINDOWS, 0.3), 0.01, 0.01])
    expect(micIsNoisy(fixed)).toBe(false)
    // just under the line isn't noisy; an older app's report (no floor) never is
    expect(micIsNoisy({ mic: { level: 0, levelAvg: 0, floor: MIC_NOISE_FLOOR - 0.001 } })).toBe(false)
    expect(micIsNoisy({ mic: { level: 0.5, levelAvg: 0.5 } })).toBe(false)
    // and it passes the IPC schema
    expect(callQualitySchema.safeParse({ ...statik, side: 'tablet' }).success).toBe(true)
  })

  it("the phone app's sound setup rides along, bounded (v0.8.218)", () => {
    const m = new QualityMeter('abcd1234', true)
    m.add(snapshot({ packets: 0 }), 0)
    const report = { ...m.report(true), side: 'phone' as const, device: PHONE }
    const parsed = callQualitySchema.safeParse(report)
    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.device).toEqual(PHONE)
    expect(callQualitySchema.safeParse({ ...report, device: { ...PHONE, model: 'x'.repeat(81) } }).success).toBe(false)
    expect(callQualitySchema.safeParse({ ...report, device: { ...PHONE, players: Array(13).fill('MEDIA') } }).success).toBe(false)
    expect(callQualitySchema.safeParse({ ...report, device: { ...PHONE, mics: [{ source: 'MIC', effects: Array(9).fill('NS'), silenced: false }] } }).success).toBe(false)
    expect(deviceLine(PHONE)).toBe(
      'Google Pixel 8 sdk=35 webview=142.0.7444.51 mode=IN_COMMUNICATION route=SPEAKER aec=yes mic=VOICE_COMMUNICATION[AEC (Acoustic Echo Canceler)+NS] play=VOICE_COMMUNICATION,MEDIA'
    )
  })
})

const PHONE: PhoneAudio = {
  model: 'Google Pixel 8',
  sdk: 35,
  webview: '142.0.7444.51',
  mode: 'IN_COMMUNICATION',
  route: 'SPEAKER',
  speakerphone: false,
  aecAvailable: true,
  mics: [{ source: 'VOICE_COMMUNICATION', effects: ['AEC (Acoustic Echo Canceler)', 'NS'], silenced: false }],
  players: ['VOICE_COMMUNICATION', 'MEDIA']
}

describe('call quality log (v0.8.217)', () => {
  const report = (sid: string, side: 'tablet' | 'phone', seconds: number): CallQualityReport => ({
    sid,
    side,
    at: '2026-12-02T18:00:00.000Z',
    video: true,
    final: false,
    seconds,
    codec: 'red',
    videoCodec: 'vp8',
    path: '',
    rttMs: { avg: 0, max: 0 },
    audioIn: { packets: 0, lost: 0, concealedMs: 0, concealEvents: 0, jitterMaxMs: 0, bufferMs: 0, playoutMs: 0, playoutEvents: 0, stretchMs: 0, level: 0, levelAvg: 0, durationS: 0 },
    mic: { level: 0, levelAvg: 0 },
    audioOut: { packets: 0, bytesPerPacket: 0 },
    videoIn: null,
    videoOut: null,
    echo: { returnLossDb: null, enhancementDb: null },
    glitchCount: 0,
    glitches: []
  })

  it('a newer update of the same end replaces it; newest first; keeps the last few', () => {
    const log = createCallQualityLog(3)
    log.add(report('call1tab', 'tablet', 10))
    log.add(report('call1pho', 'phone', 10))
    log.add(report('call1tab', 'tablet', 20))
    expect(log.list().map((r) => [r.sid, r.seconds])).toEqual([
      ['call1tab', 20],
      ['call1pho', 10]
    ])
    log.add(report('call2tab', 'tablet', 5))
    log.add(report('call2pho', 'phone', 5))
    expect(log.list().map((r) => r.sid)).toEqual(['call2pho', 'call2tab', 'call1tab'])
  })
})
