export type PersonRole = 'parent' | 'child'

export interface PersonDto {
  id: string
  name: string
  color: string
  role: PersonRole
  sortOrder: number
}

export interface PersonCreateInput {
  name: string
  color: string
  role: PersonRole
}

export interface PersonUpdateInput {
  id: string
  name?: string
  color?: string
  role?: PersonRole
  sortOrder?: number
}

export type CalendarProvider = 'local' | 'google' | 'ics'

export interface CalendarDto {
  id: string
  provider: CalendarProvider
  name: string
  color: string
  readOnly: boolean
  visible: boolean
  /** be there this many minutes before an event starts; 0 = no arrive-by time */
  arriveOffsetMinutes: number
}

export interface CalendarCreateInput {
  name: string
  color: string
}

export interface CalendarUpdateInput {
  id: string
  name?: string
  color?: string
  visible?: boolean
  arriveOffsetMinutes?: number
}

export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly' | 'yearly'

/** Simplified recurrence model used by the UI; converted to/from RRULE strings. */
export interface RecurrenceInput {
  freq: RecurrenceFreq
  interval?: number
  /** 0 = Monday ... 6 = Sunday (rrule convention) */
  byWeekdays?: number[]
  /** ISO date (inclusive last day the rule applies) */
  untilDate?: string
  count?: number
}

export type EventStatus = 'confirmed' | 'cancelled'

export interface EventDto {
  id: string
  calendarId: string
  title: string
  description: string | null
  location: string | null
  /** UTC ISO instant */
  startAt: string
  endAt: string
  /** IANA zone the event was created in */
  tz: string
  allDay: boolean
  rrule: string | null
  recurrence: RecurrenceInput | null
  recurringEventId: string | null
  originalStartAt: string | null
  status: EventStatus
  readOnly: boolean
  personIds: string[]
}

export interface OccurrenceDto {
  /** Unique per occurrence: `${eventId}|${occurrenceStart}` */
  key: string
  /** Row that holds this occurrence's data (exception row id if overridden) */
  eventId: string
  /** Master series row id (= eventId when not an exception) */
  masterId: string
  calendarId: string
  title: string
  location: string | null
  /** UTC ISO instants */
  start: string
  end: string
  allDay: boolean
  isRecurring: boolean
  readOnly: boolean
  /** Original (pre-override) start; the key used for `this`/`following` edits */
  occurrenceStart: string
  personIds: string[]
  /** UTC ISO: when to be there (start − the calendar's arrival offset); null when it has none or all day */
  arriveBy: string | null
}

export interface EventPatch {
  title?: string
  description?: string | null
  location?: string | null
  start?: string
  end?: string
  tz?: string
  allDay?: boolean
  personIds?: string[]
  /** undefined = leave unchanged; null = remove recurrence */
  recurrence?: RecurrenceInput | null
}

export interface EventCreateInput {
  calendarId: string
  title: string
  description?: string | null
  location?: string | null
  start: string
  end: string
  tz: string
  allDay: boolean
  personIds: string[]
  recurrence?: RecurrenceInput | null
}

export type EditScope = 'this' | 'following' | 'all'

export interface EventUpdateInput {
  id: string
  scope: EditScope
  /** Required when scope is 'this' or 'following' on a recurring event */
  occurrenceStart?: string
  changes: EventPatch
}

export interface EventDeleteInput {
  id: string
  scope: EditScope
  occurrenceStart?: string
}

export type CalendarViewKind = 'home' | 'day' | 'week' | 'month' | 'agenda' | 'chores' | 'lists' | 'chats' | 'shop' | 'am' | 'pm'

export type HomeTileType =
  | 'todayEvents'
  | 'weekAgenda'
  | 'weather'
  | 'choresProgress'
  | 'starBalances'
  | 'list'
  | 'meals'
  | 'clock'
  | 'photo'
  | 'news'
  | 'camera'
  | 'birdnet'
  | 'timer'
  | 'countdowns'
  /** one-off To do items (v0.8.189) */
  | 'todo'

export interface HomeTileConfig {
  /** 'list' tiles: which list to show */
  listId?: string
  /** 'news' tiles: which preset feed (see shared/rss.ts) */
  feedId?: string
  /** 'camera' tiles: which configured camera to stream */
  cameraId?: string
  /** 'birdnet' tiles: the BirdNET-Go base URL on the LAN */
  birdnetUrl?: string
  /** any tile: text size as a percent of the Home tab's size (absent = 100) */
  textSize?: number
}

