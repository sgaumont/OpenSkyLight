import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCallRecording, RECORD_SECONDS } from '../../src/main/calls/callRecording'
import { callRecordingSchema } from '../../src/shared/ipc/schemas'
import type { CallRecordingMeta } from '../../src/shared/calls'

const meta = (startedAt: string): CallRecordingMeta => ({
  startedAt,
  sampleRate: 48000,
  seconds: 45,
  channels: ['sent', 'raw'],
  gaps: [],
  clockS: 45,
  video: false,
  marks: [{ atS: 1.2, what: "Mom's phone: active" }],
  sentSettings: '{}',
  rawSettings: '{}'
})

describe('diagnostic call recordings (v0.8.239)', () => {
  it('records only when the flag file is there, and only once', () => {
    const dir = mkdtempSync(join(tmpdir(), 'osl-rec-'))
    const rec = createCallRecording(dir)
    expect(rec.take()).toBeNull()
    writeFileSync(join(dir, 'record-next-call.txt'), '') // Notepad adds .txt
    expect(rec.take()).toEqual({ seconds: RECORD_SECONDS })
    expect(existsSync(join(dir, 'record-next-call.txt'))).toBe(false)
    expect(rec.take()).toBeNull()
  })

  it('saves the WAV + notes and keeps the newest five', () => {
    const dir = mkdtempSync(join(tmpdir(), 'osl-rec-'))
    const rec = createCallRecording(dir)
    for (let i = 0; i < 7; i++) {
      const at = `2026-12-04T15:2${i}:00.000Z`
      expect(rec.save(new Uint8Array(100), meta(at)).file).toBe(`call-2026-12-04T15-2${i}-00.wav`)
    }
    const files = readdirSync(join(dir, 'call-recordings')).sort()
    expect(files.filter((f) => f.endsWith('.wav'))).toHaveLength(5)
    expect(files.filter((f) => f.endsWith('.json'))).toHaveLength(5)
    expect(files[0]).toBe('call-2026-12-04T15-22-00.json')
  })

  it('the IPC schema takes bytes and bounded notes', () => {
    expect(callRecordingSchema.safeParse({ wav: new Uint8Array(1000), meta: meta('2026-12-04T15:20:00.000Z') }).success).toBe(true)
    expect(callRecordingSchema.safeParse({ wav: new Uint8Array(10), meta: meta('x') }).success).toBe(false)
    expect(callRecordingSchema.safeParse({ wav: 'abc', meta: meta('x') }).success).toBe(false)
  })
})
