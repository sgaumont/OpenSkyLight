import { app, nativeImage, type NativeImage } from 'electron'
import { promises as fs, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import type { SettingsService } from '../services/settingsService'
import {
  FINGERPRINT_H,
  FINGERPRINT_W,
  findSamePicture,
  MAX_PHOTO_BYTES,
  mergePhoneFolder,
  PHONE_PHOTO_RE,
  PHOTO_EXTENSIONS,
  phonePhotoName,
  pictureFingerprint,
  sniffImage
} from './photoUpload'

export interface PhonePhoto {
  name: string
  addedAt: string
  /** true = this picture was already in the slideshow, so nothing was saved (`name` = the copy there) */
  duplicate?: boolean
}

/** A picture's fingerprint, or null when it can't be read (gif, a broken file…). */
function fingerprintOf(img: NativeImage): string | null {
  if (img.isEmpty()) return null
  const small = img.resize({ width: FINGERPRINT_W, height: FINGERPRINT_H, quality: 'best' })
  const bmp = small.toBitmap()
  if (bmp.length < FINGERPRINT_W * FINGERPRINT_H * 4) return null
  return pictureFingerprint(bmp)
}

interface Known {
  size: number
  mtimeMs: number
  fp: string | null
}

/**
 * Photos added from the companion app, saved straight into the screensaver folder with the rest
 * (v0.8.200; they used to go into a "From phones" subfolder — moved up at start). With no folder
 * chosen yet, Pictures\OpenSkyLight becomes the screensaver folder so the first upload just works.
 * Phones only ever see, fetch or delete their own `phone-…` files (PHONE_PHOTO_RE).
 */
export function createPhonePhotos(deps: {
  settings: SettingsService
  onChange: (domain: 'screensaverPhotos' | 'settings') => void
  /** where fingerprints are cached (default userData/photo-fingerprints.json) */
  cacheFile?: string
  /** skip the start-up read of the folder (tests) */
  noWarmUp?: boolean
}) {
  // the old "From phones" subfolder: move its photos up into the folder, once per start
  const startFolder = deps.settings.getAll().screensaver.folder
  if (startFolder) mergePhoneFolder(startFolder)

  // Fingerprints of every picture in the folder (the parent's own too), so the same picture sent
  // again — another name, size or quality, e.g. from Google Photos — isn't saved twice. Kept in
  // userData/photo-fingerprints.json by folder + file name, re-read when a file's size or date changes.
  const cacheFile = deps.cacheFile ?? join(app.getPath('userData'), 'photo-fingerprints.json')
  let known: Record<string, Known> = {}
  try {
    known = JSON.parse(readFileSync(cacheFile, 'utf8')) as Record<string, Known>
  } catch {
    known = {}
  }
  let dirty = false
  const save = (): void => {
    if (!dirty) return
    dirty = false
    try {
      writeFileSync(cacheFile, JSON.stringify(known))
    } catch {
      // can't write: it's only a cache
    }
  }
  // one scan at a time (the start-up warm-up and an upload can overlap)
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }

  /** Every picture in the folder with its fingerprint, reading only new or changed files. */
  function scan(folder: string): Promise<{ name: string; fp: string }[]> {
    return serial(async () => {
      let names: string[]
      try {
        names = (await fs.readdir(folder)).filter((n) => PHOTO_EXTENSIONS.has(extname(n).toLowerCase()))
      } catch {
        return []
      }
      const out: { name: string; fp: string }[] = []
      const keep = new Set<string>()
      for (const name of names) {
        const key = join(folder, name)
        keep.add(key)
        let st: { size: number; mtimeMs: number }
        try {
          st = await fs.stat(key)
        } catch {
          continue
        }
        let k = known[key]
        if (!k || k.size !== st.size || k.mtimeMs !== st.mtimeMs) {
          k = { size: st.size, mtimeMs: st.mtimeMs, fp: fingerprintOf(nativeImage.createFromPath(key)) }
          known[key] = k
          dirty = true
          // let the rest of the app breathe between big photos
          await new Promise((r) => setImmediate(r))
        }
        if (k.fp) out.push({ name, fp: k.fp })
      }
      // forget files that are gone from this folder
      for (const key of Object.keys(known)) {
        if (dirname(key) === join(folder) && !keep.has(key)) {
          delete known[key]
          dirty = true
        }
      }
      save()
      return out
    })
  }

  // read the folder's fingerprints a minute after start, so the first upload is quick
  if (startFolder && !deps.noWarmUp) setTimeout(() => void scan(startFolder), 60_000).unref?.()

  function dir(create: boolean): string | null {
    let folder = deps.settings.getAll().screensaver.folder
    if (!folder) {
      if (!create) return null
      folder = join(app.getPath('pictures'), 'OpenSkyLight')
      mkdirSync(folder, { recursive: true })
      deps.settings.set({ screensaver: { ...deps.settings.getAll().screensaver, folder } })
      deps.onChange('settings')
    }
    if (create) mkdirSync(folder, { recursive: true })
    return folder
  }

  async function add(buf: Buffer): Promise<PhonePhoto> {
    if (buf.length === 0 || buf.length > MAX_PHOTO_BYTES) throw new Error('Photo is empty or too large')
    const ext = sniffImage(buf)
    if (!ext) throw new Error('Not a JPEG, PNG or WebP photo')
    const now = new Date()
    const folder = dir(true)!
    const fp = fingerprintOf(nativeImage.createFromBuffer(buf))
    if (fp) {
      const same = findSamePicture(fp, await scan(folder))
      if (same) return { name: same, addedAt: now.toISOString(), duplicate: true }
    }
    const name = phonePhotoName(now, ext)
    const path = join(folder, name)
    await fs.writeFile(path, buf, { flag: 'wx' })
    if (fp) {
      const st = await fs.stat(path)
      known[path] = { size: st.size, mtimeMs: st.mtimeMs, fp }
      dirty = true
      save()
    }
    deps.onChange('screensaverPhotos')
    return { name, addedAt: now.toISOString() }
  }

  async function list(): Promise<PhonePhoto[]> {
    const d = dir(false)
    if (!d) return []
    let names: string[]
    try {
      names = await fs.readdir(d)
    } catch {
      return []
    }
    const photos = await Promise.all(
      names.filter((n) => PHONE_PHOTO_RE.test(n)).map(async (name) => ({ name, addedAt: (await fs.stat(join(d, name))).mtime.toISOString() }))
    )
    return photos.sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1))
  }

  /** Small JPEG for the phone's grid, or null for an unknown name. */
  function thumb(name: string): Buffer | null {
    const d = dir(false)
    if (!d || !PHONE_PHOTO_RE.test(name)) return null
    const img = nativeImage.createFromPath(join(d, name))
    if (img.isEmpty()) return null
    const { width, height } = img.getSize()
    const scale = 360 / Math.max(width, height)
    return (scale < 1 ? img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'good' }) : img).toJPEG(75)
  }

  /** Only photos that came from phones — never the parent's own pictures. */
  async function remove(name: string): Promise<boolean> {
    const d = dir(false)
    if (!d || !PHONE_PHOTO_RE.test(name)) return false
    try {
      await fs.unlink(join(d, name))
    } catch {
      return false
    }
    deps.onChange('screensaverPhotos')
    return true
  }

  return { add, list, thumb, remove }
}

export type PhonePhotos = ReturnType<typeof createPhonePhotos>