export interface CameraDto {
  id: string
  name: string
}

export interface HomeTile {
  id: string
  type: HomeTileType
  /** grid cell coords (0-based) and spans */
  x: number
  y: number
  w: number
  h: number
  config?: HomeTileConfig
}

export type ListKind = 'grocery' | 'todo' | 'custom'

export interface ListItemDto {
  id: string
  text: string
  checked: boolean
  sortOrder: number
}

export interface ListDto {
  id: string
  name: string
  color: string
  kind: ListKind
  items: ListItemDto[]
}

export type MealSlotKind = 'breakfast' | 'lunch' | 'dinner' | 'snack'

export const MEAL_SLOTS: MealSlotKind[] = ['breakfast', 'lunch', 'dinner', 'snack']

export interface MealSlotDto {
  /** YYYY-MM-DD */
  date: string
  slot: MealSlotKind
  text: string
}

export type ChoreRoutine = 'morning' | 'evening' | null
/** 'anyone' = whoever does it first claims it; 'each' = every assignee has to do it */
export type ChoreMode = 'anyone' | 'each' | 'videogames'

/** The Video Games set's id where a checklist id goes (its day card, its sign-off requests). */
export const VIDEO_GAMES_SET_ID = 'videogames'

/** A chore belongs to no one: whoever does it claims it when checking it off. */
export interface ChoreDto {
  id: string
  title: string
  icon: string | null
  starsValue: number
  /** coins paid alongside the stars */
  coinsValue: number
  /** real money a tick pays, in cents (OPE-29) */
  dollarsCents: number
  /** null = one-time chore on anchorDate */
  recurrence: RecurrenceInput | null
  /** YYYY-MM-DD; first day the chore applies (and the only day for one-offs) */
  anchorDate: string
  routine: ChoreRoutine
  active: boolean
  sortOrder: number
  mode: ChoreMode
  /** who has to do an 'each' chore; [] for 'anyone' */
  assignees: string[]
  /** how many times it can be done on each day it's due (per person for 'each'); null = no limit */
  times: number | null
  /** a one-off To do: on every day from anchorDate until someone ticks it, then gone */
  untilDone: boolean
}

export interface ChoreCreateInput {
  title: string
  starsValue: number
  /** 0 when left out */
  coinsValue?: number
  /** cents; 0 when left out */
  dollarsCents?: number
  recurrence?: RecurrenceInput | null
  anchorDate?: string
  routine?: ChoreRoutine
  mode?: ChoreMode
  assignees?: string[]
  times?: number | null
  /** a one-off To do (always 'anyone', once, no stars — coins optional) */
  untilDone?: boolean
}

export interface ChoreUpdateInput {
  id: string
  title?: string
  starsValue?: number
  coinsValue?: number
  dollarsCents?: number
  recurrence?: RecurrenceInput | null
  anchorDate?: string
  routine?: ChoreRoutine
  active?: boolean
  mode?: ChoreMode
  assignees?: string[]
  times?: number | null
}

export interface DayChoreDto {
  choreId: string
  title: string
  icon: string | null
  starsValue: number
  coinsValue: number
  /** cents */
  dollarsCents: number
  routine: ChoreRoutine
  /** 'anyone': claimed; 'each': every assignee has done it */
  completed: boolean
  /** who claimed an 'anyone' chore; null while it's still to do (and always for 'each') */
  completedBy: string | null
  mode: ChoreMode
  /** 'each': who has to do it (current family members only) */
  assignees: string[]
  /** 'each': who has done it as many times as it takes (once, for no limit) */
  doneBy: string[]
  /** times per person (per chore for 'anyone') on this day; null = no limit */
  times: number | null
  /** who did it each time today, oldest first — a person appears once per time */
  claims: string[]
  /** a one-off To do */
  untilDone: boolean
  /** when the To do was ticked (it shows ticked for TODO_UNDO_MS, then disappears) */
  doneAt: string | null
  /** a routine step's countdown in minutes; null = none */
  timerMinutes: number | null
}

/** A kid's morning or evening routine (v0.8.200): a checklist shown on the tablet's AM / PM tab. */
export type RoutineSlot = 'am' | 'pm'

