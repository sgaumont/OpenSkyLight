/**
 * Voice calls between the tablet and one phone (v0.8.214, step 1: the phone's app is open).
 * Audio goes straight between the two (WebRTC); these signals travel through the tablet: the
 * phone POSTs /api/call and listens on /api/events, the tablet's screen uses `call:*` IPC.
 * Non-trickle: the invite carries the caller's whole offer, the accept the callee's whole answer.
 */

/** The callee rings every this often… */
export const CALL_RING_MS = 3_000
/** …for up to this long; then the call ends as "no answer" (user's rule) and a new one can start. */
export const CALL_TIMEOUT_MS = 30_000

export type CallEndReason = 'declined' | 'no-answer' | 'hung-up' | 'busy' | 'unavailable' | 'failed'

export type CallSignal =
  /**
   * video (v0.8.216): a video call; both ends start with their camera on. `with` (v0.8.221): a
   * group call, the names of the others the tablet is calling too ("with Dad and Grandma").
   */
  | { t: 'invite'; id: string; sdp: string; video?: boolean; with?: string[] }
  | { t: 'accept'; id: string; sdp: string }
  | { t: 'decline'; id: string }
  | { t: 'end'; id: string; reason: CallEndReason }

/** A phone with Family Skyview open right now (it can be called). */
export interface CallPhone {
  id: string
  name: string
  /**
   * v0.8.224: paired with a calls-only code (the grandparents): it can call the tablet and be
   * called, nothing else. Its id and name come from that pairing on the tablet, never the phone.
   */
  callsOnly?: boolean
}

/** What the family's phones call the tablet (v0.8.215, the user's choice). */
export const HOME_NAME = 'Home'
/** What a calls-only phone (the grandparents', v0.8.224) calls the tablet (the user's choice). */
export const CALLS_ONLY_HOME_NAME = 'Family'

const CALLS_ID_PREFIX = 'calls-'

/** A calls-only phone's id for calls: made from its pairing, so removing the pairing finds it. */
export function callsOnlyPhoneId(pairingId: string): string {
  return CALLS_ID_PREFIX + pairingId
}

/**
 * Is this a calls-only phone's id? Only the tablet hands these out (from the pairing): a phone
 * can't claim one (the companion server refuses such an X-Phone-Id), so the id alone tells.
 */
export function isCallsOnlyPhoneId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(CALLS_ID_PREFIX)
}

/** Is this phone a calls-only one (by its flag or its id)? */
export function isCallsOnly(phone: { id?: string; callsOnly?: boolean } | null | undefined): boolean {
  return !!phone?.callsOnly || isCallsOnlyPhoneId(phone?.id)
}

/** The tablet's name on that phone's screens, ring and group calls. */
export function homeNameFor(phone: { id?: string; callsOnly?: boolean } | null | undefined): string {
  return isCallsOnly(phone) ? CALLS_ONLY_HOME_NAME : HOME_NAME
}

/** A calls-only phone (the grandparents', v0.8.224) as the tablet's Settings lists it. */
export interface CallsOnlyPhoneDto {
  /** the pairing's id (its phone's call id is callsOnlyPhoneId(id)) */
  id: string
  name: string
  createdAt: string
  /** its app is connected to the tablet right now */
  online: boolean
  /** last time its app reached the tablet (ISO, to within half a day), null = not yet */
  lastSeen: string | null
  /** the tablet can ring it with the app closed (its Firebase token is known) */
  canRing: boolean
}

/** A phone in the tablet's "Call a phone" list (v0.8.215: closed ones too, when they can be rung). */
export interface CallPhoneEntry extends CallPhone {
  /** the app is open (connected) right now */
  online: boolean
}

/**
 * Group calls (v0.8.221): the tablet calls several phones at once (or adds one to a call). Every
 * phone still has one connection, to the tablet; the tablet sends each phone a mix of its own
 * microphone and the other phones (never that phone's own voice), and tells each phone who's on
 * the call over the call's "ctl" data channel ({ room: RoomInfo }). A phone asks to add someone
 * with { add: phoneId } and says it muted with { muted: boolean } on the same channel.
 */
export const MAX_ROOM_PHONES = 6

/** The tablet itself, as a member of a group call (the phones show it as "Home"). */
export const HOME_MEMBER_ID = 'home'

export interface RoomMember {
  /** a phone's id, or HOME_MEMBER_ID */
  id: string
  name: string
  /** still ringing, or on the call */
  state: 'ringing' | 'on'
  muted: boolean
  /** talking right now */
  talking: boolean
}

/** What the tablet tells each phone on the call: everyone else on it, and who could be added. */
export interface RoomInfo {
  members: RoomMember[]
  addable: CallPhone[]
}

/** What each end says when a call ends. */
export const END_TEXT: Record<CallEndReason, string> = {
  declined: 'Call declined',
  'no-answer': 'No answer',
  'hung-up': 'Call ended',
  busy: 'Busy on another call',
  unavailable: "That phone can't be reached right now",
  failed: "The call couldn't connect"
}

/** Phone ids are made on the phone (a random id kept in its storage). */
export const PHONE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/

