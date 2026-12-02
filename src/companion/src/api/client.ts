import type { IpcChannel, IpcContract, IpcResult } from '@shared/ipc/contract'
import { kioskBases, parsePairingLink } from '@shared/pairing'
import { CALLS_ONLY_HOME_NAME } from '@shared/calls'
import { clearPairScope, setPairScope } from '../lib/pairScope'
import { clearBases, kioskFetch, mirrorToNative, setBases } from './base'

const TOKEN_KEY = 'osl.companionToken'

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
  mirrorToNative(TOKEN_KEY, token)
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY)
  mirrorToNative(TOKEN_KEY, null)
  // v0.8.224: unpaired, so the next pairing decides again (the full app's pairing screen shows)
  clearPairScope()
}

/** The tablet says this phone is paired for calls only (v0.8.224): switch to the calls screen. */
function markCallsOnly(): void {
  setPairScope('calls', CALLS_ONLY_HOME_NAME)
}

/** Pull a pairing token out of the QR URL fragment (#t=…), then scrub it. True when there was one. */
export function adoptTokenFromUrl(): boolean {
  const match = window.location.hash.match(/[#&]t=([A-Za-z0-9_-]+)/)
  if (!match) return false
  setToken(match[1])
  history.replaceState(null, '', window.location.pathname)
  return true
}

let onUnauthorized: () => void = () => {}
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn
}

export class RpcError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

/** Same shape as the kiosk renderer's ipcInvoke, over HTTP. */
export async function rpc<K extends IpcChannel>(
  channel: K,
  req: IpcContract[K]['req']
): Promise<IpcContract[K]['res']> {
  const res = await kioskFetch(`/api/rpc/${channel}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${getToken() ?? ''}`,
      'Content-Type': 'application/json'
    },
    body: req === undefined ? '' : JSON.stringify(req)
  })
  if (res.status === 401) {
    clearToken()
    onUnauthorized()
    throw new RpcError('UNAUTHORIZED', 'Not paired')
  }
  const json = (await res.json()) as IpcResult<IpcContract[K]['res']>
  if (!json.ok) {
    if (json.error.code === 'CALLS_ONLY') markCallsOnly()
    throw new RpcError(json.error.code, json.error.message)
  }
  return json.data
}

/** fetch with the pairing token; a 401 drops back to the pairing screen, like rpc(). */
export async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await kioskFetch(path, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${getToken() ?? ''}` }
  })
  if (res.status === 401) {
    clearToken()
    onUnauthorized()
    throw new RpcError('UNAUTHORIZED', 'Not paired')
  }
  if (res.status === 403) {
    const code = await res
      .clone()
      .json()
      .then((j: { error?: { code?: string } }) => j.error?.code)
      .catch(() => undefined)
    if (code === 'CALLS_ONLY') markCallsOnly()
  }
  return res
}

/**
 * v0.8.224: ask the tablet what this phone's pairing allows (GET /api/me) and remember it: a
 * calls-only pairing (the grandparents') opens on the calls screen, with the tablet called
 * "Family". An older tablet has no /api/me: every pairing there is a full one.
 */
export async function refreshPairScope(): Promise<void> {
  const res = await authedFetch('/api/me', { cache: 'no-store' })
  if (res.status === 404) return setPairScope('full')
  if (!res.ok) return
  const me = (await res.json()) as { scope?: string; home?: string }
  setPairScope(me.scope === 'calls' ? 'calls' : 'full', me.home)
}

/**
 * The Android app pairs from the same QR code as the web app: remember the kiosk's address and the
 * token, then ask the kiosk for all its addresses (home Wi-Fi and Tailscale) to switch between.
 */
export async function pairWithLink(raw: string): Promise<void> {
  const link = parsePairingLink(raw)
  if (!link) throw new Error("That isn't the family display's pairing code")
  setBases([link.base])
  setToken(link.token)
  let res: Response
  try {
    res = await authedFetch('/api/addresses')
  } catch (e) {
    clearBases()
    if (e instanceof RpcError) throw new Error('That code was already used or replaced — make a new one on the display')
    throw new Error("Can't reach the family display at that address")
  }
  const listed = res.ok ? ((await res.json()) as { lan: string[]; secure: string | null }) : null
  setBases(kioskBases(link.base, listed))
  // a full or a calls-only code? (decides which screen opens; a hiccup here = full, corrected later)
  await refreshPairScope().catch(() => undefined)
}