/** A set of chores each assignee must finish on a day to unlock something (e.g. video game time). */
export interface ChecklistDto {
  id: string
  title: string
  assignees: string[]
  /** null = one day only, on anchorDate */
  recurrence: RecurrenceInput | null
  anchorDate: string
  items: { id: string; title: string; icon: string | null; timerMinutes: number | null }[]
  /** set = an AM / PM routine (one kid, coins on approval) */
  slot: RoutineSlot | null
  coins: number
  /** "HH:MM" to be done by */
  dueTime: string | null
}

export interface ChecklistInput {
  title: string
  assignees: string[]
  recurrence: RecurrenceInput | null
  anchorDate?: string
  /** the full item list: an id keeps (and renames) that item, no id adds one, missing ids are removed */
  items: { id?: string; title: string; icon?: string | null; timerMinutes?: number | null }[]
  /** routines only (left out = unchanged on update, plain checklist on create) */
  slot?: RoutineSlot | null
  coins?: number
  dueTime?: string | null
}

/** locked = items left; pending = all done, waiting for a parent; approved = unlocked */
export type UnlockState = 'locked' | 'pending' | 'approved'

export interface DayChecklistDto {
  checklistId: string
  title: string
  items: DayChoreDto[]
  /** done/total: this round's tasks (Video Games starts over after each finished round) */
  people: { personId: string; done: number; total: number; unlock: UnlockState; rounds?: number }[]
  /** 'videogames': the day's Video Games set, paying `stars` per finished round once approved */
  kind?: 'checklist' | 'videogames'
  stars?: number
  /** an AM / PM routine (shown on its tab, not with the other checklists) */
  slot?: RoutineSlot | null
  coins?: number
  dueTime?: string | null
}

export interface PendingUnlockDto {
  checklistId: string
  title: string
  personId: string
  date: string
  kind: 'checklist' | 'videogames'
  /** Video Games: which finished round (1st, 2nd… time through the set that day) */
  round?: number
  stars?: number
  /** a routine's coins, paid on approval */
  coins?: number
}

export interface CountdownDto {
  id: string
  title: string
  emoji: string | null
  /** ISO date */
  date: string
}

export interface CountdownInput {
  title: string
  emoji: string | null
  date: string
}

/** A kid's game time counting down on the kiosk. */
export interface GameTimerDto {
  id: string
  personId: string
  /** UTC ISO */
  startedAt: string
  endsAt: string
  /** total minutes, setup included */
  minutes: number
  /** controllers spent on it — the most a stop-early refund gives back (the setup minutes were free) */
  points?: number
  /** the dynamic reward it was bought with (absent on timers from before rewards had kinds: Video Game Time) */
  rewardId?: string
  /** that reward's name when it started, for the pill and "… is up" */
  title?: string
  /** its bonus minutes (absent: the old fixed 3 setup minutes) */
  bonusMinutes?: number
}

/** One line of the game time log: a gain (+), loss or use (−), with the kid's balance right after. */
/** The two things kids earn: stars (also game-time minutes) and coins (fixed-price rewards only). */
export type Currency = 'stars' | 'coins'
/** What the ledger can hold: the Shop's two currencies plus dollars (cents; real money owed, never spent in the Shop). */
export type LedgerCurrency = Currency | 'dollars'

export interface GameTimeLogEntry {
  id: string
  personId: string
  delta: number
  /** UTC ISO */
  at: string
  note: string
  /** that currency's balance right after this line */
  balanceAfter: number
  currency: LedgerCurrency
}

export interface StarBalanceDto {
  personId: string
  /** stars */
  balance: number
  coins: number
  /** real money owed to them, in cents (OPE-29; never spent in the Shop) */
  dollars: number
}

/** A kid's weekly allowance (OPE-29): `cents` added every `weekday` (1 = Monday … 7 = Sunday). */
export interface AllowanceDto {
  personId: string
  cents: number
  weekday: number
  /** YYYY-MM-DD it's next added */
  nextOn: string
}

export type RewardKind = 'static' | 'dynamic'

/** The Video Game Time reward the database starts with (it was built into the Shop before rewards had kinds). */
export const VIDEO_GAME_REWARD_ID = 'video-game-time'

