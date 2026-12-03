import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTabSwipe } from './lib/useTabSwipe'
import { startBackButton } from './lib/backButton'
import { SettingsIcon, TrashIcon, TabChatIcon, TabListIcon, TabMealIcon, TabPhotoIcon, TabStarIcon, TabTodayIcon } from './components/icons'
import { getPhoneName } from './lib/phoneName'
import { DateTime } from 'luxon'
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'
import { getToken, setUnauthorizedHandler } from './api/client'
import { useLiveUpdates } from './api/live'
import { useChat, usePendingUnlocks, useShopRequests, useToday } from './api/hooks'
import { TodayPage } from './pages/TodayPage'
import { ListsPage } from './pages/ListsPage'
import { MealsPage } from './pages/MealsPage'
import { ChoresPage } from './pages/ChoresPage'
import { TimersStrip } from './pages/TimersCard'
import { PhotosPage } from './pages/PhotosPage'
import { ClearChatSheet, NotesPage } from './pages/NotesPage'
import { PairScreen } from './pages/PairScreen'
import { NotificationsSheet } from './pages/NotificationsSheet'
import { forgetNativePush, startNativePush } from './api/push'
import { startShareReceiver } from './api/share'
import { UpdateBanner } from './components/UpdateBanner'
import { CallScreen, CallTabletButton } from './components/CallScreen'

// Today first (OPE-25, v0.8.195): sign-offs, the next events, dinner and countdowns
type TabId = 'today' | 'lists' | 'meals' | 'chores' | 'photos' | 'notes'

// line icons that fill in on the selected tab (components/icons.tsx)
const TABS: { id: TabId; label: string; icon: (active: boolean) => ReactNode }[] = [
  { id: 'today', label: 'Today', icon: (a) => <TabTodayIcon active={a} /> },
  { id: 'chores', label: 'Chores', icon: (a) => <TabStarIcon active={a} /> },
  { id: 'lists', label: 'Lists', icon: (a) => <TabListIcon active={a} /> },
  { id: 'meals', label: 'Meals', icon: (a) => <TabMealIcon active={a} /> },
  { id: 'photos', label: 'Photos', icon: (a) => <TabPhotoIcon active={a} /> },
  { id: 'notes', label: 'Chat', icon: (a) => <TabChatIcon active={a} /> }
]

/** The header shows the date only on the tabs where the day matters. */
const DATED_TABS: TabId[] = ['today', 'chores', 'meals']

/** A tab named in the address (?tab=notes) — where a tapped notification opens the app. */
function tabFromUrl(): TabId | null {
  const t = new URLSearchParams(window.location.search).get('tab')
  return TABS.some((x) => x.id === t) ? (t as TabId) : null
}

/** The app reopens on the tab it was last on (OPE-25); a notification's tab wins over it. */
const TAB_KEY = 'osl.tab'
function lastTab(): TabId | null {
  try {
    const t = localStorage.getItem(TAB_KEY)
    return TABS.some((x) => x.id === t) ? (t as TabId) : null
  } catch {
    return null
  }
}

