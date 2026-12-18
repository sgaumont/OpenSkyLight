import { app, ipcMain, BrowserWindow } from 'electron'
import { DateTime } from 'luxon'
import type { ZodType } from 'zod'
import { ZodError } from 'zod'
import type { IpcChannel, IpcContract, IpcResult } from '@shared/ipc/contract'
import * as s from '@shared/ipc/schemas'
import { AppError } from '../services/errors'
import type { SettingsService } from '../services/settingsService'
import type { PeopleService } from '../services/peopleService'
import type { CalendarService } from '../services/calendarService'
import type { EventService } from '../services/eventService'
import type { GoogleAuth } from '../sync/googleAuth'
import type { GoogleSync } from '../sync/googleSync'
import type { IcsSync } from '../sync/icsSync'
import type { SyncManager } from '../sync/scheduler'
import type { BackupService } from '../backup/backupService'
import type { CountdownsService } from '../services/countdownsService'
import type { NotesService } from '../services/notesService'
import type { WeatherService } from '../services/weatherService'
import type { AuthService } from '../services/authService'
import type { ChoresService } from '../services/choresService'
import type { RewardsService } from '../services/rewardsService'
import type { MoneyService } from '../services/moneyService'
import type { ListsService } from '../services/listsService'
import type { MealsService } from '../services/mealsService'
import type { Kiosk } from '../kiosk/kiosk'
import type { Updater } from '../updater'
import type { RssService } from '../services/rssService'
import type { CameraService } from '../services/cameraService'
import type { BirdNetService } from '../services/birdnetService'
import type { CompanionServer } from '../companion/companionServer'
import type { TravelService } from '../services/travelService'
import type { SpotifyService } from '../services/spotifyService'
import type { OilersService } from '../services/oilersService'
import type { NotifyService } from '../services/notifyService'
import type { BinService } from '../services/binService'
import type { CallPhoneEntry, CallQualityReport, CallSignal, CallsOnlyPhoneDto } from '@shared/calls'
import type { CallRecording } from '../calls/callRecording'

export interface Services {
  settings: SettingsService
  people: PeopleService
  calendars: CalendarService
  events: EventService
  googleAuth: GoogleAuth
  googleSync: GoogleSync
  icsSync: IcsSync
  syncManager: SyncManager
  weather: WeatherService
  auth: AuthService
  chores: ChoresService
  rewards: RewardsService
  money: MoneyService
  lists: ListsService
  meals: MealsService
  kiosk: Kiosk
  notes: NotesService
  countdowns: CountdownsService
  backup: BackupService
  updater: Updater
  rss: RssService
  camera: CameraService
  birdnet: BirdNetService
  companion: CompanionServer
  travel: TravelService
  spotify: SpotifyService
  oilers: OilersService
  notify: NotifyService
  bins: BinService
  /** voice calls (v0.8.214) */
  calls: {
    phones: () => CallPhoneEntry[]
    send: (to: string, signal: CallSignal) => void
    quality: (r: CallQualityReport) => void
    /** v0.8.239: diagnostic call recordings (main/calls/callRecording.ts) */
    recording: CallRecording
    /** v0.8.224: the grandparents' calls-only phones */
    callsOnlyPhones: () => CallsOnlyPhoneDto[]
    removeCallsOnly: (id: string) => void
  }
}

/**
 * Channels behind the parental PIN gate. Enforced here in the main process —
 * the renderer's lock screen is UX, this is the security boundary.
 */
