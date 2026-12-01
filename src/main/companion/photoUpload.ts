import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Photos sent from the companion app — checks with no Electron imports, so they're unit-testable.
 * The phone shrinks each photo to screen size (and drops its location data) before sending.
 */

/**
 * The subfolder phone uploads used to go into (before v0.8.200). They now go straight into the
 * screensaver folder; `mergePhoneFolder` moves any old ones up once.
 */
export const PHONE_FOLDER = 'From phones'
/** Far above a phone-shrunk photo (~0.5 MB); stops a stray full-size upload or worse. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024

export type PhotoExt = 'jpg' | 'png' | 'webp'

/** Names this app gives phone photos — the only files phones may fetch or delete. */
export const PHONE_PHOTO_RE = /^phone-\d{8}-\d{6}-[0-9a-f]{6}\.(jpg|png|webp)$/

/** The image type from the file's first bytes (never trusts a name or Content-Type). */
export function sniffImage(buf: Buffer): PhotoExt | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  return null
}

/** e.g. phone-20261104-093015-a1b2c3.jpg — sorts by arrival, never collides in practice. */
export function phonePhotoName(now: Date, ext: PhotoExt, random: () => number = Math.random): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  const tag = Math.floor(random() * 0x1000000).toString(16).padStart(6, '0')
  return `phone-${stamp}-${tag}.${ext}`
}

/**
 * Moves every file out of the old "From phones" subfolder into the photo folder itself, then
 * removes the subfolder once it's empty. A name already taken in the folder is left where it is
 * (never overwritten). Returns how many files moved; safe to call every start.
 */
export function mergePhoneFolder(folder: string): number {
  const sub = join(folder, PHONE_FOLDER)
  let names: string[]
  try {
    names = readdirSync(sub, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name)
  } catch {
    return 0
  }
  let moved = 0
  for (const name of names) {
    const to = join(folder, name)
    if (existsSync(to)) continue
    try {
      renameSync(join(sub, name), to)
      moved += 1
    } catch {
      // in use or no permission: try again next start
    }
  }
  try {
    rmdirSync(sub) // only succeeds when empty
  } catch {
    // something stayed behind; it's still shown (kiosk listPhotos reads the subfolder too)
  }
  return moved
}

/** Files the slideshow shows (the kiosk lists these; duplicates are checked against them). */
export const PHOTO_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'])

/**
 * A picture's fingerprint is taken from a FINGERPRINT_W × FINGERPRINT_H shrink of it (any size or
 * shape is squashed to that), so the same picture gives the same fingerprint whatever its file name,
 * size or JPEG quality — what Google Photos and the phone's own shrinking change.
 */
export const FINGERPRINT_W = 72
export const FINGERPRINT_H = 64
/** Fingerprints this close (of 64 bits) are the same picture; burst shots differ by more. */
export const SAME_PICTURE_BITS = 3

/**
 * "Difference hash" of a FINGERPRINT_W × FINGERPRINT_H 4-bytes-per-pixel bitmap (BGRA or RGBA):
 * the brightness of a 9 × 8 grid of 8 × 8 blocks, one bit per neighbour pair (is the left one
 * brighter?) → 16 hex characters.
 */
export function pictureFingerprint(bitmap: Buffer | Uint8Array): string {
  const cols = 9
  const rows = 8
  const bw = FINGERPRINT_W / cols
  const bh = FINGERPRINT_H / rows
  if (bitmap.length < FINGERPRINT_W * FINGERPRINT_H * 4) throw new Error('Bitmap too small')
  const lum: number[] = []
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0
      for (let y = r * bh; y < (r + 1) * bh; y++) {
        for (let x = c * bw; x < (c + 1) * bw; x++) {
          const i = (y * FINGERPRINT_W + x) * 4
          // the red and blue weights are equal enough that BGRA vs RGBA doesn't matter
          sum += bitmap[i] + 2 * bitmap[i + 1] + bitmap[i + 2]
        }
      }
      lum.push(sum)
    }
  }
  let bits = 0n
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols - 1; c++) {
      bits = (bits << 1n) | (lum[r * cols + c] > lum[r * cols + c + 1] ? 1n : 0n)
    }
  }
  return bits.toString(16).padStart(16, '0')
}

/** How many of the 64 bits differ. */
export function fingerprintDistance(a: string, b: string): number {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b)
  let n = 0
  while (x > 0n) {
    n += Number(x & 1n)
    x >>= 1n
  }
  return n
}

/** The first known picture that is the same as `fp`, or null. */
export function findSamePicture(fp: string, known: Iterable<{ name: string; fp: string }>): string | null {
  for (const k of known) if (fingerprintDistance(fp, k.fp) <= SAME_PICTURE_BITS) return k.name
  return null
}