export default function App() {
  const [paired, setPaired] = useState(() => getToken() !== null)
  const [tab, setTab] = useState<TabId>(() => tabFromUrl() ?? lastTab() ?? 'today')
  const [notifications, setNotifications] = useState(false)
  const [clearChat, setClearChat] = useState(false)
  // photos shared from the Gallery (Share → Family Skyview), on their way to the Photos tab's upload
  const [shared, setShared] = useState<{ id: number; files: File[] } | null>(null)
  // which way the last change went, so the new tab slides in from that side (taps just rise)
  const [slide, setSlide] = useState<'from-right' | 'from-left' | null>(null)
  const mainRef = useRef<HTMLElement>(null)
  const pick = (id: TabId): void => {
    setSlide(null)
    setTab(id)
  }
  const tabRef = useRef(tab)
  tabRef.current = tab
  const step = useCallback((dir: 1 | -1): void => {
    // no wrap-around: a swipe past the first or last tab does nothing
    const i = TABS.findIndex((t) => t.id === tabRef.current) + dir
    if (i < 0 || i >= TABS.length) return
    setSlide(dir === 1 ? 'from-right' : 'from-left')
    setTab(TABS[i].id)
  }, [])
  // Android back (the app only): open sheets close first (useBackHandler), then back through the
  // tabs visited, then the app steps aside to the background (lib/backButton.ts)
  const visited = useRef<TabId[]>([])
  const shownTab = useRef(tab)
  const goingBack = useRef(false)
  useEffect(() => {
    if (shownTab.current === tab) return
    if (!goingBack.current) visited.current = [...visited.current, shownTab.current].slice(-20)
    goingBack.current = false
    shownTab.current = tab
  }, [tab])
  useEffect(
    () =>
      startBackButton(() => {
        const prev = visited.current.pop()
        if (!prev) return false
        goingBack.current = true
        const from = TABS.findIndex((t) => t.id === tabRef.current)
        setSlide(TABS.findIndex((t) => t.id === prev) < from ? 'from-left' : 'from-right')
        setTab(prev)
        return true
      }),
    []
  )
  useEffect(() => {
    try {
      localStorage.setItem(TAB_KEY, tab)
    } catch {
      /* private mode: opens on Today next time */
    }
  }, [tab])
  const today = useToday()
  // Android app: the status bar's icons follow the phone's light / dark switch while the app is open
  // (at launch Android picks them itself; the app keeps running through a theme change)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => void SystemBars.setStyle({ style: dark.matches ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {})
    dark.addEventListener('change', apply)
    return () => dark.removeEventListener('change', apply)
  }, [])
  // kiosk changes (a new note, a reply, a ticked chore) arrive instantly
  useLiveUpdates(paired)
  // swipe left / right anywhere on the page to change tabs (OPE-18)
  useTabSwipe(mainRef, step, paired)

  useEffect(() => {
    // any 401 (unpaired on the kiosk, evicted storage) drops back to pairing
    setUnauthorizedHandler(() => {
      // the Android app also stops getting the kiosk's notifications
      forgetNativePush()
      setPaired(false)
    })
  }, [])

  // Android app: a tapped notification opens its tab (even when the tap started the app), and a
  // new push token takes over this phone's notification settings on the kiosk
  useEffect(
    () =>
      startNativePush((t) => {
        if (TABS.some((x) => x.id === t)) pick(t as TabId)
      }),
    []
  )

  // Android app: photos shared to it from the Gallery go to the Photos tab, which sends them to the
  // tablet's slideshow. Only once paired (until then they wait on the native side).
  useEffect(() => {
    if (!paired) return
    return startShareReceiver((files) => {
      setShared({ id: Date.now(), files })
      pick('photos')
    })
  }, [paired])

  // a notification tapped while the app is already open: its service worker says which tab
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const onMessage = (e: MessageEvent): void => {
      const t = (e.data as { type?: string; tab?: string } | null)?.tab
      if ((e.data as { type?: string } | null)?.type === 'open-tab' && TABS.some((x) => x.id === t)) pick(t as TabId)
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [])

  if (!paired) return <PairScreen onRetry={() => setPaired(getToken() !== null)} />

  return (
    <div className="flex h-full flex-col">
      {/* one slim row: the tab's name (+ the date on Today, Chores and Meals), update chip, settings */}
      <header
        className="flex items-center gap-2 pr-2 pl-5 pt-2 pb-1"
        style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}
        data-app-header
      >
        <h1 className="font-display text-xl font-semibold">{TABS.find((t) => t.id === tab)?.label}</h1>
        <span className="flex-1 truncate text-sm font-bold text-ink-faint" data-header-date>
          {DATED_TABS.includes(tab) ? DateTime.fromISO(today).toFormat('ccc, LLL d') : ''}
        </span>
        {/* Android app: a newer version is on the tablet (a small chip, not a card) */}
        <UpdateBanner />
        {/* voice call to the tablet (v0.8.214) */}
        <CallTabletButton />
        {tab === 'notes' && (
          // v0.8.234: clear the whole chat (asks first)
          <button
            type="button"
            onClick={() => setClearChat(true)}
            aria-label="Clear chat history"
            className="pressable flex h-11 w-11 items-center justify-center rounded-full text-ink-soft"
            data-clear-chat
          >
            <TrashIcon />
          </button>
        )}
        <button
          type="button"
          onClick={() => setNotifications(true)}
          aria-label="This phone: name and notifications"
          className="pressable flex h-11 w-11 items-center justify-center rounded-full text-ink-soft"
        >
          <SettingsIcon />
        </button>
      </header>
      {notifications && <NotificationsSheet onClose={() => setNotifications(false)} />}
      {clearChat && <ClearChatSheet onClose={() => setClearChat(false)} />}
      <CallScreen />
      {/* the kids' running timers, one slim line each on every tab; tap one to change it */}
      <TimersStrip />

      {/* Chat manages its own scrolling (messages scroll, the message box stays put); other tabs scroll here */}
      <main
        ref={mainRef}
        className={`min-h-0 flex-1 overflow-x-hidden px-4 ${tab === 'notes' ? 'flex flex-col overflow-y-hidden pb-2' : 'overflow-y-auto pb-4'}`}
        data-tab-main
      >
        <div
          key={tab}
          className={`${slide === 'from-right' ? 'animate-slide-from-right' : slide === 'from-left' ? 'animate-slide-from-left' : 'animate-rise'} ${
            tab === 'notes' ? 'flex min-h-0 flex-1 flex-col' : ''
          }`}
        >
          {tab === 'today' && <TodayPage onOpenMeals={() => pick('meals')} />}
          {tab === 'lists' && <ListsPage />}
          {tab === 'meals' && <MealsPage />}
          {tab === 'chores' && <ChoresPage />}
          {tab === 'photos' && <PhotosPage incoming={shared} onIncomingTaken={() => setShared(null)} />}
          {tab === 'notes' && <NotesPage />}
        </div>
      </main>

      <nav className="flex border-t border-line bg-card" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => pick(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`pressable flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-extrabold ${
              tab === t.id ? 'text-ember' : 'text-ink-soft'
            }`}
            data-tab={t.id}
          >
            <span className="relative leading-none">
              {t.icon(tab === t.id)}
              {/* sign-offs and Shop requests wait on the Today tab; the count shows from every tab */}
              {t.id === 'today' && <WaitingBadge today={today} />}
              {/* chat messages from the tablet and other phones since this phone last looked */}
              {t.id === 'notes' && <UnreadBadge open={tab === 'notes'} />}
            </span>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}