const PARENT_GATED: Set<IpcChannel> = new Set([
  'settings:set',
  'chat:clear',
  'bins:setUrl',
  'travel:setApiKey',
  'travel:test',
  'spotify:setClientId',
  'spotify:connect',
  'spotify:disconnect',
  'spotify:setShow',
  'spotify:setLyrics',
  'auth:setPin',
  'google:setCredentials',
  'google:connect',
  'google:disconnect',
  'google:setCalendarSelected',
  'ics:add',
  'calendars:create',
  'calendars:update',
  'calendars:delete',
  'people:create',
  'people:update',
  'people:delete',
  'events:create',
  'events:update',
  'events:delete',
  'chores:create',
  'chores:update',
  'chores:delete',
  'chores:checklistCreate',
  'chores:checklistUpdate',
  'chores:checklistDelete',
  'chores:approveUnlock',
  'chores:sendBackUnlock',
  'chores:setVideoGamesStars',
  'stars:adjust',
  'countdowns:create',
  'countdowns:update',
  'countdowns:delete',
  'rewards:create',
  'rewards:update',
  'rewards:delete',
  'rewards:grant',
  'rewards:deny',
  'dollars:add',
  'dollars:payOut',
  'dollars:setAllowance',
  'screensaver:pickFolder',
  'backup:pickFolder',
  'backup:clearFolder',
  'backup:restore',
  'camera:add',
  'camera:remove',
  'companion:issueToken',
  'companion:unpairAll',
  'companion:removePhone',
  'companion:addCallsPhone',
  'companion:removeCallsPhone'
])

/** Channels that mutate data, mapped to the domain the renderer should refetch. */
type MutationDomain = 'events' | 'people' | 'calendars' | 'settings' | 'lists' | 'meals' | 'chores' | 'notes' | 'countdowns' | 'travel' | 'bins'
const MUTATION_DOMAINS: Partial<Record<IpcChannel, MutationDomain>> = {
  'settings:set': 'settings',
  'travel:setApiKey': 'travel',
  'travel:test': 'travel',
  'people:create': 'people',
  'people:update': 'people',
  'people:delete': 'people',
  'calendars:create': 'calendars',
  'calendars:update': 'calendars',
  'calendars:delete': 'calendars',
  'events:create': 'events',
  'events:update': 'events',
  'events:delete': 'events',
  'google:connect': 'calendars',
  'google:disconnect': 'calendars',
  'google:setCalendarSelected': 'calendars',
  'ics:add': 'calendars',
  'lists:create': 'lists',
  'lists:update': 'lists',
  'lists:delete': 'lists',
  'lists:restore': 'lists',
  'listItems:add': 'lists',
  'listItems:toggle': 'lists',
  'listItems:delete': 'lists',
  'listItems:clearChecked': 'lists',
  'listItems:restore': 'lists',
  'meals:set': 'meals',
  'notes:add': 'notes',
  'countdowns:create': 'countdowns',
  // coins move with a "took them out" (balances live in the chores domain)
  'bins:takenOut': 'chores',
  'bins:setUrl': 'bins',
  'bins:refresh': 'bins',
  'countdowns:update': 'countdowns',
  'countdowns:delete': 'countdowns',
  'notes:done': 'notes',
  'notes:reply': 'notes',
  'notes:kioskReply': 'notes',
  'notes:kioskAdd': 'notes',
  'chat:send': 'notes',
  'chat:kioskSend': 'notes',
  'chat:seen': 'notes',
  'chat:clear': 'notes',
  'chores:create': 'chores',
  'chores:update': 'chores',
  'chores:delete': 'chores',
  'chores:complete': 'chores',
  'chores:uncomplete': 'chores',
  'chores:checklistCreate': 'chores',
  'chores:checklistUpdate': 'chores',
  'chores:checklistDelete': 'chores',
  'chores:approveUnlock': 'chores',
  'chores:sendBackUnlock': 'chores',
  'chores:setVideoGamesStars': 'chores',
  // balances refresh with the chores domain
  'stars:adjust': 'chores',
  'stars:useTime': 'chores',
  'stars:stopTimer': 'chores',
  'stars:adjustTimer': 'chores',
  // the Shop's rewards refresh with the chores domain too (a phone can edit them)
  'rewards:create': 'chores',
  'rewards:update': 'chores',
  'rewards:delete': 'chores',
  'rewards:redeem': 'chores',
  'rewards:grant': 'chores',
  'rewards:deny': 'chores',
  'rewards:setGoal': 'chores',
  'rewards:clearGoal': 'chores',
  // dollars (OPE-29) live in the same ledger as stars and gems
  'dollars:add': 'chores',
  'dollars:payOut': 'chores',
  'dollars:setAllowance': 'chores'
}

