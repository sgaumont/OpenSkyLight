/**
 * v0.8.227: the screensaver's Spotify card has buttons. A tap on them is real input, so Windows'
 * idle time drops to 0 and the kiosk would close the screensaver on its next idle check. Instead it
 * stays up while the LAST input was a card button tap: no other touch since (idle time ≥ time since
 * that tap, give or take the IPC delay). Any other touch ends it as before.
 */

/** Slack between the touch itself and the control call reaching main. */
export const CONTROL_TAP_SLACK_MS = 2_000

export function screensaverShouldShow(input: {
  /** a photo folder is set (the screensaver is enabled) */
  enabled: boolean
  /** currently showing */
  showing: boolean
  idleSeconds: number
  idleMinutes: number
  /** ms since the last card button tap (Infinity = none) */
  sinceControlMs: number
}): boolean {
  if (!input.enabled) return false
  if (input.idleSeconds >= input.idleMinutes * 60) return true
  return input.showing && input.idleSeconds * 1000 + CONTROL_TAP_SLACK_MS >= input.sinceControlMs
}
