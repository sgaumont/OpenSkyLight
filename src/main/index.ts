import { app, BrowserWindow, dialog } from 'electron'
import { appendFileSync } from 'fs'
import { dirname, join } from 'path'
import { DateTime } from 'luxon'
import { openDatabase } from './db/client'
import { calendars } from './db/schema'
import { choreHistoryCutoff } from '@shared/choreHistory'
import { createSettingsService, migrateHomeGrid } from './services/settingsService'
import { createPeopleService } from './services/peopleService'
import { createCalendarService } from './services/calendarService'
import { createEventService } from './services/eventService'
import {
  buildChannelTable,
  dispatch,
  registerIpcHandlers,
  broadcast,
  onBroadcast,
  type ChannelTable,
  type Services
} from './ipc/router'
import { createCompanionTokens } from './companion/companionTokens'
import { createCompanionServer } from './companion/companionServer'
import { findAndroidApp } from './companion/androidApp'
import { listPhoneApps } from './companion/phoneApps'
import { createMainWindow } from './window'
import { createBackupService } from './backup/backupService'
import { createNotesService } from './services/notesService'
import { createCountdownsService } from './services/countdownsService'
import { createBinService } from './services/binService'
import { createCallHub } from './calls/callHub'
import { createPhoneBook } from './calls/phoneBook'
import { createCallQualityLog } from './calls/callQuality'
import { createCallRecording } from './calls/callRecording'
import { callsOnlyPhoneId, homeNameFor, type CallPhone, type CallPhoneEntry } from '@shared/calls'
import { createTravelService } from './services/travelService'
import { createSpotifyService } from './services/spotifyService'
import { createOilersService } from './services/oilersService'
import { createNotifyService } from './services/notifyService'
import { createFcm } from './services/fcmSender'
import { createPhonePhotos } from './companion/phonePhotos'
import { createChatPhotos } from './companion/chatPhotos'
import { applyPendingRestore } from './backup/backupFiles'
import { createWeatherService } from './services/weatherService'
import { createAuthService } from './services/authService'
import { createChoresService } from './services/choresService'
import { createRewardsService } from './services/rewardsService'
import { createMoneyService } from './services/moneyService'
import { createListsService } from './services/listsService'
import { createMealsService } from './services/mealsService'
import { createKiosk } from './kiosk/kiosk'
import { createUpdater } from './updater'
import { createRssService } from './services/rssService'
import { createCameraService } from './services/cameraService'
import { createBirdNetService } from './services/birdnetService'
import { createGoogleAuth } from './sync/googleAuth'
import { createGoogleSync } from './sync/googleSync'
import { createOutboxWorker } from './sync/outboxWorker'
import { createIcsSync } from './sync/icsSync'
import { createSyncManager } from './sync/scheduler'
import { createDeployWatcher } from './deploy/deployWatcher'

// Test harnesses point this at a temp dir so smoke runs never touch real data
if (process.env.OSL_USER_DATA) {
  app.setPath('userData', process.env.OSL_USER_DATA)
}

// --tablet previews the Surface kiosk on a dev PC: 150% scaling, so its 1440×960 window is 2160×1440 pixels
if (process.argv.includes('--tablet')) app.commandLine.appendSwitch('force-device-scale-factor', '1.5')

// Calls (v0.8.236): Chromium's gain control may turn the Windows microphone volume up on its own. On the
// Surface that clips its mic, so the phone hears static (the 0.8.220 crackle, back after the level was reset).
// The digital gain control inside the call still runs; only the Windows slider is left alone.
app.commandLine.appendSwitch('disable-features', 'WebRtcAllowInputVolumeAdjustment')