export interface RewardDto {
  id: string
  title: string
  icon: string | null
  /** static: what it costs; dynamic: unused (the kid picks) */
  costStars: number
  active: boolean
  /** static: a fixed cost, a parent grants it; dynamic: the kid picks how many stars (1 a minute) and a timer runs */
  kind: RewardKind
  /** dynamic: minutes added to the timer on top of the stars spent */
  bonusMinutes: number
  /** what `costStars` is counted in; dynamic rewards are always stars */
  currency: Currency
}

/**
 * The coin reward a kid is saving up for (OPE-26): one per kid, set by the kid in the Shop. Only
 * shows progress; their coins stay spendable. Gone when a parent OKs that reward for them.
 */
export interface SavingGoalDto {
  personId: string
  rewardId: string
  /** when it was picked: a goal picked again counts as new (its "saved up" alert can come again) */
  setAt: string
}

/** A kid asking to buy something in the Shop; nothing is spent until a parent grants it. */
export interface RedemptionDto {
  id: string
  rewardId: string
  rewardTitle: string
  /** dynamic: a timer starts on grant */
  rewardKind: RewardKind
  personId: string
  /** the stars asked for (charged on grant) */
  starsSpent: number
  /** dynamic: how long the timer will run (stars + the reward's bonus) */
  minutes: number | null
  redeemedAt: string
  status: 'pending' | 'granted' | 'denied'
  /** already taken off their balance (requests from before parents approved first) */
  charged: boolean
  /** what `starsSpent` is counted in */
  currency: Currency
}

/** Text sizes as whole percentages (see shared/textSize.ts). */
export interface TextSizeSettings {
  /** the whole app, header included (applied as the window zoom factor) */
  global: number
  /** absolute per-tab overrides; a missing tab follows `global` */
  tabs: Partial<Record<CalendarViewKind, number>>
  /** meal strips under each Week day, as a percent of the Week tab size (absent = 100) */
  weekMeals?: number
}

export interface NoteDto {
  id: string
  text: string
  /** family member it's from, if the poster picked one */
  authorId: string | null
  createdAt: string
  /** set for "until tonight" notes */
  expiresAt: string | null
  /** set once it's off the kiosk (only the phone's recent list shows these) */
  doneAt: string | null
  /** started on the tablet (a chat to the phones) rather than from a phone */
  fromKiosk: boolean
  /** the conversation under it, oldest first */
  replies: NoteReplyDto[]
}

export interface NoteReplyDto {
  id: string
  text: string
  /** who on a phone; null from the tablet or when no one was picked */
  authorId: string | null
  /** tapped or typed on the tablet */
  fromKiosk: boolean
  createdAt: string
}

export interface NoteReplyInput {
  noteId: string
  text: string
  authorId: string | null
}

/** One message in the family conversation (Chat): every message, tablet and phones, in one stream. */
export interface ChatMessageDto {
  id: string
  text: string
  /** who on a phone; null from the tablet or when no one was picked */
  authorId: string | null
  fromKiosk: boolean
  createdAt: string
  /** a phone message the tablet hasn't seen yet (pops up until answered or marked seen) */
  unseen: boolean
  /** makes a sound where it arrives — a phone's 🔔 Ring (Quiet = shows, silently); the tablet's always ring */
  ring: boolean
  /** the sending phone's name, if it has one ("Mom's phone") */
  deviceName: string | null
  /** a picture sent with it (v0.8.248): its name in the tablet's chat photos; the text may then be empty */
  photo: string | null
  /** the picture's width / height */
  photoRatio: number | null
}

export interface NoteInput {
  text: string
  authorId: string | null
  /** gone at the end of today (device zone) instead of waiting for "Done" */
  untilTonight: boolean
}

export interface BackupStatus {
  /** UTC ISO of the last successful backup (local copy) */
  lastAt: string | null
  lastError: string | null
  /** extra folder (USB stick / network share) each backup is also copied to */
  folder: string | null
  folderError: string | null
  /** no successful backup for a few days */
  stale: boolean
  /** local backups, newest first */
  backups: { name: string; takenAt: string; sizeKb: number; beforeRestore: boolean }[]
}

