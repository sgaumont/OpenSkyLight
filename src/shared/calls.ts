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
  /** video (v0.8.216): a video call; both ends start with their camera on */
  | { t: 'invite'; id: string; sdp: string; video?: boolean }
  | { t: 'accept'; id: string; sdp: string }
  | { t: 'decline'; id: string }
  | { t: 'end'; id: string; reason: CallEndReason }

/** A phone with Family Skyview open right now (it can be called). */
export interface CallPhone {
  id: string
  name: string
}

/** A phone in the tablet's "Call a phone" list (v0.8.215: closed ones too, when they can be rung). */
export interface CallPhoneEntry extends CallPhone {
  /** the app is open (connected) right now */
  online: boolean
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