/** Startup must never fail silently on a kiosk: log to userData/startup-error.log and say so on screen. */
let started = false
function reportFatal(where: string, err: unknown): void {
  const text = err instanceof Error ? (err.stack ?? err.message) : String(err)
  const file = join(app.getPath('userData'), 'startup-error.log')
  try {
    appendFileSync(file, `[${new Date().toISOString()}] v${app.getVersion()} ${where}\n${text}\n\n`)
  } catch {
    // nowhere to write; the dialog still shows it
  }
  console.error(`[main] ${where}:`, err)
  // once running, a stray failure (network, sync) is only logged — never a dialog over the kiosk
  if (!started && app.isReady()) {
    dialog.showErrorBox('OpenSkyLight could not start', `${where}\n\n${text}\n\nSaved to ${file}`)
  }
}
process.on('uncaughtException', (err) => reportFatal('Uncaught exception', err))
process.on('unhandledRejection', (err) => reportFatal('Unhandled rejection', err))

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(boot).catch((err) => {
    reportFatal('Startup failed', err)
    app.quit()
  })

  function boot(): void {
    const dbPath = join(app.getPath('userData'), 'openskylight.db')
    const backupsDir = join(app.getPath('userData'), 'backups')
    // a restore chosen in Settings is swapped in before the database is opened
    applyPendingRestore(dbPath, backupsDir, DateTime.now().toFormat('yyyy-LL-dd-HHmmss'))
    const { db, sqlite } = openDatabase(dbPath)
    const deviceTz = (): string => DateTime.local().zoneName ?? 'UTC'

    const settings = createSettingsService(db)
    migrateHomeGrid(settings)
    // pictures sent in the family chat (v0.8.248)
    const chatPhotos = createChatPhotos(join(app.getPath('userData'), 'chat-photos'))
    const kiosk = createKiosk({ settings, broadcast, chatPhoto: chatPhotos.path })
    const portableExe = process.env.PORTABLE_EXECUTABLE_FILE
    const backup = createBackupService({
      sqlite,
      dbPath,
      backupsDir,
      settings,
      deviceTz,
      shareDir: portableExe ? join(dirname(portableExe), 'backups') : null
    })
    const updater = createUpdater({ broadcast })
    const cameraService = createCameraService(settings)
    app.on('will-quit', () => cameraService.shutdown())
    const choresService = createChoresService(db, deviceTz)
    const googleAuth = createGoogleAuth(db, settings)
    const googleSync = createGoogleSync({ db, auth: googleAuth, deviceTz })
    const outbox = createOutboxWorker({
      db,
      sync: googleSync,
      onConflict: (title) => broadcast('push:syncConflict', { title })
    })
    const icsSync = createIcsSync({ db, deviceTz })
    // all-day events are stored as midnights in the device zone: after the zone changes
    // (or once, for data synced before this check), re-download every calendar in full
    if (settings.getRaw('sync.deviceTz') !== deviceTz()) {
      db.update(calendars).set({ syncToken: null, icsEtag: null, icsLastModified: null }).run()
      settings.setRaw('sync.deviceTz', deviceTz())
    }
    const syncManager = createSyncManager({
      db,
      auth: googleAuth,
      google: googleSync,
      outbox,
      ics: icsSync,
      broadcast
    })

    // companion dispatches through the same channel table built below; the
    // closure resolves after boot, before any HTTP request can arrive
    let channelTable: ChannelTable
    // call quality (v0.8.217): both ends' reports, served at GET /api/call-quality
    const callQuality = createCallQualityLog()
    const companion = createCompanionServer({
      settings,
      tokens: createCompanionTokens(settings),
      dispatch: (channel, payload) => dispatch(services, channelTable, channel, payload, { gate: 'none' }),
      version: app.getVersion(),
      staticRoot: join(__dirname, '../companion'),
      callQuality: () => callQuality.list(),
      photos: createPhonePhotos({ settings, onChange: (domain) => broadcast('push:dataChanged', { domain }) }),
      chatPhotos,
      // packed by `npm run dist` into resources/family-skyview; a dev run uses build/family-skyview
      androidApp: () =>
        findAndroidApp(
          app.isPackaged
            ? [join(process.resourcesPath, 'family-skyview')]
            : [join(__dirname, '../../build/family-skyview'), join(app.getAppPath(), 'build', 'family-skyview')]
        ),
      // v0.8.246: extra APKs dropped into phone-apps next to the portable exe (the deploy share); dev: build/phone-apps
      phoneApps: () =>
        listPhoneApps(
          process.env.PORTABLE_EXECUTABLE_FILE
            ? join(dirname(process.env.PORTABLE_EXECUTABLE_FILE), 'phone-apps')
            : join(__dirname, '../../build/phone-apps')
        )
    })
    app.on('will-quit', () => companion.shutdown())
    onBroadcast((channel, payload) => {
      if (channel === 'push:dataChanged') companion.push((payload as { domain: string }).domain)
    })


    const eventsService = createEventService(db, deviceTz)
    // "Leave by" drive times for upcoming events (Google Routes API)
    const travel = createTravelService({
      settings,
      events: eventsService,
      onChange: () => broadcast('push:dataChanged', { domain: 'travel' })
    })
    // phone notifications; the sources read the services below, which exist before the first check
    // the Android app's notifications: a Firebase service-account key the user drops into userData
    const fcm = createFcm(join(app.getPath('userData'), 'fcm-service-account.json'))
    // voice calls (v0.8.214): tablet <-> one phone; the hub relays signals, the audio goes direct.
    // v0.8.215: phones are remembered with their Firebase token, so a closed app can be rung. The
    // caller's name goes as `caller` (FCM keeps "from" for itself and drops it from the data)
    const phoneBook = createPhoneBook(settings)
    const callPush = (phoneId: string, data: Record<string, string>): boolean => {
      const token = phoneBook.get(phoneId)?.push
      const send = fcm.sender()
      if (!token || !send) return false
      // a ring is only worth the 30 s it lasts: FCM mustn't deliver it to a phone that comes online later
      send({ token, data, ttl: '30s' }).catch((e: { gone?: boolean; message?: string }) => {
        if (e.gone) phoneBook.dropPush(phoneId)
        console.warn('[calls] FCM', e.message)
      })
      return true
    }
    /** a remembered phone as the call screens know it (never its push token) */
    const bookPhone = (phoneId: string): CallPhone | null => {
      const p = phoneBook.get(phoneId)
      return p ? { id: p.id, name: p.name, ...(p.callsOnly ? { callsOnly: true } : {}) } : null
    }
    // the ring says who's calling: "Home" on the family's phones, "Family" on calls-only ones (v0.8.224)
    const callerFor = (phoneId: string): string => homeNameFor({ id: phoneId })
    const callHub = createCallHub({
      toKiosk: (signal, phone) => broadcast('push:call', { signal, phone }),
      toPhone: (phoneId, signal) => companion.pushCall(phoneId, signal),
      phones: () => companion.phones(),
      lookup: bookPhone,
      ringPush: (phoneId, id, video) =>
        callPush(phoneId, { kind: 'call', action: 'ring', id, caller: callerFor(phoneId), ...(video ? { video: '1' } : {}) }),
      cancelPush: (phoneId, id) => void callPush(phoneId, { kind: 'call', action: 'cancel', id, caller: callerFor(phoneId) })
    })
    companion.setCallHandler({
      onSignal: callHub.fromPhone,
      onPhoneGone: callHub.phoneGone,
      onPhoneArrived: callHub.phoneArrived,
      onPhoneSeen: phoneBook.note
    })
    /** "Call a phone": the open ones, then the closed ones that can be rung */
    const callPhones = (): CallPhoneEntry[] => {
      const online = companion.phones()
      const ids = new Set(online.map((p) => p.id))
      const canRing = fcm.status().state === 'ready'
      const closed = canRing ? phoneBook.list().filter((p) => p.push && !ids.has(p.id)) : []
      return [
        ...online.map((p) => ({ ...p, online: true })),
        ...closed.map((p) => ({ id: p.id, name: p.name, online: false, ...(p.callsOnly ? { callsOnly: true } : {}) }))
      ].sort((a, b) => a.name.localeCompare(b.name))
    }
    const notify = createNotifyService({
      db,
      settings,
      deviceTz,
      fcm: fcm.sender,
      fcmStatus: fcm.status,
      sources: {
        names: () => new Map(services.people.list().map((p) => [p.id, p.name])),
        chat: () => services.notes.pushFeed(20),
        approvals: (today) => services.chores.pendingUnlocks(today),
        requests: () => services.rewards.pendingRedemptions(),
        goals: () => services.rewards.goalsReached(),
        leaves: () => services.travel.leaveTimes(),
        timers: () => services.rewards.timers(),
        weather: async () =>
          ((await services.weather.get())?.alerts ?? []).filter((a) => a.kind === 'warning' || a.kind === 'watch')
      }
    })
    const services: Services = {
      settings,
      people: createPeopleService(db),
      calendars: createCalendarService(db),
      events: eventsService,
      googleAuth,
      googleSync,
      icsSync,
      syncManager,
      weather: createWeatherService(settings),
      auth: createAuthService(settings),
      chores: choresService,
      rewards: createRewardsService(db, choresService),
      money: createMoneyService(db, choresService, deviceTz),
      lists: createListsService(db),
      meals: createMealsService(db),
      notes: createNotesService(db, deviceTz, undefined, chatPhotos),
      countdowns: createCountdownsService(db, deviceTz),
      kiosk,
      backup,
      updater,
      rss: createRssService(),
      camera: cameraService,
      birdnet: createBirdNetService(),
      companion,
      travel,
      spotify: createSpotifyService({ settings, onChange: () => broadcast('push:dataChanged', { domain: 'spotify' }) }),
      oilers: createOilersService({ deviceTz, onChange: () => broadcast('push:dataChanged', { domain: 'oilers' }) }),
      notify,
      bins: createBinService({ db, settings, onChange: () => broadcast('push:dataChanged', { domain: 'bins' }) }),
      calls: {
        phones: callPhones,
        send: (to, signal) => callHub.fromKiosk(to, signal),
        quality: callQuality.add,
        // v0.8.239: diagnostic recordings beside the portable exe (the deploy share), else in userData
        recording: createCallRecording(
          process.env.PORTABLE_EXECUTABLE_FILE ? dirname(process.env.PORTABLE_EXECUTABLE_FILE) : app.getPath('userData')
        ),
        // v0.8.224: the grandparents' calls-only phones (tablet Settings)
        callsOnlyPhones: () =>
          companion.callsPairings().map((p) => {
            const phoneId = callsOnlyPhoneId(p.id)
            const seen = phoneBook.lastSeen(phoneId)
            return {
              ...p,
              online: companion.phones().some((o) => o.id === phoneId),
              lastSeen: seen === null ? null : new Date(seen).toISOString(),
              canRing: !!phoneBook.get(phoneId)?.push
            }
          }),
        removeCallsOnly: (id) => {
          companion.removeCallsPairing(id)
          phoneBook.forget(callsOnlyPhoneId(id))
        }
      }
    }
    channelTable = buildChannelTable(services)
    registerIpcHandlers(services, channelTable)
    // every (re)loaded page gets the overall text size, including after a renderer crash
    app.on('browser-window-created', (_event, win) => {
      win.webContents.on('did-finish-load', () => kiosk.applyTextSize())
    })
    createMainWindow()
    started = true
    // network deploys (`npm run deploy` drops a newer exe next to the portable one): say this version
    // started (the swap script keeps it only then), then watch for the next one
    const deploy = createDeployWatcher({
      version: app.getVersion(),
      userData: app.getPath('userData'),
      exePath: process.env.PORTABLE_EXECUTABLE_FILE ?? null,
      quit: () => {
        app.quit()
        setTimeout(() => app.exit(0), 8000)
      }
    })
    deploy.markStarted()
    deploy.start()
    // bin day: fetch the waste-collection calendar now and twice a day
    services.bins.start()
    app.on('will-quit', () => services.bins.stop())
    app.on('will-quit', () => deploy.stop())
    syncManager.start()
    kiosk.start()
    backup.start()
    // chore completions are only kept for the few days the history shows
    const purgeChoreHistory = (): void => {
      choresService.purgeCompletionsBefore(choreHistoryCutoff(DateTime.now().setZone(deviceTz()).toISODate()!, deviceTz()))
    }
    purgeChoreHistory()
    // chat pictures that were uploaded but never sent
    const sweepChatPhotos = (): void => void chatPhotos.sweep(services.notes.usedPhotos())
    sweepChatPhotos()
    setInterval(sweepChatPhotos, 12 * 60 * 60_000).unref()
    setInterval(purgeChoreHistory, 60 * 60_000).unref()
    // weekly allowances (OPE-29): added on their day, and caught up after the tablet was off
    const payAllowances = (): void => {
      try {
        if (services.money.payAllowances() > 0) broadcast('push:dataChanged', { domain: 'chores' })
      } catch (e) {
        console.warn('[money] allowance failed', e)
      }
    }
    payAllowances()
    setInterval(payAllowances, 15 * 60_000).unref()
    updater.start()
    companion.applySettings()
    travel.start()
    // a moved event, a new location or new travel settings: look again shortly (batched)
    let travelSoon: NodeJS.Timeout | null = null
    onBroadcast((channel, payload) => {
      const domain = (payload as { domain?: string } | null)?.domain
      if (channel !== 'push:dataChanged' || !domain || !['events', 'calendars', 'settings'].includes(domain)) return
      if (travelSoon) clearTimeout(travelSoon)
      travelSoon = setTimeout(() => void travel.refresh(), 5_000)
    })
    app.on('will-quit', () => travel.stop())
    // phones: a new chat message or a chore waiting for approval goes out right away, the rest on a timer
    notify.start()
    onBroadcast((channel, payload) => {
      const domain = (payload as { domain?: string } | null)?.domain
      if (channel === 'push:dataChanged' && (domain === 'notes' || domain === 'chores')) void notify.check()
    })
    app.on('will-quit', () => notify.stop())

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
    })
  }

  // A wall display should restart its UI if the renderer ever crashes
  app.on('render-process-gone', (_event, _webContents, details) => {
    console.error('[main] renderer gone:', details.reason)
    if (details.reason !== 'clean-exit') {
      for (const win of BrowserWindow.getAllWindows()) win.destroy()
      createMainWindow()
    }
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