export interface AppSettings {
  /** 0 = Sunday, 1 = Monday */
  weekStartsOn: 0 | 1
  /** Week view: 7 days from the focused date ('rolling'), or the calendar week containing it ('fixed') */
  weekViewStart: 'rolling' | 'fixed'
  defaultView: CalendarViewKind
  timeFormat: '12h' | '24h'
  textSize: TextSizeSettings
  temperatureUnit: 'f' | 'c'
  /** 'auto' = dark from sunset to sunrise (sun times from the weather location) */
  theme: 'light' | 'dark' | 'auto'
  weather: { lat: number; lon: number; label: string } | null
  sleep: { enabled: boolean; start: string; end: string }
  /** AM / PM tabs (v0.8.200): on weekdays the first wake of the morning opens AM, and at pmAt it switches to PM */
  routines: { autoSwitch: boolean; pmAt: string }
  /** bin day (v0.8.204): the waste-collection calendar link (private: names the address), reminder time, coins */
  bins: { url: string | null; remindAt: string; coins: number }
  screensaver: { folder: string | null; idleMinutes: number }
  launchOnStartup: boolean
  homeLayout: HomeTile[]
  /** LAN companion web app (phones editing lists/meals/chores) */
  companion: { enabled: boolean; port: number }
  /** "Leave by" drive times from home (Google Routes API; the key is stored separately, encrypted) */
  travel: { enabled: boolean; homeAddress: string; bufferMinutes: number }
  /** shorts or pants emoji from today's forecast high, on the screensaver and the weather tile */
  clothing: { enabled: boolean; shortsMinC: number }
}

/** When to leave home for an event with a location. */
export interface LeaveTimeDto {
  /** OccurrenceDto.key */
  key: string
  title: string
  location: string
  /** UTC ISO */
  start: string
  /** when to be there, if the calendar has an arrival offset (the leave time counts back from this) */
  arriveBy: string | null
  leaveAt: string
  driveMinutes: number
}

export interface TravelStatus {
  keySet: boolean
  callsToday: number
  callsThisMonth: number
  dailyCap: number
  monthlyCap: number
  lastError: string | null
}

import { DEFAULT_HOME_LAYOUT } from '../home'

export const DEFAULT_SETTINGS: AppSettings = {
  weekStartsOn: 0,
  weekViewStart: 'rolling',
  defaultView: 'home',
  timeFormat: '12h',
  textSize: { global: 100, tabs: {} },
  temperatureUnit: 'f',
  theme: 'auto',
  weather: null,
  sleep: { enabled: false, start: '21:30', end: '06:30' },
  routines: { autoSwitch: true, pmAt: '18:30' },
  bins: { url: null, remindAt: '18:00', coins: 2 },
  screensaver: { folder: null, idleMinutes: 10 },
  launchOnStartup: false,
  homeLayout: DEFAULT_HOME_LAYOUT,
  companion: { enabled: false, port: 8420 },
  travel: { enabled: false, homeAddress: '', bufferMinutes: 5 },
  clothing: { enabled: false, shortsMinC: 20 }
}

/** Touch-friendly person color palette (Skylight-style) */
export const PERSON_COLORS = [
  '#E5484D', // red
  '#F76B15', // orange
  '#FFB224', // amber
  '#46A758', // green
  '#12A594', // teal
  '#0091FF', // blue
  '#6E56CF', // violet
  '#D6409F', // pink
  '#8E4EC6', // purple
  '#00749E' // deep cyan
] as const

export const CALENDAR_COLORS = PERSON_COLORS

/** Phone notifications, for the tablet's Settings */
export interface FcmStatus {
  /** ready = a key that parses (whether Google accepts it shows on the first send / Test) */
  state: 'ready' | 'missing' | 'invalid'
  projectId?: string
  clientEmail?: string
  error?: string
  keyPath: string
}

export interface NotifyPhoneDto {
  id: string
  kind: 'webpush' | 'fcm'
  personId: string | null
  deviceName: string | null
  prefs: Record<'chat' | 'leave' | 'approvals' | 'weather' | 'timers', boolean>
  createdAt: string
}

export interface NotifyStatusDto {
  fcm: FcmStatus
  phones: NotifyPhoneDto[]
}

/** Bin day (v0.8.204): what the tablet knows from the waste-collection calendar. */
export interface BinStatusDto {
  configured: boolean
  remindAt: string
  coins: number
  fetchedAt: string | null
  /** the last fetch failed (the last good pickups are kept) */
  error: string | null
  upcoming: import('../bins').BinPickup[]
  /** the reminder showing now: from the evening before until someone says who took them out */
  reminder: import('../bins').BinPickup | null
}