/**
 * How a call went, as one end measured it (v0.8.217): every 10 s and at the end, each end sends its
 * report to the other over the call's data channel, and the tablet keeps the last few (both ends) at
 * GET /api/call-quality. Tells a crackle's cause apart: lost / late packets (Wi-Fi), the speaker
 * running dry (a busy device), or the sound itself (echo).
 */
export interface CallQualityGlitch {
  /** seconds into the call (the end of a 2 s window) */
  t: number
  /** audio packets lost in the window */
  lost: number
  /** ms of the other side's voice made up (packets lost or too late) */
  concealedMs: number
  /** ms of sound the speaker had to make up (this device didn't keep up) */
  playoutMs: number
  /** ms of voice sped up / slowed down to follow the network */
  stretchMs: number
  jitterMs: number
  rttMs: number
  /** how loud their voice was in the window (RMS, 0–1) */
  inLevel: number
}

export interface CallQualityReport {
  /** one id per end per call */
  sid: string
  /** who measured it (the tablet fills it in) */
  side: 'tablet' | 'phone'
  /** when it was measured (that end's clock) */
  at: string
  video: boolean
  /** the call is over: this is the whole of it */
  final: boolean
  /** connected for this long */
  seconds: number
  /** the audio codec this end sends: "red" = Opus with redundancy (getStats always names the inner Opus) */
  codec: string
  videoCodec: string
  /** the network path, e.g. "host udp wifi" */
  path: string
  rttMs: { avg: number; max: number }
  audioIn: {
    packets: number
    lost: number
    concealedMs: number
    concealEvents: number
    jitterMaxMs: number
    /** ms of the jitter buffer, on average */
    bufferMs: number
    playoutMs: number
    playoutEvents: number
    stretchMs: number
    /** how loud their voice is: now and over the call (RMS, 0–1; ~0.01–0.1 is talking, ~0 silence) */
    level: number
    levelAvg: number
    /** seconds of their sound received (totalSamplesDuration) */
    durationS: number
  }
  /**
   * our own microphone after processing (RMS, 0–1): near 0 all call = the other side hears almost nothing.
   * `floor` (v0.8.237): the quietest 2 s of the last 30 s; staying high = constant noise, not talking
   * (absent until 30 s in, and from apps older than 0.8.237)
   */
  mic: { level: number; levelAvg: number; floor?: number }
  /** what we send: bytes per audio packet roughly double with redundancy on (≈85 vs ≈45) */
  audioOut: { packets: number; bytesPerPacket: number }
  videoIn: { kbps: number; fps: number; freezes: number; framesDropped: number } | null
  videoOut: { kbps: number; fps: number; width: number; height: number; cpuLimitedS: number; bandwidthLimitedS: number } | null
  /** the echo canceller's numbers for our microphone (dB; null when not reported) */
  echo: { returnLossDb: number | null; enhancementDb: number | null }
  /** windows that had a glitch (all of them; `glitches` keeps the last 60) */
  glitchCount: number
  glitches: CallQualityGlitch[]
  /** the Android app only (v0.8.218): how Android runs the call's sound, read a few seconds in */
  device?: PhoneAudio
  /** a video call whose camera didn't open (v0.8.236): the error + how many cameras the system lists */
  camError?: string
}

/**
 * How Android runs a call's sound on the phone (v0.8.218), from the app's native side. The WebView
 * either uses Chrome's own echo canceller (then `echo` above has numbers) or hands the job to the
 * phone (`aecAvailable`: the mic opens as VOICE_COMMUNICATION with the phone's canceller attached,
 * which only works with the audio in IN_COMMUNICATION mode and the call played as voice).
 */
export interface PhoneAudio {
  /** e.g. "samsung SM-S911W" */
  model: string
  /** Android API level */
  sdk: number
  /** the WebView's version (Chrome's) */
  webview: string
  /** AudioManager mode: NORMAL, IN_COMMUNICATION, IN_CALL, RINGTONE… */
  mode: string
  /** where call sound goes: SPEAKER, EARPIECE, BLUETOOTH, WIRED… ("" = Android didn't say) */
  route: string
  speakerphone: boolean
  /** the phone offers a built-in echo canceller (Chrome then uses it instead of its own) */
  aecAvailable: boolean
  /** the app's open microphones: source (VOICE_COMMUNICATION / CAMCORDER / MIC…) and the effects on them */
  mics: { source: string; effects: string[]; silenced: boolean }[]
  /** what's playing on the phone right now, as usages (VOICE_COMMUNICATION, MEDIA…) */
  players: string[]
}

/** a diagnostic call recording's notes (v0.8.239, main/calls/callRecording.ts) */
export interface CallRecordingMeta {
  startedAt: string
  sampleRate: number
  /** seconds of audio in the WAV */
  seconds: number
  /** what each WAV channel holds: [0] = what the tablet sends, [1] = the raw mic (or "none") */
  channels: string[]
  /** moments the recorder itself missed audio (main thread late): a click there may be the recorder's */
  gaps: { atS: number; jumpMs: number }[]
  /** the audio clock's seconds over the recording; more than `seconds` = audio the recorder lost */
  clockS: number
  video: boolean
  /** call events, seconds into the recording ("connected: Mom's phone") */
  marks: { atS: number; what: string }[]
  /** getSettings() of the sent and the raw mic tracks, as JSON text */
  sentSettings: string
  rawSettings: string
}
