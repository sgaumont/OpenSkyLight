import type { WeatherAlert } from '../weatherAlerts'
import type { PushPrefs } from '../pushAlerts'
import type { NowPlayingDto, SpotifyControl, SpotifyDeviceDto, SpotifyStatus } from '../spotify'
import type { OilersGameDto } from '../oilers'
import type {
  NotifyStatusDto,
  AppSettings,
  BackupStatus,
  CountdownDto,
  LeaveTimeDto,
  TravelStatus,
  CountdownInput,
  GameTimeLogEntry,
  GameTimerDto,
  CalendarCreateInput,
  CalendarDto,
  CalendarUpdateInput,
  ChecklistDto,
  ChecklistInput,
  ChoreCreateInput,
  ChoreDto,
  ChoreUpdateInput,
  DayChecklistDto,
  DayChoreDto,
  EventCreateInput,
  EventDeleteInput,
  EventDto,
  EventUpdateInput,
  ListDto,
  ListItemDto,
  ListKind,
  MealSlotDto,
  MealSlotKind,
  NoteDto,
  ChatMessageDto,
  NoteInput,
  NoteReplyDto,
  NoteReplyInput,
  OccurrenceDto,
  PendingUnlockDto,
  PersonCreateInput,
  PersonDto,
  PersonUpdateInput,
  RedemptionDto,
  SavingGoalDto,
  AllowanceDto,
  RewardDto,
  RewardKind,
  Currency,
  StarBalanceDto,
  BinStatusDto
} from '../types'
import type { CallPhoneEntry, CallQualityReport, CallRecordingMeta, CallSignal, CallsOnlyPhoneDto } from '../calls'

/**
 * The single source of truth for renderer <-> main communication.
 * Every operation appears here once; main registers a zod-validated handler per
 * channel and the renderer gets a fully typed `ipcInvoke`.
 */
