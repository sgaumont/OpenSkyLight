import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { PhoneAudio } from '@shared/calls'
import { setDeviceAudioProbe } from '../lib/callStats'
import type { CallView } from '../lib/callStore'
import { isNativeApp, mirrorToNative } from './base'
import { NativePush } from './nativePush'
import { getPhoneId, phoneCalls, sendCallSignal, setNativeRingRefused, setPushToken } from './calls'

/**
 * The Android app's call service (android/…/call/FamilySkyviewCallPlugin.java, v0.8.215):
 * ringing over the lock screen while the app is hidden, and a "call in progress" service that
 * keeps the microphone and the audio going with the screen off.
 */
interface FamilySkyviewCall {
  /** ringing: false when Android wouldn't start the ring service from the background */
  ring(o: { id: string; from: string; video: boolean }): Promise<{ ringing: boolean }>
  /** the app shows this call on screen: no native ring for it */
  handled(o: { id: string }): Promise<void>
  ongoing(o: { id: string; from: string }): Promise<void>
  end(): Promise<void>
  fullScreenAllowed(): Promise<{ allowed: boolean }>
  /** how Android runs the call's sound right now (v0.8.218, for the call-quality report) */
  audioState(): Promise<PhoneAudio>
  openFullScreenSettings(): Promise<void>
  addListener(
    event: 'callAction',
    fn: (e: { action: 'answer' | 'show' | 'decline' | 'hangup'; id: string | null }) => void
  ): Promise<PluginListenerHandle>
}

export const NativeCall = registerPlugin<FamilySkyviewCall>('FamilySkyviewCall')

/** Android 14+: may an incoming call show over the lock screen? (true elsewhere) */
export async function callsCanCoverLockScreen(): Promise<boolean> {
  if (!isNativeApp()) return true
  return NativeCall.fullScreenAllowed()
    .then((r) => r.allowed)
    .catch(() => true)
}

export function openCallScreenSettings(): void {
  void NativeCall.openFullScreenSettings().catch(() => undefined)
}

let started: Promise<void> | null = null

/**
 * Wire the call screen to the native side (once). Resolves when this phone's Firebase token is
 * known (or can't be had, or after 3 s), so the event stream can tell the tablet how to ring it
 * while the app is closed.
 */
export function startNativeCalls(): Promise<void> {
  if (!isNativeApp()) return Promise.resolve()
  started ??= begin()
  return started
}

function begin(): Promise<void> {
  // the notification's Decline (app closed) posts as this phone
  mirrorToNative('osl.phoneId', getPhoneId())

  // the call-quality report says how the phone runs the call's sound (echo cancelling, v0.8.218)
  setDeviceAudioProbe(() => NativeCall.audioState())

  // Answer tapped on the ringing notification: answer as soon as the invite is here (a cold start
  // gets it a moment later, when the event stream connects)
  let answerId: string | null = null
  void NativeCall.addListener('callAction', (e) => {
    const v = phoneCalls.store.getState().view
    const thisOne = v.kind === 'incoming' && (!e.id || v.id === e.id)
    if (e.action === 'answer') {
      if (thisOne) void phoneCalls.answer()
      else answerId = e.id
    } else if (e.action === 'decline') {
      if (thisOne) phoneCalls.decline()
      else if (e.id) void sendCallSignal({ t: 'decline', id: e.id }).catch(() => undefined)
    } else if (e.action === 'hangup') {
      if (v.kind === 'incoming') phoneCalls.decline()
      else phoneCalls.hangUp()
      void NativeCall.end().catch(() => undefined)
    }
  }).catch(() => undefined)

  let last: CallView = phoneCalls.store.getState().view
  const sync = (view: CallView): void => {
    const was = last
    last = view
    if (view.kind === 'incoming') {
      if (answerId === view.id) {
        answerId = null
        void phoneCalls.answer()
        return
      }
      // v0.8.220: always the native ring, on screen too (see setNativeRingRefused in calls.ts);
      // the page rings itself only if Android refuses
      setNativeRingRefused(false)
      void NativeCall.ring({ id: view.id, from: view.party.name, video: view.video }).then(
        (r) => setNativeRingRefused(!r.ringing),
        () => setNativeRingRefused(true)
      )
      return
    }
    if (view.kind !== 'idle') {
      // calling, connecting or on the call: keep the microphone going with the screen off
      const fresh = was.kind === 'idle' || was.kind === 'incoming' || was.id !== view.id
      if (fresh) void NativeCall.ongoing({ id: view.id, from: view.party.name }).catch(() => undefined)
    } else if (was.kind !== 'idle') {
      // declined / missed while ringing: that id may never ring again (a late Firebase ring)
      if (was.kind === 'incoming') void NativeCall.handled({ id: was.id }).catch(() => undefined)
      void NativeCall.end().catch(() => undefined)
    }
  }
  phoneCalls.store.subscribe((s) => {
    if (s.view !== last) sync(s.view)
  })

  // this phone's Firebase token, for the tablet's phone book
  void NativePush.addListener('tokenRefresh', (e) => setPushToken(e.token)).catch(() => undefined)
  const token = NativePush.getToken()
    .then((t) => setPushToken(t.token))
    .catch(() => undefined) // a build without Firebase: calls only reach the open app
  // don't hold the event stream up for long
  return Promise.race([token, new Promise<void>((r) => setTimeout(r, 3000))])
}