/** How many sign-offs and Shop requests wait for a parent (their card is on Today). Paired only. */
function WaitingBadge({ today }: { today: string }) {
  const { data: pending = [] } = usePendingUnlocks(today)
  const { data: requests = [] } = useShopRequests()
  const waiting = pending.length + requests.length
  if (waiting === 0) return null
  return <CountBadge n={waiting} label={`${waiting} waiting for a parent`} data="waiting" />
}

const SEEN_KEY = 'osl.chatSeenAt'
const readSeen = (): string | null => {
  try {
    return localStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}
const writeSeen = (iso: string): void => {
  try {
    localStorage.setItem(SEEN_KEY, iso)
  } catch {
    /* private mode: the badge just won't remember */
  }
}

/**
 * Chat messages from the tablet and the other phones that arrived since this phone last had the
 * Chat tab open. The first time (nothing remembered yet) everything already there counts as read.
 */
function UnreadBadge({ open }: { open: boolean }) {
  const { data: messages } = useChat()
  const [seen, setSeen] = useState<string | null>(readSeen)
  const newest = messages?.length ? messages[messages.length - 1].createdAt : null
  useEffect(() => {
    if (!newest) return
    // looking at Chat now, or first run: up to the newest message is read
    if (open || seen === null) {
      if (seen === null || newest > seen) {
        writeSeen(newest)
        setSeen(newest)
      }
    }
  }, [open, newest, seen])
  if (open || !messages || seen === null) return null
  const me = getPhoneName()
  const unread = messages.filter((m) => m.createdAt > seen && (m.fromKiosk || !me || m.deviceName !== me)).length
  if (unread === 0) return null
  return <CountBadge n={unread} label={`${unread} new in Chat`} data="unread" />
}

/** The small ember count on a tab icon (9+ past nine). */
function CountBadge({ n, label, data }: { n: number; label: string; data: 'waiting' | 'unread' }) {
  return (
    <span
      className="absolute -top-1.5 -right-3 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-ember px-1 text-[11px] leading-none font-extrabold text-white"
      aria-label={label}
      data-waiting-badge={data === 'waiting' ? '' : undefined}
      data-unread-badge={data === 'unread' ? '' : undefined}
    >
      {n > 9 ? '9+' : n}
    </span>
  )
}
