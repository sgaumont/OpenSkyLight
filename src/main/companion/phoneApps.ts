import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * v0.8.246: other Android apps this tablet hands out (not Family Skyview), e.g. a family member's
 * own sideloaded app. Drop `<file>.apk` plus `<file>.json` ({"name": "Oil Country", "version": "0.2.0"})
 * into the `phone-apps` folder next to the kiosk's exe (the deploy share) — no kiosk rebuild needed.
 * Phones download them from GET /app/more/<file>.apk, without pairing, like the Family Skyview APK.
 */
export interface PhoneApp {
  /** the APK's file name inside the folder (also its download path segment) */
  file: string
  name: string
  version: string
  sizeBytes: number
  path: string
}

export const PHONE_APPS_PATH = '/app/more/'

/** Safe bare APK file names only: letters, digits, dot, dash, underscore. */
const APK_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.apk$/

/** Every APK in `dir` with a readable sidecar JSON, sorted by name. Missing folder = none. */
export function listPhoneApps(dir: string | null): PhoneApp[] {
  if (!dir || !existsSync(dir)) return []
  const out: PhoneApp[] = []
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  for (const file of names) {
    if (!APK_NAME.test(file)) continue
    try {
      const meta = JSON.parse(readFileSync(join(dir, file.replace(/\.apk$/i, '.json')), 'utf8')) as Record<string, unknown>
      const name = typeof meta.name === 'string' ? meta.name.trim().slice(0, 40) : ''
      const version = typeof meta.version === 'string' && /^\d+(\.\d+){0,3}$/.test(meta.version) ? meta.version : ''
      if (!name || !version) continue
      const path = join(dir, file)
      out.push({ file, name, version, sizeBytes: statSync(path).size, path })
    } catch {
      // no / broken sidecar: not offered
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** The app a download URL asks for, or null (only names that are listed can be fetched). */
export function findPhoneApp(apps: PhoneApp[], urlPath: string): PhoneApp | null {
  if (!urlPath.startsWith(PHONE_APPS_PATH)) return null
  let file: string
  try {
    file = decodeURIComponent(urlPath.slice(PHONE_APPS_PATH.length))
  } catch {
    return null
  }
  if (!APK_NAME.test(file)) return null
  return apps.find((a) => a.file === file) ?? null
}
