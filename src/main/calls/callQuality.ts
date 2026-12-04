import type { CallQualityReport, PhoneAudio } from '@shared/calls'

/** the phone's sound setup in one line (v0.8.218): "Pixel 8 mode=IN_COMMUNICATION aec=yes mic=VOICE_COMMUNICATION[AEC+NS] play=VOICE_COMMUNICATION" */
export function deviceLine(d: PhoneAudio): string {
  const mics = d.mics.map((m) => `${m.source}[${m.effects.join('+')}]${m.silenced ? '(silenced)' : ''}`).join(',')
  return `${d.model} sdk=${d.sdk} webview=${d.webview} mode=${d.mode} route=${d.route || '?'}${d.speakerphone ? '+speakerphone' : ''} aec=${d.aecAvailable ? 'yes' : 'no'} mic=${mics || 'none'} play=${d.players.join(',') || 'none'}`
}

/** How many reports are kept (both ends of the last few calls). */
export const CALL_QUALITY_KEEP = 12

/**
 * Call-quality reports (v0.8.217), in memory only: the tablet's own and the phone's (sent over the
 * call's data channel), each replaced by its newer update (same `sid` + side). Served at
 * GET /api/call-quality, newest first; a final report is also written to the console.
 */
export function createCallQualityLog(keep = CALL_QUALITY_KEEP) {
  const reports: CallQualityReport[] = []
  return {
    add(r: CallQualityReport): void {
      const i = reports.findIndex((x) => x.sid === r.sid && x.side === r.side)
      if (i >= 0) reports.splice(i, 1)
      reports.push(r)
      while (reports.length > keep) reports.shift()
      if (r.final) {
        const a = r.audioIn
        console.log(
          `[calls] quality ${r.side} ${r.video ? 'video' : 'voice'} ${r.seconds}s codec=${r.codec || '?'} lost=${a.lost}/${a.packets} ` +
            `concealed=${a.concealedMs}ms playout=${a.playoutMs}ms glitches=${r.glitchCount} rtt=${r.rttMs.avg}ms` +
            ` mic=${r.mic.levelAvg}${r.mic.floor !== undefined ? ` floor=${r.mic.floor}` : ''}` +
            (r.device ? ` | ${deviceLine(r.device)}` : '') +
            (r.camError ? ` | camera: ${r.camError}` : '')
        )
      }
    },
    /** newest first */
    list(): CallQualityReport[] {
      return [...reports].reverse()
    }
  }
}

export type CallQualityLog = ReturnType<typeof createCallQualityLog>
