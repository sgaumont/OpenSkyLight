import { app, BrowserWindow, dialog, net, powerMonitor, powerSaveBlocker, protocol } from 'electron'
import { readdirSync } from 'node:fs'
import { join, resolve, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DateTime } from 'luxon'
import type { SettingsService } from '../services/settingsService'
import { isInSleepWindow, stillAwake } from '@shared/sleepWindow'
import { screensaverShouldShow } from '@shared/screensaverHold'
import { PHONE_FOLDER, PHOTO_EXTENSIONS } from '../companion/photoUpload'

const IDLE_POLL_MS = 5_000
const SLEEP_POLL_MS = 5_000

export function createKiosk(deps: {
  settings: SettingsService
  broadcast: (ch: string, p: unknown) => void
  /** the file of a chat picture (osl-photo://chat/<name>), null for anything else */
  chatPhoto: (name: string) => string | null
}) {
  const { settings, broadcast } = deps
  let idleTimer: NodeJS.Timeout | null = null
  let sleepTimer: NodeJS.Timeout | null = null
  let screensaverOn = false
  /** last tap on a screensaver card button (v0.8.227) */
  let controlTapAt = 0
  let sleeping = false
  /** woken by a tap during the sleep window */
  let awake = false
  let blockerId: number | null = null

  /** Photos are served through osl-photo:// so the sandboxed renderer never touches the filesystem. */
  function registerPhotoProtocol(): void {
    protocol.handle('osl-photo', (request) => {
      const asked = new URL(request.url)
      if (asked.host === 'chat') {
        const file = deps.chatPhoto(decodeURIComponent(asked.pathname.replace(/^\//, '')))
        return file ? net.fetch(pathToFileURL(file).toString()) : new Response('no such picture', { status: 404 })
      }
      const folder = settings.getAll().screensaver.folder
      if (!folder) return new Response('no folder', { status: 404 })
      const name = decodeURIComponent(asked.pathname.replace(/^\//, ''))
      const full = resolve(join(folder, name))
      // path-traversal guard: the resolved file must stay inside the folder
      if (!full.startsWith(resolve(folder))) return new Response('forbidden', { status: 403 })
      return net.fetch(pathToFileURL(full).toString())
    })
  }

  /**
   * Bird photos are proxied through osl-bird:// so the sandboxed renderer never
   * makes a cross-origin request to the (parent-configured) BirdNET-Go host.
   * Only the fixed /media/image/ path is ever fetched.
   */
  function registerBirdImageProtocol(): void {
    protocol.handle('osl-bird', (request) => {
      const url = new URL(request.url)
      const base = url.searchParams.get('base') ?? ''
      const sci = url.searchParams.get('sci') ?? ''
      if (!/^https?:\/\//i.test(base) || sci === '') return new Response('bad request', { status: 400 })
      return net.fetch(`${base}/media/image/${encodeURIComponent(sci)}`)
    })
  }

  function listPhotos(): string[] {
    const folder = settings.getAll().screensaver.folder
    if (!folder) return []
    const photosIn = (sub: string): string[] => {
      try {
        return readdirSync(join(folder, sub))
          .filter((f) => PHOTO_EXTENSIONS.has(extname(f).toLowerCase()))
          .map((f) => (sub ? `${sub}/${f}` : f))
      } catch {
        return []
      }
    }
    // the folder itself (phone photos go here too since v0.8.200), plus anything left in the old
    // "From phones" subfolder that couldn't be moved up (a name clash)
    return [...photosIn(''), ...photosIn(PHONE_FOLDER)].sort().map((f) => `osl-photo://photos/${encodeURIComponent(f)}`)
  }

  async function pickFolder(): Promise<{ folder: string | null }> {
    const result = await dialog.showOpenDialog({
      title: 'Choose a photo folder',
      properties: ['openDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return { folder: settings.getAll().screensaver.folder }
    const folder = result.filePaths[0]
    settings.set({ screensaver: { ...settings.getAll().screensaver, folder } })
    return { folder }
  }

  function setScreensaver(on: boolean): void {
    if (screensaverOn === on) return
    screensaverOn = on
    broadcast('push:kioskIdle', { state: on ? 'screensaver' : 'active' })
  }

  function setSleeping(on: boolean): void {
    if (sleeping === on) return
    sleeping = on
    broadcast('push:sleepState', { sleeping: on })
    // while awake, keep the display alive; while asleep, let the OS power it down
    if (on) {
      if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId)
      blockerId = null
    } else if (blockerId === null) {
      blockerId = powerSaveBlocker.start('prevent-display-sleep')
    }
  }

  /** A screensaver card button was tapped: that touch doesn't end the screensaver (screensaverHold.ts). */
  function controlTap(): void {
    controlTapAt = Date.now()
  }

  /** Used by the settings "Preview" button. */
  function previewScreensaver(): void {
    broadcast('push:kioskIdle', { state: 'screensaver' })
  }

  function start(): void {
    registerPhotoProtocol()
    registerBirdImageProtocol()
    blockerId = powerSaveBlocker.start('prevent-display-sleep')

    idleTimer = setInterval(() => {
      const s = settings.getAll().screensaver
      setScreensaver(
        screensaverShouldShow({
          enabled: s.folder !== null,
          showing: screensaverOn,
          idleSeconds: powerMonitor.getSystemIdleTime(),
          idleMinutes: s.idleMinutes,
          sinceControlMs: controlTapAt ? Date.now() - controlTapAt : Infinity
        })
      )
    }, IDLE_POLL_MS)

    sleepTimer = setInterval(updateSleep, SLEEP_POLL_MS)
  }

  function updateSleep(): void {
    const s = settings.getAll().sleep
    const now = DateTime.now()
    const inWindow = s.enabled && isInSleepWindow(now.hour * 60 + now.minute, s.start, s.end)
    awake = stillAwake(awake, inWindow, powerMonitor.getSystemIdleTime())
    // while woken, sleeping is false, so the display is held on too
    setSleeping(inWindow && !awake)
  }

  /** Tap-to-wake from the sleep overlay: stays awake for as long as the screen is being used. */
  function wake(): void {
    awake = true
    setSleeping(false)
  }

  function stop(): void {
    if (idleTimer) clearInterval(idleTimer)
    if (sleepTimer) clearInterval(sleepTimer)
  }

  /** Overall text size is the window zoom factor (like Ctrl +/-), so the whole UI scales together. */
  function applyTextSize(): void {
    const factor = (settings.getAll().textSize?.global ?? 100) / 100
    for (const win of BrowserWindow.getAllWindows()) win.webContents.setZoomFactor(factor)
  }

  function setLaunchOnStartup(enabled: boolean): void {
    if (!app.isPackaged) return // pointless (and confusing) for dev runs
    // a portable build runs from a temp unpack dir; register the portable exe itself
    app.setLoginItemSettings({ openAtLogin: enabled, path: process.env.PORTABLE_EXECUTABLE_FILE ?? process.execPath })
  }

  return { start, stop, listPhotos, pickFolder, previewScreensaver, setLaunchOnStartup, applyTextSize, wake, controlTap }
}

export type Kiosk = ReturnType<typeof createKiosk>