export type IpcContract = {
  'app:getInfo': { req: void; res: { version: string; platform: string; zone: string } }
  'app:installUpdate': { req: void; res: void }

  'settings:getAll': { req: void; res: AppSettings }
  'settings:set': { req: { patch: Partial<AppSettings> }; res: AppSettings }

  'people:list': { req: void; res: PersonDto[] }
  'people:create': { req: PersonCreateInput; res: PersonDto }
  'people:update': { req: PersonUpdateInput; res: PersonDto }
  'people:delete': { req: { id: string }; res: void }

  'calendars:list': { req: void; res: CalendarDto[] }
  'calendars:create': { req: CalendarCreateInput; res: CalendarDto }
  'calendars:update': { req: CalendarUpdateInput; res: CalendarDto }
  'calendars:delete': { req: { id: string }; res: void }

  'events:getOccurrences': { req: { start: string; end: string }; res: OccurrenceDto[] }
  'events:get': { req: { id: string }; res: EventDto | null }
  'events:create': { req: EventCreateInput; res: EventDto }
  'events:update': { req: EventUpdateInput; res: void }
  'events:delete': { req: EventDeleteInput; res: void }

  'google:getStatus': {
    req: void
    res: { configured: boolean; accounts: { id: string; email: string; error: string | null }[] }
  }
  'google:setCredentials': { req: { clientId: string; clientSecret: string }; res: void }
  'google:connect': { req: void; res: { email: string } }
  'google:disconnect': { req: { accountId: string }; res: void }
  'google:listRemoteCalendars': {
    req: { accountId: string }
    res: { id: string; name: string; color: string; primary: boolean; readOnly: boolean; selected: boolean }[]
  }
  'google:setCalendarSelected': {
    req: {
      accountId: string
      googleCalendarId: string
      name: string
      color: string
      readOnly: boolean
      selected: boolean
    }
    res: void
  }

  'ics:add': { req: { url: string; name: string; color: string }; res: CalendarDto }

  'chores:list': { req: void; res: ChoreDto[] }
  'chores:create': { req: ChoreCreateInput; res: ChoreDto }
  'chores:update': { req: ChoreUpdateInput; res: ChoreDto }
  'chores:delete': { req: { id: string }; res: void }
  'chores:getDay': { req: { date: string }; res: DayChoreDto[] }
  /** unlocked = the checklist title when this tick finished one for that person */
  'chores:complete': { req: { choreId: string; date: string; personId: string }; res: { balance: number; unlocked?: string } }
  'chores:uncomplete': { req: { choreId: string; date: string; personId?: string }; res: { balance: number } }
  'chores:checklists': { req: void; res: ChecklistDto[] }
  'chores:checklistCreate': { req: ChecklistInput; res: ChecklistDto }
  'chores:checklistUpdate': { req: ChecklistInput & { id: string }; res: ChecklistDto }
  'chores:checklistDelete': { req: { id: string }; res: void }
  'chores:checklistsDay': { req: { date: string }; res: DayChecklistDto[] }
  'chores:pendingUnlocks': { req: { date: string }; res: PendingUnlockDto[] }
  /** `round`: which finished Video Games round (checklistId = VIDEO_GAMES_SET_ID) */
  'chores:approveUnlock': { req: { checklistId: string; personId: string; date: string; round?: number }; res: void }
  'chores:sendBackUnlock': { req: { checklistId: string; personId: string; date: string; round?: number }; res: void }
  /** controllers paid per finished Video Games round */
  'chores:videoGamesStars': { req: void; res: { stars: number } }
  'chores:setVideoGamesStars': { req: { stars: number }; res: { stars: number } }

  'stars:balances': { req: void; res: StarBalanceDto[] }
  /** a parent's correction: adds `delta` (may be negative) to the person's balance */
  'stars:adjust': { req: { personId: string; delta: number; currency?: Currency }; res: { balance: number } }
  /** a kid uses all their saved-up controllers ("use your time"): balance → 0; not PIN-gated */
  'stars:useTime': { req: { personId: string; stars?: number; rewardId?: string }; res: { used: number; minutes: number; timer: GameTimerDto | null } }
  /** game timers counting down (and finished ones not yet acknowledged) */
  'stars:timers': { req: void; res: GameTimerDto[] }
  /** stop early: the time left comes back as controllers (rounded up to a minute, capped at what was spent) */
  'stars:stopTimer': { req: { id: string }; res: { refunded: number } }
  'stars:adjustTimer': { req: { id: string; minutes: number }; res: GameTimerDto }
  /** the game time log, newest first; one kid or everyone */
  'stars:log': { req: { personId: string | null; limit: number }; res: GameTimeLogEntry[] }

  'lists:getAll': { req: void; res: ListDto[] }
  'lists:create': { req: { name: string; color: string; kind: ListKind }; res: ListDto }
  'lists:update': { req: { id: string; name?: string; color?: string }; res: ListDto }
  'lists:delete': { req: { id: string }; res: void }
  'lists:restore': { req: { id: string }; res: void }
  'listItems:add': { req: { listId: string; text: string }; res: ListItemDto }
  'listItems:toggle': { req: { id: string }; res: void }
  'listItems:delete': { req: { id: string }; res: void }
  'listItems:clearChecked': { req: { listId: string }; res: ListItemDto[] }
  'listItems:restore': { req: { listId: string; items: { id: string; text: string; sortOrder: number }[] }; res: void }

  'meals:getRange': { req: { start: string; end: string }; res: MealSlotDto[] }
  'meals:set': { req: { date: string; slot: MealSlotKind; text: string | null }; res: void }

  /** today's and future countdowns, soonest first */
  // voice calls (v0.8.214): the tablet's side; phones use POST /api/call + their event stream
  'call:phones': { req: void; res: CallPhoneEntry[] }
  'call:send': { req: { to: string; signal: CallSignal }; res: void }
  /** v0.8.217: a call-quality report (the tablet's own or the phone's), kept for GET /api/call-quality */
  'call:quality': { req: CallQualityReport; res: void }
  /** v0.8.239: record this call's mic? (takes the `record-next-call` flag file; null = no) */
  'call:recordTake': { req: void; res: { seconds: number } | null }
  'call:recordSave': { req: { wav: Uint8Array; meta: CallRecordingMeta }; res: { file: string } }
  'bins:status': { req: void; res: BinStatusDto }
  'bins:takenOut': { req: { date: string; personId: string | null }; res: BinStatusDto }
  'bins:setUrl': { req: { url: string | null }; res: BinStatusDto }
  'bins:refresh': { req: void; res: BinStatusDto }
  'countdowns:list': { req: void; res: CountdownDto[] }
  'countdowns:create': { req: CountdownInput; res: CountdownDto }
  'countdowns:update': { req: CountdownInput & { id: string }; res: CountdownDto }
  'countdowns:delete': { req: { id: string }; res: void }

  /** "Leave by" times for events in the next day that have a location and a known drive */
  'travel:leaveTimes': { req: void; res: LeaveTimeDto[] }
  'travel:status': { req: void; res: TravelStatus }
  /** null removes the key */
  'travel:setApiKey': { req: { apiKey: string | null }; res: void }

  /** Spotify "Now playing" on the screensaver (v0.8.226): one account, music only */
  'spotify:status': { req: void; res: SpotifyStatus }
  /** the user's Spotify app Client ID; null removes it (and signs out) */
  'spotify:setClientId': { req: { clientId: string | null }; res: void }
  /** opens the browser to sign in; resolves once Spotify comes back */
  'spotify:connect': { req: void; res: { account: string } }
  'spotify:disconnect': { req: void; res: void }
  'spotify:setShow': { req: { show: boolean }; res: void }
  /** v0.8.229: lyrics on the Now playing card */
  'spotify:setLyrics': { req: { on: boolean }; res: void }
  /** the song playing right now, or null (paused, nothing, a podcast, not set up, or turned off) */
  'spotify:nowPlaying': { req: void; res: NowPlayingDto | null }
  /** v0.8.227: Pause / Play / Next from the screensaver card; returns the state after it */
  'spotify:control': { req: { action: SpotifyControl }; res: NowPlayingDto | null }
  /** v0.8.228: the card's "Play on" list */
  'spotify:devices': { req: void; res: SpotifyDeviceDto[] }
  /** v0.8.228: move the music to that speaker (keeps playing) */
  'spotify:transfer': { req: { deviceId: string }; res: NowPlayingDto | null }
  /** v0.8.249: the Oilers' game today (before, live or final), or null on a day without one */
  'oilers:today': { req: void; res: OilersGameDto | null }

  /** phone notifications (Web Push): the kiosk's public key, for the phone to subscribe with */
  'notify:publicKey': { req: void; res: { publicKey: string } }
  /** this phone's settings, or null when it hasn't turned notifications on */
  'notify:get': { req: { endpoint: string }; res: { personId: string | null; prefs: PushPrefs } | null }
  /** turn on / update: whose phone it is and which alerts it wants */
  'notify:subscribe': {
    req: { endpoint: string; p256dh: string; auth: string; personId: string | null; prefs: PushPrefs }
    res: void
  }
  /**
   * the Android app (Firebase Cloud Messaging): turn on / update, same prefs as Web Push. Its
   * endpoint for the other notify:* calls (and chat:send) is the returned "fcm:<token>".
   */
  'notify:subscribeFcm': {
    req: { token: string; personId: string | null; prefs: PushPrefs; deviceName?: string | null }
    res: { endpoint: string }
  }
  'notify:unsubscribe': { req: { endpoint: string }; res: void }
  'notify:test': { req: { endpoint: string }; res: { delivered: boolean } }
  /** one live lookup from home, to check the key and the address */
  'travel:test': { req: { destination: string }; res: { minutes: number | null } }

  'notes:list': { req: void; res: NoteDto[] }
  'notes:add': { req: NoteInput; res: NoteDto }
  /** the phone's conversations: on the kiosk now, plus the last couple of days' */
  'notes:recent': { req: void; res: NoteDto[] }
  /** a reply from a phone (puts a done note back on the kiosk) */
  'notes:reply': { req: NoteReplyInput; res: NoteReplyDto }
  /** a reply tapped or typed on the tablet — kiosk-only, so a phone can't post as the tablet */
  'notes:kioskReply': { req: { noteId: string; text: string }; res: NoteReplyDto }
  /** the one family conversation, oldest first */
  'chat:timeline': { req: void; res: ChatMessageDto[] }
  /** a message from a phone; photo = a name from POST /api/chat-photos (the text may then be empty) */
  'chat:send': {
    req: { text: string; photo?: string | null; authorId?: string | null; ring?: boolean; deviceName?: string | null; endpoint?: string | null }
    res: ChatMessageDto
  }
  /** a message from the tablet (also marks the phones' messages seen) */
  'chat:kioskSend': { req: { text: string }; res: ChatMessageDto }
  /** the tablet has seen every phone message so far */
  'chat:seen': { req: void; res: void }
  /** v0.8.234: delete the whole family conversation (phones; PIN-gated on the tablet) */
  'chat:clear': { req: void; res: { deleted: number } }
  /** a chat started on the tablet (to the phones) */
  'notes:kioskAdd': { req: { text: string; untilTonight: boolean }; res: NoteDto }
  'notes:done': { req: { id: string }; res: void }

  'rewards:list': { req: void; res: RewardDto[] }
  'rewards:create': { req: { title: string; costStars: number; kind?: RewardKind; bonusMinutes?: number; icon?: string | null; currency?: Currency }; res: RewardDto }
  'rewards:update': {
    req: { id: string; title?: string; costStars?: number; active?: boolean; kind?: RewardKind; bonusMinutes?: number; icon?: string | null; currency?: Currency }
    res: RewardDto
  }
  'rewards:delete': { req: { id: string }; res: void }
  'rewards:redeem': { req: { rewardId: string; personId: string; stars?: number }; res: RedemptionDto }
  'rewards:redemptions': { req: void; res: RedemptionDto[] }
  'rewards:grant': { req: { redemptionId: string }; res: void }
  'rewards:deny': { req: { redemptionId: string }; res: void }
  /** saving up for a coin reward (OPE-26): one goal per kid */
  'rewards:goals': { req: void; res: SavingGoalDto[] }
  'rewards:setGoal': { req: { personId: string; rewardId: string }; res: SavingGoalDto }
  'rewards:clearGoal': { req: { personId: string }; res: void }
  /** dollars (OPE-29): real money owed, in cents */
  'dollars:add': { req: { personId: string; cents: number; note?: string }; res: { dollars: number } }
  'dollars:payOut': { req: { personId: string; cents: number; note?: string }; res: { dollars: number } }
  'dollars:allowances': { req: void; res: AllowanceDto[] }
  'dollars:setAllowance': { req: { personId: string; cents: number; weekday: number }; res: AllowanceDto | null }
  'dollars:log': { req: { personId: string | null; limit: number }; res: GameTimeLogEntry[] }

  'camera:list': { req: void; res: { id: string; name: string }[] }
  'camera:add': { req: { name: string; url: string }; res: { id: string; name: string } }
  'camera:remove': { req: { cameraId: string }; res: void }
  /** Start (or join) the stream; returns the playable URL and a per-viewer session id. */
  'camera:start': { req: { cameraId: string }; res: { wsUrl: string; sessionId: string } }
  /** Stop must present the session id from start — stale stops can't kill newer streams. */
  'camera:stop': { req: { sessionId: string }; res: void }

  'rss:getFeed': {
    req: { feedId: string }
    res: {
      feedId: string
      label: string
      items: { title: string; link: string | null; publishedAt: string | null }[]
      fetchedAt: string
    }
  }

  'birdnet:getDetections': {
    req: { url: string }
    res: {
      /** normalized origin the tile should persist */
      url: string
      label: string
      detections: {
        id: number
        commonName: string
        scientificName: string
        confidence: number
        timestamp: string
        /** osl-bird:// proxy URL for the species photo */
        image: string
      }[]
      fetchedAt: string
    }
  }

  'weather:get': {
    req: void
    res: {
      temperature: number
      code: number
      isDay: boolean
      unit: 'f' | 'c'
      label: string
      daily: { date: string; code: number; high: number; low: number; precipProb: number | null }[]
      alerts: WeatherAlert[]
      fetchedAt: string
    } | null
  }
  'weather:searchCity': { req: { query: string }; res: { label: string; lat: number; lon: number }[] }

  'backup:status': { req: void; res: BackupStatus }
  'backup:now': { req: void; res: BackupStatus }
  'backup:pickFolder': { req: void; res: BackupStatus }
  'backup:clearFolder': { req: void; res: BackupStatus }
  /** replaces all data with a backup and restarts the app */
  'backup:restore': { req: { name: string }; res: void }
  'screensaver:pickFolder': { req: void; res: { folder: string | null } }
  'screensaver:listPhotos': { req: void; res: string[] }
  'kiosk:previewScreensaver': { req: void; res: void }
  'kiosk:wake': { req: void; res: void }
  /** v0.8.228: a tap on a screensaver card control (not a wake tap): keep the screensaver up */
  'kiosk:controlTap': { req: void; res: void }

  'companion:getStatus': {
    req: void
    res: {
      running: boolean
      port: number
      urls: string[]
      pairedCount: number
      lastError: string | null
      /** the secure Tailscale address (https://<host>/ via `tailscale serve`) that phone notifications need */
      secure: { host: string | null; certs: boolean; serving: boolean }
      /** the Android app (Family Skyview) bundled with this build: phones download it from `path` */
      androidApp: { version: string; sizeBytes: number; path: string } | null
      /** v0.8.246: other apps from the phone-apps folder next to the exe; phones download each from `path` */
      phoneApps: { name: string; version: string; sizeBytes: number; path: string }[]
    }
  }
  /** Mints a fresh pairing token (parent-gated); the token only ever lives in the URL fragment. */
  'companion:issueToken': { req: void; res: { url: string } }
  'companion:unpairAll': { req: void; res: void }
  /** tablet Settings: is the Android (Firebase) key there, and which phones get notifications */
  'companion:notifyStatus': { req: void; res: NotifyStatusDto }
  'companion:testPhone': { req: { id: string }; res: { delivered: boolean } }
  'companion:removePhone': { req: { id: string }; res: void }
  /**
   * v0.8.224: calls-only phones (the grandparents'): pair one by name (parent-gated; the QR link
   * carries its token once), list them, remove one (parent-gated; its app is cut off at once)
   */
  'companion:addCallsPhone': { req: { name: string }; res: { url: string; id: string } }
  'companion:callsPhones': { req: void; res: CallsOnlyPhoneDto[] }
  'companion:removeCallsPhone': { req: { id: string }; res: void }

  'auth:getStatus': { req: void; res: { pinSet: boolean; unlocked: boolean } }
  'auth:verifyPin': { req: { pin: string }; res: { valid: boolean } }
  'auth:setPin': { req: { pin: string | null }; res: void }
  'auth:lock': { req: void; res: void }

  'sync:now': { req: void; res: void }
  'sync:getStatus': {
    req: void
    res: {
      state: 'idle' | 'syncing' | 'error'
      lastError: string | null
      calendars: {
        id: string
        name: string
        provider: string
        lastSyncedAt: string | null
        syncError: string | null
      }[]
    }
  }
}

export type IpcChannel = keyof IpcContract
export type IpcReq<K extends IpcChannel> = IpcContract[K]['req']
export type IpcRes<K extends IpcChannel> = IpcContract[K]['res']

/** Channel prefixes the preload bridge will allow through. */
export const ALLOWED_CHANNEL_PREFIXES = [
  'app:',
  'settings:',
  'people:',
  'calendars:',
  'events:',
  'google:',
  'ics:',
  'sync:',
  'weather:',
  'auth:',
  'chores:',
  'stars:',
  'rewards:',
  'lists:',
  'listItems:',
  'meals:',
  'notes:',
  'chat:',
  'countdowns:',
  'bins:',
  'call:',
  'travel:',
  'spotify:',
  'oilers:',
  'screensaver:',
  'backup:',
  'kiosk:',
  'rss:',
  'camera:',
  'companion:',
  'birdnet:'
] as const

/** Envelope used for every invoke result so errors cross the bridge cleanly. */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } }
