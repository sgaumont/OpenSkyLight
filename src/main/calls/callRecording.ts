import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CallRecordingMeta } from '@shared/calls'

/**
 * Diagnostic call recordings (v0.8.239), for finding where the Surface's call crackle is made. Off unless
 * someone puts a file named `record-next-call` (any extension) in `dir` — the folder the portable exe runs
 * from, which is the deploy share, so it can be done from the dev PC. The next call takes (deletes) the
 * flag, records the first RECORD_SECONDS of the tablet's microphone (what it sends + the raw mic) and
 * saves a WAV + JSON into `dir/call-recordings`. One flag = one call; the newest KEEP recordings stay.
 */
export const RECORD_FLAG = 'record-next-call'
export const RECORD_SECONDS = 45
const KEEP = 5

export function createCallRecording(dir: string) {
  const out = join(dir, 'call-recordings')
  return {
    /** the flag is there: delete it and record this call; null = don't record */
    take(): { seconds: number } | null {
      let names: string[]
      try {
        names = readdirSync(dir)
      } catch {
        return null
      }
      const flag = names.find((n) => n.toLowerCase().startsWith(RECORD_FLAG))
      if (!flag) return null
      try {
        rmSync(join(dir, flag))
      } catch {
        // a flag that can't be taken would record every call: don't
        return null
      }
      console.log(`[calls] recording this call's microphone (${RECORD_SECONDS} s) into ${out}`)
      return { seconds: RECORD_SECONDS }
    },
    save(wav: Uint8Array, meta: CallRecordingMeta): { file: string } {
      mkdirSync(out, { recursive: true })
      const name = `call-${meta.startedAt.replace(/[:.]/g, '-').slice(0, 19)}`
      writeFileSync(join(out, `${name}.wav`), wav)
      writeFileSync(join(out, `${name}.json`), JSON.stringify(meta, null, 2))
      const old = readdirSync(out)
        .filter((n) => /^call-.*\.wav$/.test(n))
        .sort()
        .slice(0, -KEEP)
      for (const n of old) {
        rmSync(join(out, n), { force: true })
        rmSync(join(out, n.replace(/\.wav$/, '.json')), { force: true })
      }
      console.log(`[calls] saved ${name}.wav (${Math.round(wav.byteLength / 1024)} KB)`)
      return { file: `${name}.wav` }
    }
  }
}

export type CallRecording = ReturnType<typeof createCallRecording>