const broadcastListeners = new Set<(channel: string, payload: unknown) => void>()

/** Also hear every broadcast outside the windows (the companion relays dataChanged to phones). */
export function onBroadcast(fn: (channel: string, payload: unknown) => void): void {
  broadcastListeners.add(fn)
}

export function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload)
  }
  for (const fn of broadcastListeners) fn(channel, payload)
}

interface ChannelEntry {
  schema: ZodType | null
  fn: (req: unknown) => unknown
}
export type ChannelTable = Map<IpcChannel, ChannelEntry>

/**
 * Run one request through the full pipeline: gate → validate → handler →
 * change broadcast → envelope. Shared by ipcMain (gate: 'pin') and the
 * companion HTTP server (gate: 'none' — its bearer token IS the parent
 * credential, since issuing it required the PIN).
 */
export async function dispatch<K extends IpcChannel>(
  services: Services,
  table: ChannelTable,
  channel: K,
  payload: unknown,
  opts: { gate: 'pin' | 'none' }
): Promise<IpcResult<IpcContract[K]['res']>> {
  const entry = table.get(channel)
  if (!entry) return { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown channel' } }
  try {
    if (opts.gate === 'pin' && PARENT_GATED.has(channel)) services.auth.assertUnlocked()
    const req = entry.schema ? entry.schema.parse(payload) : payload
    const data = (await entry.fn(req)) as IpcContract[K]['res']
    const domain = MUTATION_DOMAINS[channel]
    if (domain) broadcast('push:dataChanged', { domain })
    return { ok: true, data }
  } catch (err) {
    if (err instanceof AppError) {
      return { ok: false, error: { code: err.code, message: err.message } }
    }
    if (err instanceof ZodError) {
      return { ok: false, error: { code: 'INVALID', message: err.issues[0]?.message ?? 'Invalid input' } }
    }
    console.error(`[ipc] ${channel} failed:`, err)
    return { ok: false, error: { code: 'INTERNAL', message: 'Something went wrong' } }
  }
}

export function registerIpcHandlers(services: Services, table: ChannelTable): void {
  for (const channel of table.keys()) {
    ipcMain.handle(channel, (_event, payload) => dispatch(services, table, channel, payload, { gate: 'pin' }))
  }
}

/** The single channel → {schema, handler} map consumed by ipcMain AND the companion HTTP API. */
export function buildChannelTable(services: Services): ChannelTable {
  const table: ChannelTable = new Map()
  function handle<K extends IpcChannel>(
    channel: K,
    schema: ZodType | null,
    fn: (req: IpcContract[K]['req']) => IpcContract[K]['res'] | Promise<IpcContract[K]['res']>
  ): void {
    table.set(channel, { schema, fn: fn as (req: unknown) => unknown })
  }

  handle('app:getInfo', null, () => ({
    version: app.getVersion(),
    platform: process.platform,
    zone: DateTime.local().zoneName ?? 'UTC'
  }))
  handle('app:installUpdate', null, () => services.updater.quitAndInstall())

  handle('settings:getAll', null, () => services.settings.getAll())
  handle('settings:set', s.settingsPatchSchema, (req) => {
    const result = services.settings.set(req.patch)
    if (req.patch.launchOnStartup !== undefined) services.kiosk.setLaunchOnStartup(req.patch.launchOnStartup)
    if (req.patch.companion !== undefined) services.companion.applySettings()
    if (req.patch.textSize !== undefined) services.kiosk.applyTextSize()
    return result
  })

  handle('people:list', null, () => services.people.list())
  handle('people:create', s.personCreateSchema, (req) => services.people.create(req))
  handle('people:update', s.personUpdateSchema, (req) => services.people.update(req))
  handle('people:delete', s.idSchema, (req) => services.people.remove(req.id))

  handle('calendars:list', null, () => services.calendars.list())
  handle('calendars:create', s.calendarCreateSchema, (req) => services.calendars.create(req))
  handle('calendars:update', s.calendarUpdateSchema, (req) => services.calendars.update(req))
  handle('calendars:delete', s.idSchema, (req) => services.calendars.remove(req.id))

  handle('events:getOccurrences', s.occurrenceQuerySchema, (req) => services.events.getOccurrences(req))
  handle('events:get', s.idSchema, (req) => services.events.getEvent(req.id))
  handle('events:create', s.eventCreateSchema, (req) => services.events.create(req))
  handle('events:update', s.eventUpdateSchema, (req) => services.events.update(req))
  handle('events:delete', s.eventDeleteSchema, (req) => services.events.remove(req))

  handle('google:getStatus', null, () => ({
    configured: services.googleAuth.isConfigured(),
    accounts: services.googleAuth.listAccounts()
  }))
  handle('google:setCredentials', s.googleCredentialsSchema, (req) =>
    services.googleAuth.setCredentials(req.clientId, req.clientSecret)
  )
  handle('google:connect', null, async () => {
    const result = await services.googleAuth.connect()
    services.syncManager.syncNow()
    return result
  })
  handle('google:disconnect', s.accountIdSchema, (req) => services.googleAuth.disconnect(req.accountId))
  handle('google:listRemoteCalendars', s.accountIdSchema, (req) =>
    services.googleSync.listRemoteCalendars(req.accountId)
  )
  handle('google:setCalendarSelected', s.googleCalendarSelectSchema, (req) => {
    services.googleSync.setCalendarSelected(req)
    if (req.selected) services.syncManager.syncNow()
  })

  handle('ics:add', s.icsAddSchema, (req) => {
    const row = services.icsSync.addFeed(req)
    services.syncManager.syncNow()
    return {
      id: row.id,
      provider: row.provider,
      name: row.name,
      color: row.color,
      readOnly: row.readOnly,
      visible: row.visible,
      arriveOffsetMinutes: row.arriveOffsetMin
    }
  })

  handle('sync:now', null, () => services.syncManager.syncNow())
  handle('sync:getStatus', null, () => services.syncManager.getStatus())

  handle('chores:list', null, () => services.chores.list())
  handle('chores:create', s.choreCreateSchema, (req) => services.chores.create(req))
  handle('chores:update', s.choreUpdateSchema, (req) => services.chores.update(req))
  handle('chores:delete', s.idSchema, (req) => services.chores.remove(req.id))
  handle('chores:getDay', s.choreDaySchema, (req) => services.chores.getDay(req.date))
  handle('chores:complete', s.choreCompleteSchema, (req) => services.chores.complete(req.choreId, req.date, req.personId))
  handle('chores:uncomplete', s.choreUncompleteSchema, (req) =>
    services.chores.uncomplete(req.choreId, req.date, req.personId)
  )
  handle('chores:checklists', null, () => services.chores.checklists())
  handle('chores:checklistCreate', s.checklistCreateSchema, (req) => services.chores.createChecklist(req))
  handle('chores:checklistUpdate', s.checklistUpdateSchema, (req) => services.chores.updateChecklist(req))
  handle('chores:checklistDelete', s.idSchema, (req) => services.chores.removeChecklist(req.id))
  handle('chores:checklistsDay', s.choreDaySchema, (req) => services.chores.checklistsDay(req.date))
  handle('chores:pendingUnlocks', s.choreDaySchema, (req) => services.chores.pendingUnlocks(req.date))
  handle('chores:videoGamesStars', null, () => services.chores.videoGamesStars())
  handle('chores:setVideoGamesStars', s.videoGamesStarsSchema, (req) => services.chores.setVideoGamesStars(req.stars))
  handle('chores:approveUnlock', s.unlockApproveSchema, (req) =>
    services.chores.approveUnlock(req.checklistId, req.personId, req.date, req.round)
  )
  handle('chores:sendBackUnlock', s.unlockApproveSchema, (req) =>
    services.chores.sendBackUnlock(req.checklistId, req.personId, req.date, req.round)
  )

  handle('stars:balances', null, () => services.chores.balances())
  handle('stars:adjust', s.starsAdjustSchema, (req) => services.rewards.adjust(req.personId, req.delta, req.currency ?? 'stars'))
  handle('stars:useTime', s.useTimeSchema, (req) => services.rewards.useTime(req.personId, req.stars, req.rewardId))
  handle('stars:log', s.gameTimeLogSchema, (req) => services.rewards.log(req.personId, req.limit))
  handle('stars:timers', null, () => services.rewards.timers())
  handle('stars:stopTimer', s.stopTimerSchema, (req) => services.rewards.stopTimer(req.id))
  handle('stars:adjustTimer', s.adjustTimerSchema, (req) => services.rewards.adjustTimer(req.id, req.minutes))

  handle('rewards:list', null, () => services.rewards.list())
  handle('rewards:create', s.rewardCreateSchema, (req) => services.rewards.create(req))
  handle('rewards:update', s.rewardUpdateSchema, (req) => services.rewards.update(req))
  handle('rewards:delete', s.idSchema, (req) => services.rewards.remove(req.id))
  handle('rewards:redeem', s.redeemSchema, (req) => services.rewards.redeem(req.rewardId, req.personId, req.stars))
  handle('rewards:redemptions', null, () => services.rewards.pendingRedemptions())
  handle('rewards:grant', s.grantSchema, (req) => services.rewards.grant(req.redemptionId))
  handle('rewards:deny', s.grantSchema, (req) => services.rewards.deny(req.redemptionId))
  // saving up (OPE-26): kids pick their own goal on the tablet, so not PIN-gated
  handle('rewards:goals', null, () => services.rewards.goals())
  handle('rewards:setGoal', s.goalSetSchema, (req) => services.rewards.setGoal(req.personId, req.rewardId))
  handle('rewards:clearGoal', s.goalClearSchema, (req) => services.rewards.clearGoal(req.personId))

  // dollars (OPE-29): real money owed; changing it is a parent's job (PIN on the tablet)
  handle('dollars:add', s.dollarsAmountSchema, (req) => services.money.add(req.personId, req.cents, req.note))
  handle('dollars:payOut', s.dollarsAmountSchema, (req) => services.money.payOut(req.personId, req.cents, req.note))
  handle('dollars:allowances', null, () => services.money.allowances())
  handle('dollars:setAllowance', s.allowanceSchema, (req) => services.money.setAllowance(req.personId, req.cents, req.weekday))
  handle('dollars:log', s.gameTimeLogSchema, (req) => services.money.log(req.personId, req.limit))

  handle('lists:getAll', null, () => services.lists.getAll())
  handle('lists:create', s.listCreateSchema, (req) => services.lists.create(req))
  handle('lists:update', s.listUpdateSchema, (req) => services.lists.update(req))
  handle('lists:delete', s.idSchema, (req) => services.lists.remove(req.id))
  handle('lists:restore', s.idSchema, (req) => services.lists.restore(req.id))
  handle('listItems:add', s.listItemAddSchema, (req) => services.lists.addItem(req.listId, req.text))
  handle('listItems:toggle', s.idSchema, (req) => services.lists.toggleItem(req.id))
  handle('listItems:delete', s.idSchema, (req) => services.lists.removeItem(req.id))
  handle('listItems:clearChecked', s.listIdSchema, (req) => services.lists.clearChecked(req.listId))
  handle('listItems:restore', s.listItemsRestoreSchema, (req) => services.lists.restoreItems(req.listId, req.items))

  handle('meals:getRange', s.mealsRangeSchema, (req) => services.meals.getRange(req.start, req.end))
  handle('meals:set', s.mealSetSchema, (req) => services.meals.set(req.date, req.slot, req.text))
  handle('call:phones', null, () => services.calls.phones())
  handle('call:send', s.callSendSchema, (req) => services.calls.send(req.to, req.signal))
  handle('call:quality', s.callQualitySchema, (req) => services.calls.quality(req))
  handle('call:recordTake', null, () => services.calls.recording.take())
  handle('call:recordSave', s.callRecordingSchema, (req) => services.calls.recording.save(req.wav, req.meta))
  handle('bins:status', null, () => services.bins.status())
  handle('bins:takenOut', s.binTakenOutSchema, (req) => services.bins.takenOut(req.date, req.personId))
  handle('bins:setUrl', s.binUrlSchema, (req) => services.bins.setUrl(req.url))
  handle('bins:refresh', null, () => services.bins.refreshNow())
  handle('countdowns:list', null, () => services.countdowns.list())
  handle('countdowns:create', s.countdownSchema, (req) => services.countdowns.create(req))
  handle('countdowns:update', s.countdownUpdateSchema, (req) => services.countdowns.update(req))
  handle('countdowns:delete', s.countdownDeleteSchema, (req) => services.countdowns.remove(req.id))
  handle('travel:leaveTimes', null, () => services.travel.leaveTimes())
  handle('travel:status', null, () => services.travel.status())
  handle('travel:setApiKey', s.travelKeySchema, (req) => services.travel.setApiKey(req.apiKey))
  handle('spotify:status', null, () => services.spotify.status())
  handle('spotify:setClientId', s.spotifyClientIdSchema, (req) => services.spotify.setClientId(req.clientId))
  handle('spotify:connect', null, () => services.spotify.connect())
  handle('spotify:disconnect', null, () => services.spotify.disconnect())
  handle('spotify:setShow', s.spotifyShowSchema, (req) => services.spotify.setShow(req.show))
  handle('spotify:setLyrics', s.spotifyLyricsSchema, (req) => services.spotify.setLyrics(req.on))
  handle('spotify:nowPlaying', null, () => services.spotify.nowPlaying())
  // v0.8.249: today's Oilers game for the screensaver card
  handle('oilers:today', null, () => services.oilers.today())
  // a tap on the screensaver card: keep the screensaver up (kiosk.controlTap), then tell Spotify
  handle('spotify:control', s.spotifyControlSchema, (req) => {
    services.kiosk.controlTap()
    return services.spotify.control(req.action)
  })
  // v0.8.228: the speaker picker on the same card (taps there don't close the screensaver either)
  // (the list is re-asked every 5 s while open, so this one doesn't count as a tap: the chip calls kiosk:controlTap)
  handle('spotify:devices', null, () => services.spotify.devices())
  handle('spotify:transfer', s.spotifyTransferSchema, (req) => {
    services.kiosk.controlTap()
    return services.spotify.transfer(req.deviceId)
  })
  handle('notify:publicKey', null, () => services.notify.publicKey())
  handle('notify:get', s.notifyEndpointSchema, (req) => services.notify.get(req.endpoint))
  handle('notify:subscribe', s.notifySubscribeSchema, (req) => services.notify.subscribe(req))
  handle('notify:subscribeFcm', s.notifySubscribeFcmSchema, (req) => services.notify.subscribeFcm(req))
  handle('notify:unsubscribe', s.notifyEndpointSchema, (req) => services.notify.unsubscribe(req.endpoint))
  handle('notify:test', s.notifyEndpointSchema, (req) => services.notify.test(req.endpoint))
  handle('travel:test', s.travelTestSchema, (req) => services.travel.test(req.destination))
  handle('notes:list', null, () => services.notes.list())
  handle('notes:add', s.noteAddSchema, (req) => services.notes.add(req))
  handle('chat:timeline', null, () => services.notes.timeline())
  handle('chat:send', s.chatSendSchema, (req) => services.notes.send(req, false))
  handle('chat:kioskSend', s.chatKioskSendSchema, (req) => services.notes.send({ text: req.text, authorId: null }, true))
  handle('chat:seen', null, () => services.notes.seen())
  handle('chat:clear', null, () => services.notes.clearAll())
  handle('notes:kioskAdd', s.noteKioskAddSchema, (req) => services.notes.add({ text: req.text, authorId: null, untilTonight: req.untilTonight }, true))
  handle('notes:done', s.noteDoneSchema, (req) => services.notes.done(req.id))
  handle('notes:recent', null, () => services.notes.recent())
  handle('notes:reply', s.noteReplySchema, (req) => services.notes.reply({ ...req, fromKiosk: false }))
  handle('notes:kioskReply', s.noteKioskReplySchema, (req) =>
    services.notes.reply({ ...req, authorId: null, fromKiosk: true })
  )

  handle('rss:getFeed', s.rssFeedSchema, (req) => services.rss.getFeed(req.feedId))

  handle('birdnet:getDetections', s.birdnetUrlSchema, (req) => services.birdnet.getDetections(req.url))

  handle('camera:list', null, () => services.camera.list())
  handle('camera:add', s.cameraAddSchema, (req) => services.camera.add(req.name, req.url))
  handle('camera:remove', s.cameraIdSchema, (req) => services.camera.remove(req.cameraId))
  handle('camera:start', s.cameraIdSchema, (req) => services.camera.start(req.cameraId))
  handle('camera:stop', s.cameraSessionSchema, (req) => services.camera.stop(req.sessionId))

  handle('weather:get', null, () => services.weather.get())
  handle('weather:searchCity', s.citySearchSchema, (req) => services.weather.searchCity(req.query))

  handle('screensaver:pickFolder', null, () => services.kiosk.pickFolder())
  handle('backup:status', null, () => services.backup.status())
  handle('backup:now', null, () => services.backup.backupNow())
  handle('backup:pickFolder', null, () => services.backup.pickFolder())
  handle('backup:clearFolder', null, () => services.backup.clearFolder())
  handle('backup:restore', s.backupRestoreSchema, (req) => services.backup.restore(req.name))
  handle('screensaver:listPhotos', null, () => services.kiosk.listPhotos())
  handle('kiosk:previewScreensaver', null, () => services.kiosk.previewScreensaver())
  handle('kiosk:wake', null, () => services.kiosk.wake())
  handle('kiosk:controlTap', null, () => services.kiosk.controlTap())

  handle('companion:getStatus', null, async () => ({ ...services.companion.getStatus(), secure: await services.companion.secure() }))
  handle('companion:issueToken', null, () => services.companion.issueToken())
  handle('companion:unpairAll', null, () => services.companion.unpairAll())
  handle('companion:notifyStatus', null, () => services.notify.status())
  handle('companion:testPhone', s.notifyPhoneSchema, (req) => services.notify.testPhone(req.id))
  handle('companion:removePhone', s.notifyPhoneSchema, (req) => services.notify.removePhone(req.id))
  handle('companion:addCallsPhone', s.callsPhoneNameSchema, (req) => services.companion.issueCallsToken(req.name))
  handle('companion:callsPhones', null, () => services.calls.callsOnlyPhones())
  handle('companion:removeCallsPhone', s.callsPhoneIdSchema, (req) => services.calls.removeCallsOnly(req.id))

  handle('auth:getStatus', null, () => ({
    pinSet: services.auth.pinSet(),
    unlocked: services.auth.isUnlocked()
  }))
  handle('auth:verifyPin', s.pinVerifySchema, (req) => ({ valid: services.auth.verifyPin(req.pin) }))
  handle('auth:setPin', s.pinSetSchema, (req) => services.auth.setPin(req.pin))
  handle('auth:lock', null, () => services.auth.lock())

  return table
}
