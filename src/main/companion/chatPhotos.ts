import { nativeImage } from 'electron'
import { createReadStream, existsSync, mkdirSync, promises as fs, readdirSync, statSync, unlinkSync, type ReadStream } from 'node:fs'
import { join } from 'node:path'
import { PHONE_PHOTO_RE, phonePhotoName, sniffImage } from './photoUpload'

/** An uploaded picture no message uses is deleted after this long (the phone lost its connection before sending). */
export const ORPHAN_MS = 24 * 60 * 60_000
/** Longest side of the copy phones show in the conversation; tapping it loads the full one. */
const THUMB_SIDE = 800

/** The file for a chat picture, or null for any name this app didn't give one (no paths, no other files). */
export function chatPhotoPath(dir: string, name: string): string | null {
  if (!PHONE_PHOTO_RE.test(name)) return null
  const full = join(dir, name)
  return existsSync(full) ? full : null
}

/** Deletes pictures older than ORPHAN_MS that no message uses. Returns how many went. */
export function sweepChatPhotos(dir: string, used: ReadonlySet<string>, nowMs = Date.now()): number {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return 0
  }
  let gone = 0
  for (const name of names) {
    if (!PHONE_PHOTO_RE.test(name) || used.has(name)) continue
    try {
      const full = join(dir, name)
      if (nowMs - statSync(full).mtimeMs < ORPHAN_MS) continue
      unlinkSync(full)
      gone += 1
    } catch {
      // in use: next time
    }
  }
  return gone
}

/**
 * Pictures sent in the family chat (v0.8.248), in userData/chat-photos: apart from the slideshow's
 * folder, so a picture sent in Chat never turns up on the screensaver.
 */
export function createChatPhotos(dir: string) {
  async function add(buf: Buffer): Promise<{ name: string }> {
    const ext = sniffImage(buf)
    if (!ext) throw new Error('Not a photo this can show')
    if (nativeImage.createFromBuffer(buf).isEmpty()) throw new Error("Couldn't read that photo")
    mkdirSync(dir, { recursive: true })
    const name = phonePhotoName(new Date(), ext)
    await fs.writeFile(join(dir, name), buf)
    return { name }
  }

  /** Width ÷ height, or null when there's no such picture. Saved with the message so its space is kept while it loads. */
  function ratio(name: string): number | null {
    const full = chatPhotoPath(dir, name)
    if (!full) return null
    const { width, height } = nativeImage.createFromPath(full).getSize()
    return width > 0 && height > 0 ? width / height : null
  }

  function thumb(name: string): Buffer | null {
    const full = chatPhotoPath(dir, name)
    if (!full) return null
    const img = nativeImage.createFromPath(full)
    if (img.isEmpty()) return null
    const { width, height } = img.getSize()
    const scale = THUMB_SIDE / Math.max(width, height)
    return (scale < 1 ? img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'good' }) : img).toJPEG(80)
  }

  function open(name: string): { stream: ReadStream; mime: string } | null {
    const full = chatPhotoPath(dir, name)
    if (!full) return null
    const ext = name.split('.').pop()
    return { stream: createReadStream(full), mime: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` }
  }

  function remove(names: string[]): void {
    for (const name of names) {
      const full = chatPhotoPath(dir, name)
      try {
        if (full) unlinkSync(full)
      } catch {
        // in use: no message uses it any more, so the sweep takes it later
      }
    }
  }

  return { add, ratio, thumb, open, remove, path: (name: string) => chatPhotoPath(dir, name), sweep: (used: ReadonlySet<string>) => sweepChatPhotos(dir, used) }
}

export type ChatPhotos = ReturnType<typeof createChatPhotos>
