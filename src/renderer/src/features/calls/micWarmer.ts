/**
 * Keep the tablet's microphone switched on (v0.8.240; user's choice). The Surface's mic swings at 10–20 Hz
 * for ~20 s every time it's switched on — hard enough to clip (raw mic pinned at −0.51 thousands of times a
 * second), which chops the voice riding on it: the phone heard crackle for the first ~20 s of every call
 * (found with v0.8.239's recording). Holding one stream open from start-up means the swing happens once,
 * at boot, and each call's own capture joins a mic that has already settled.
 *
 * Nothing is sent or recorded: the track isn't connected to anything. No processing on it (cheapest).
 * Windows shows the microphone as in use the whole time. Re-opened when Windows ends it (sleep, unplug) or
 * the default microphone changes. `<html data-mic-warm="on|off">` says which (checks).
 */
const RAW: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }

let stream: MediaStream | null = null
let retry: ReturnType<typeof setTimeout> | null = null
let started = false

const show = (on: boolean): void => {
  document.documentElement.dataset.micWarm = on ? 'on' : 'off'
}

function later(ms: number): void {
  if (retry) clearTimeout(retry)
  retry = setTimeout(() => {
    retry = null
    void open()
  }, ms)
}

async function open(): Promise<void> {
  if (stream) return
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: RAW, video: false })
    const track = s.getAudioTracks()[0]
    if (!track) {
      s.getTracks().forEach((t) => t.stop())
      return later(60_000)
    }
    stream = s
    show(true)
    track.addEventListener('ended', () => {
      if (stream !== s) return
      stream = null
      show(false)
      later(5_000)
    })
  } catch {
    show(false)
    later(60_000)
  }
}

/** the default microphone is now a different device than the one we hold */
async function defaultChanged(): Promise<boolean> {
  const held = stream?.getAudioTracks()[0]?.getSettings().groupId
  if (!held) return true
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [])
  const def = devices.find((d) => d.kind === 'audioinput' && d.deviceId === 'default') ?? devices.find((d) => d.kind === 'audioinput')
  return !!def && def.groupId !== held
}

/** start once (the tablet's calls module does, at load) */
export function keepMicWarm(): void {
  if (started || !navigator.mediaDevices?.getUserMedia) return
  started = true
  void open()
  navigator.mediaDevices.addEventListener('devicechange', () => {
    void defaultChanged().then((changed) => {
      if (!changed) return
      stream?.getTracks().forEach((t) => t.stop())
      stream = null
      show(false)
      later(1_000)
    })
  })
}
