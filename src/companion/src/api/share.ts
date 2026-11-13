import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

/**
 * Photos shared to Family Skyview from the phone's Gallery (Share → Family Skyview). The native side
 * (android/…/share/FamilySkyviewSharePlugin.java) copies them into the app; this reads them as
 * Files for the Photos tab, which shrinks and sends them like "+ Add photos". The web app (PWA)
 * isn't a share target, so this does nothing there.
 */
interface SharedPhoto {
  path: string
  name: string
  mime: string
}

interface SharePlugin {
  take(): Promise<{ photos: SharedPhoto[] }>
  remove(options: { paths: string[] }): Promise<void>
  addListener(event: 'shared', fn: (e: { count: number }) => void): Promise<PluginListenerHandle>
}

const Share = registerPlugin<SharePlugin>('FamilySkyviewShare')

/** Reads the shared copies as Files, then deletes the copies (the Files keep the bytes). */
async function takeShared(): Promise<File[]> {
  const { photos } = await Share.take()
  if (photos.length === 0) return []
  const files: File[] = []
  for (const p of photos) {
    try {
      const res = await fetch(Capacitor.convertFileSrc(p.path))
      if (res.ok) files.push(new File([await res.blob()], p.name, { type: p.mime }))
    } catch {
      /* one unreadable photo doesn't stop the rest */
    }
  }
  await Share.remove({ paths: photos.map((p) => p.path) }).catch(() => {})
  return files
}

/**
 * Calls `onPhotos` with each batch shared to the app: one that started the app (kept by the
 * native side until this listens) and any shared while it's open. Returns a stop function.
 */
export function startShareReceiver(onPhotos: (files: File[]) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {}
  let stopped = false
  let handle: PluginListenerHandle | null = null
  const pull = (): void => {
    void takeShared()
      .then((files) => {
        if (!stopped && files.length > 0) onPhotos(files)
      })
      .catch(() => {})
  }
  void Share.addListener('shared', pull).then((h) => {
    if (stopped) void h.remove()
    else handle = h
  })
  // anything copied before the listener existed
  pull()
  return () => {
    stopped = true
    void handle?.remove()
  }
}
