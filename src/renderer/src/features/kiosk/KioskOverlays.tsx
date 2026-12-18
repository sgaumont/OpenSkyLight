import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DateTime } from 'luxon'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ipcInvoke } from '../../api/client'
import { useChecklistsDay, useCountdowns, useGameTimers, useLeaveTimes, useMeals, useNowPlaying, useOilersToday, useSettings, useWeather } from '../../api/hooks'
import {
  formatTrackTime,
  progressNow,
  type NowPlayingDto,
  type SpeakerKind,
  type SpotifyControl,
  type SpotifyDeviceDto
} from '@shared/spotify'
import { cardLines, screenLines } from '@shared/lyrics'
import { resultLabel, type OilersGameDto, type OilersTeamLine } from '@shared/oilers'
import { SLOT_META } from '../meals/Meals'
import { mealsAhead } from '@shared/mealsAhead'
import { ClothingEmoji } from '../weather/Clothing'
import { countdownLabel } from '@shared/countdown'
import { useCalendarData } from '../calendar/useCalendarData'
import { agendaRange } from '@shared/dates'
import { withoutEnded } from '@shared/occurrences'
import { weatherIcon } from '../weather/WeatherHeader'
import { alertColours, alertSummary } from '../weather/WeatherAlerts'
import { AlertIcon } from '../../components/icons'
import { useUi, ZONE } from '../../stores/uiStore'
import { useKioskState } from '../../stores/kioskStore'
import { guardInput } from '@shared/inputGuard'
import { ShuffleDeck } from '@shared/shuffleDeck'
import { showEveningSummary, showMorningSummary } from '@shared/morningSummary'
import { EveningSummary, MorningSummary } from './MorningSummary'
import { ScreensaverBins } from '../bins/Bins'
import { keepTabOnWake, landingTab, switchNow, type RoutineSwitchInput } from '@shared/routineSwitch'
import type { AppSettings } from '@shared/types'

const SLIDE_MS = 10_000

/**
 * Shuffled slideshow order, kept for the life of the app so each screensaver
 * session picks up where the last left off: every photo shows once per pass.
 */
const slideDeck = new ShuffleDeck<string>()

/** The day each summary was tapped away: it stays away for the rest of that morning / evening. */
let morningDismissedOn: string | null = null
let eveningDismissedOn: string | null = null
/** The days the tablet put itself on AM / PM (v0.8.200), so each happens once. */
let amShownOn: string | null = null
let pmShownOn: string | null = null

function routineInput(settings: AppSettings): RoutineSwitchInput {
  const now = DateTime.now().setZone(ZONE)
  return {
    nowMinutes: now.hour * 60 + now.minute,
    weekday: now.weekday,
    today: now.toISODate()!,
    routines: settings.routines,
    sleep: settings.sleep,
    amShownOn
  }
}

/**
 * v0.8.222: the morning / evening summaries on the screensaver are switched OFF (the user didn't
 * like them): the screensaver keeps its usual cards, and the corner ☀️ / 🌙 button and the Settings
 * "Show … summary" rows are hidden. The code stays; set this to true to bring them all back.
 */
export const SUMMARIES_ON = false

/** A summary asked for (Settings, or the corner ☀️ / 🌙 button): shown now, whatever the time, until the next tap. */
let summaryForced: 'am' | 'pm' | null = null

/** Opens the screensaver with the morning or evening summary on it, at any time of day. */
export function showSummaryNow(kind: 'am' | 'pm'): void {
  summaryForced = kind
  void ipcInvoke('kiosk:previewScreensaver', undefined)
}

/** Settings → "Show morning summary". */
export function showMorningSummaryNow(): void {
  showSummaryNow('am')
}

/** Handler for the tap that dismisses an overlay: it wakes the screen and nothing else. */
function consumeWakeTap(action: () => void) {
  return (e: React.PointerEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    guardInput(window)
    action()
  }
}

function useClock(): DateTime {
  const [now, setNow] = useState(() => DateTime.now().setZone(ZONE))
  useEffect(() => {
    const t = setInterval(() => setNow(DateTime.now().setZone(ZONE)), 10_000)
    return () => clearInterval(t)
  }, [])
  return now
}

function ScreensaverOverlay({ onDismiss }: { onDismiss: () => void }) {
  const { data: photos = [] } = useQuery({
    queryKey: ['screensaverPhotos'],
    queryFn: () => ipcInvoke('screensaver:listPhotos', undefined),
    staleTime: 60_000
  })
  const { data: settings } = useSettings()
  const [current, setCurrent] = useState<string | null>(null)
  const now = useClock()
  const timeFormat = settings?.timeFormat ?? '12h'
  // the list is re-fetched; only a real change of photos should reshuffle
  const photosKey = photos.join('\n')

  // photosKey stands in for photos as the dependency
  useEffect(() => {
    // an empty list (still loading) must not discard the pass in progress
    if (photos.length === 0) {
      setCurrent(null)
      return
    }
    slideDeck.setItems(photos)
    setCurrent(slideDeck.next() ?? null)
    if (photos.length < 2) return
    const t = setInterval(() => setCurrent(slideDeck.next() ?? null), SLIDE_MS)
    return () => clearInterval(t)
  }, [photosKey])

  const next = photos.length > 1 ? (slideDeck.peek() ?? null) : null
  const today = now.toISODate()!
  // wake-up time until 9:00 (v0.8.197): the morning summary instead of the corner cards; the 2 hours
  // before the sleep screen (v0.8.213): the evening one
  const minutes = now.hour * 60 + now.minute
  const summary: 'am' | 'pm' | null = !SUMMARIES_ON
    ? null
    : (summaryForced ??
      (settings && showMorningSummary(minutes, settings.sleep, morningDismissedOn, today)
        ? 'am'
        : settings && showEveningSummary(minutes, settings.sleep, eveningDismissedOn, today)
          ? 'pm'
          : null))
  const dismiss = (): void => {
    // one asked for doesn't count as tapping the real one away
    if (summaryForced) summaryForced = null
    else if (summary === 'am') morningDismissedOn = today
    else if (summary === 'pm') eveningDismissedOn = today
    onDismiss()
  }

  return (
    <div className="fixed inset-0 z-[80] cursor-none bg-black" onPointerDown={consumeWakeTap(dismiss)}>
      {current && (
        <img
          key={current}
          src={current}
          alt=""
          className="absolute inset-0 h-full w-full object-contain"
          style={{ animation: 'fade-in 1.2s ease both' }}
        />
      )}
      {/* preload the next slide so the crossfade never flashes */}
      {next && <img src={next} alt="" className="hidden" />}
      {/* top-left: the clock with the weather just right of it, the date underneath
          (all 1.5× v0.8.115's sizes: time 108px, date 36px, temperature 54px) */}
      <div className="absolute top-2.5 left-6 select-none" data-screensaver-clock>
        <div className="flex items-center gap-9">
          <div className="font-display text-[108px] leading-none font-semibold text-white/90 drop-shadow-lg">
            {timeFormat === '24h' ? now.toFormat('HH:mm') : now.toFormat('h:mm')}
          </div>
          <ScreensaverWeather />
          {/* a light disc, so the emoji stays visible on a dark photo */}
          <ClothingEmoji className="flex h-[78px] w-[78px] items-center justify-center rounded-full bg-white/85 text-[48px] leading-none shadow-lg" />
        </div>
        <div className="mt-1.5 text-4xl font-bold text-white/70 drop-shadow-lg">{now.toFormat('cccc, LLLL d')}</div>
        <ScreensaverAlert />
        <ScreensaverBins />
      </div>
      {summary === 'am' ? (
        <MorningSummary now={now} />
      ) : summary === 'pm' ? (
        <EveningSummary now={now} />
      ) : (
        <>
          <ScreensaverBottomCards now={now} />
          {/* top-right: Countdowns, with the Oilers' game under it on game days (v0.8.249) */}
          <div className="absolute top-2.5 right-6 flex flex-col items-end gap-2.5">
            <ScreensaverCountdowns today={today} />
            <ScreensaverOilers />
          </div>
        </>
      )}
    </div>
  )
}

/**
 * The header's weather — icon, current temperature, today's high over low — small, in the
 * screensaver's white-on-photo style, just right of the clock (the date runs underneath both).
 */
function ScreensaverWeather() {
  const { data: weather } = useWeather()
  if (!weather) return null
  const Icon = weatherIcon(weather.code, weather.isDay)
  const today = weather.daily[0]
  return (
    <div className="flex items-center gap-[15px] text-white/90 drop-shadow-lg" data-screensaver-weather>
      <Icon className="h-[66px] w-[66px]" />
      <span className="font-display text-[54px] leading-none font-semibold">{weather.temperature}°</span>
      {today && (
        <span
          className="flex flex-col items-end gap-[3px] text-[27px] leading-none font-bold tabular-nums"
          aria-label={`Today: high ${today.high}°, low ${today.low}°`}
        >
          <span>{today.high}°</span>
          <span className="text-white/60">{today.low}°</span>
        </span>
      )}
    </div>
  )
}

/**
 * A weather warning under the date, in its Environment Canada colour but see-through (the photo
 * shows through it); "+N" for any others. Nothing when there's no alert.
 */
function ScreensaverAlert() {
  const { data: weather } = useWeather()
  const alerts = weather?.alerts ?? []
  if (alerts.length === 0) return null
  const { bg } = alertColours(alerts[0].colour)
  return (
    <div
      className="mt-3 inline-flex max-w-[44rem] items-center gap-2.5 rounded-full px-5 py-2 text-2xl font-bold text-white/90 drop-shadow-lg"
      // the alert colour at 35%: plainly a warning, but light enough not to cover the photo
      style={{ backgroundColor: `${bg}59` }}
      data-screensaver-alert
    >
      <AlertIcon size={26} className="shrink-0" />
      <span className="truncate">{alertSummary(alerts)}</span>
    </div>
  )
}

/** The small uppercase label over a screensaver card's lines ("Next up", "Tomorrow", "Countdowns"). */
const SMALL_HEADER = 'text-sm font-extrabold tracking-wider text-white/60 uppercase'

/** How big the screensaver cards are drawn (v0.8.162: 75% × 1.25). Zoom, so they lay out at that size. */
const CARD_ZOOM = 0.9375

/**
 * The frosted card the screensaver's Next up, Meals and Countdowns sit on. (Position is per card, on
 * a wrapper outside the zoom: Countdowns top-right, Meals bottom-left, Next up bottom-right.) Padding
 * and corners are divided by the zoom so they stay 12px / 9px / 12px on screen whatever the card size.
 */
const GLANCE_CARD = 'max-w-[40rem] bg-black/20 text-white drop-shadow-lg backdrop-blur-sm select-none'
const STACK_CARD: React.CSSProperties = {
  zoom: CARD_ZOOM,
  padding: `${9 / CARD_ZOOM}px ${12 / CARD_ZOOM}px`,
  borderRadius: 12 / CARD_ZOOM,
  animation: 'fade-in 1.2s ease both'
}

/**
 * The bottom corners, 10px / 24px from the edges: today's meals still to come bottom-left (with the
 * Spotify song playing, if any, just below them — v0.8.231; above them before), Next up bottom-right. Both corners lift
 * clear while a game timer pill sits at the bottom of the screen.
 */
function ScreensaverBottomCards({ now }: { now: DateTime }) {
  const { data: timers = [] } = useGameTimers()
  const bottom = timers.length > 0 ? 'bottom-28' : 'bottom-2.5'
  return (
    <>
      <div className={`absolute left-6 ${bottom} flex flex-col items-start gap-2.5`}>
        {/* v0.8.231: Meals on top, the Spotify card under it (was above, v0.8.226) */}
        <ScreensaverMeals now={now} />
        <ScreensaverNowPlaying />
      </div>
      <div className={`absolute right-6 ${bottom}`}>
        <ScreensaverGlance now={now} />
      </div>
    </>
  )
}

/**
 * Spotify "Now playing" (v0.8.226), above Meals today: album picture, song, artist and a thin progress
 * bar that moves on between the 5-second checks. Music only, and only while it plays — a podcast or
 * nothing at all hides the card (main answers null), and so does a pause made elsewhere. Mounted only
 * while the screensaver is up, so Spotify is never asked otherwise.
 * v0.8.227: Pause / Play and Next buttons (when the sign-in allows them). Paused from here, the card stays
 * up with Play for PAUSED_HOLD_MS (main decides). Their taps don't close the screensaver: pointerdown
 * stops before the overlay's wake handler, and main's idle check ignores a card tap (kiosk.controlTap).
 */
function ScreensaverNowPlaying() {
  const { data } = useNowPlaying(true)
  // v0.8.228: the "Play on" list lives out here, so a new song (a new card) doesn't close it
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!error) return
    const id = setTimeout(() => setError(null), 5000)
    return () => clearTimeout(id)
  }, [error])
  const close = useCallback((): void => {
    setPicking(false)
    void ipcInvoke('kiosk:controlTap', undefined)
  }, [])
  // v0.8.230: full-screen lyrics, from the Lyrics button on the card
  const [lyricsOpen, setLyricsOpen] = useState(false)
  const closeLyrics = useCallback((): void => {
    setLyricsOpen(false)
    void ipcInvoke('kiosk:controlTap', undefined)
  }, [])
  const open = picking && !!data?.controls
  if (!data) return null
  const showLyrics = lyricsOpen && !!data.lyrics?.length
  return (
    <>
      {showLyrics && <LyricsScreen np={data} onClose={closeLyrics} />}
      {open && (
        // anywhere else on the screensaver: closes the list, doesn't close the screensaver
        <button
          type="button"
          aria-label="Close the speaker list"
          className="fixed inset-0 z-[1] cursor-auto"
          data-speaker-backdrop
          onPointerDown={(e) => e.stopPropagation()}
          onClick={close}
        />
      )}
      <div
        className="relative z-[2]"
        // while the list is open, a tap on the card itself just closes the list
        onPointerDown={open ? (e) => e.stopPropagation() : undefined}
        onClick={open ? close : undefined}
      >
        {open && <SpeakerPicker onClose={close} onError={setError} />}
        {/* keyed by song, so a new song fades in like the other cards */}
        <NowPlayingCard
          key={`${data.title} — ${data.artist}`}
          np={data}
          error={error}
          setError={setError}
          picking={open}
          onChip={() => {
            void ipcInvoke('kiosk:controlTap', undefined)
            setError(null)
            setPicking((v) => !v)
          }}
          onLyrics={() => {
            void ipcInvoke('kiosk:controlTap', undefined)
            setPicking(false)
            setLyricsOpen(true)
          }}
        />
      </div>
    </>
  )
}

function NowPlayingCard({
  np,
  error,
  setError,
  picking,
  onChip,
  onLyrics
}: {
  np: NowPlayingDto
  error: string | null
  setError: (e: string | null) => void
  picking: boolean
  onChip: () => void
  onLyrics: () => void
}) {
  const queryClient = useQueryClient()
  const [t, setT] = useState(() => Date.now())
  // v0.8.229: lyrics change line on time, so tick faster while there are some
  const hasLyrics = !!np.lyrics?.length
  useEffect(() => {
    const id = setInterval(() => setT(Date.now()), hasLyrics ? 250 : 1000)
    return () => clearInterval(id)
  }, [hasLyrics])
  const control = useMutation({
    mutationFn: (action: SpotifyControl) => ipcInvoke('spotify:control', { action }),
    onMutate: (action) => {
      setError(null)
      // flip the button straight away; the real state follows
      if (action !== 'next')
        queryClient.setQueryData<NowPlayingDto | null>(['spotify', 'nowPlaying'], (old) =>
          old ? { ...old, playing: action === 'play', progressMs: progressNow(old, Date.now()), fetchedAt: Date.now() } : old
        )
    },
    onSuccess: (fresh) => queryClient.setQueryData(['spotify', 'nowPlaying'], fresh),
    onError: (e) => {
      setError(e instanceof Error ? e.message : 'That did not work')
      void queryClient.invalidateQueries({ queryKey: ['spotify', 'nowPlaying'] })
    }
  })
  const at = progressNow(np, t)
  const pct = np.durationMs > 0 ? (at / np.durationMs) * 100 : 0
  const sung = hasLyrics ? cardLines(np.lyrics!, at) : null
  return (
    <div className={`${GLANCE_CARD} w-[37.5rem]`} style={STACK_CARD} data-now-playing-card data-playing={np.playing}>
      <div className={SMALL_HEADER}>{np.playing === false ? 'Now playing · Paused' : 'Now playing'}</div>
      <div className="mt-1.5 flex items-center gap-4">
        {np.art ? (
          <img src={np.art} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover shadow-lg" data-now-playing-art />
        ) : (
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-white/15 text-3xl" aria-hidden>
            ♪
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-2xl font-bold" data-now-playing-title>
            {np.title}
          </div>
          {np.artist && (
            <div className="truncate text-xl font-bold text-white/70" data-now-playing-artist>
              {np.artist}
            </div>
          )}
        </div>
        {np.controls && (
          <div className="flex shrink-0 items-center gap-2">
            <CardButton
              label={np.playing ? 'Pause' : 'Play'}
              disabled={control.isPending}
              onTap={() => control.mutate(np.playing ? 'pause' : 'play')}
              data-now-playing-toggle
            >
              {np.playing ? <PauseGlyph /> : <PlayGlyph />}
            </CardButton>
            <CardButton label="Next song" disabled={control.isPending} onTap={() => control.mutate('next')} data-now-playing-next>
              <NextGlyph />
            </CardButton>
          </div>
        )}
      </div>
      {sung && (
        // v0.8.229: the line being sung (up to two lines) and the next one dimmed; fixed height so the card
        // doesn't jump as lines get longer or shorter
        <div className="mt-2.5 flex h-[5.75rem] flex-col justify-start overflow-hidden" data-now-playing-lyrics>
          <div className="line-clamp-2 text-[26px] leading-[1.2] font-extrabold" data-lyrics-now>
            {sung.now}
          </div>
          {sung.next && (
            <div className="mt-0.5 truncate text-xl leading-[1.25] font-bold text-white/55" data-lyrics-next>
              {sung.next}
            </div>
          )}
        </div>
      )}
      <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/25" aria-hidden>
        <div className="h-full rounded-full bg-white/85" style={{ width: `${pct}%` }} data-now-playing-progress />
      </div>
      {(np.controls || np.durationMs > 0 || hasLyrics) && (
        <div className="mt-2.5 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
          {np.controls && (
            // v0.8.228: where it's playing; tap = the "Play on" list above the card
            <button
              type="button"
              aria-expanded={picking}
              aria-label={np.device ? `Playing on ${np.device.name}. Choose a speaker` : 'Choose a speaker'}
              data-speaker-chip
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                onChip()
              }}
              className="flex h-11 max-w-[19rem] min-w-0 cursor-auto items-center gap-2.5 rounded-full bg-white/14 pr-4 pl-3.5 text-lg font-bold text-white active:bg-white/30"
            >
              <SpeakerIcon kind={np.device?.kind ?? 'speaker'} className="h-6 w-6 shrink-0" />
              <span className="truncate" data-speaker-chip-name>
                {np.device?.name ?? 'Choose speaker'}
              </span>
              <svg
                viewBox="0 0 24 24"
                className={`h-5 w-5 shrink-0 transition-transform ${picking ? '' : 'rotate-180'}`}
                fill="none"
                stroke="currentColor"
                strokeWidth={2.6}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M6 15l6-6 6 6" />
              </svg>
            </button>
          )}
          {hasLyrics && (
            // v0.8.230: big lyrics over the whole screensaver
            <button
              type="button"
              data-lyrics-button
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                onLyrics()
              }}
              className="flex h-11 shrink-0 cursor-auto items-center gap-2 rounded-full bg-white/14 pr-4 pl-3.5 text-lg font-bold text-white active:bg-white/30"
            >
              <LyricsIcon className="h-5 w-5" />
              Lyrics
            </button>
          )}
          </div>
          {np.durationMs > 0 && (
            <span className="shrink-0 text-lg font-bold text-white/70 tabular-nums" data-now-playing-time>
              {formatTrackTime(at)} / {formatTrackTime(np.durationMs)}
            </span>
          )}
        </div>
      )}
      {error && (
        <div className="mt-2 text-base font-bold text-amber-200" data-now-playing-error>
          {error}
        </div>
      )}
    </div>
  )
}

/** A round button on the screensaver card whose tap never reaches the overlay's wake handler. */
function CardButton({
  label,
  disabled,
  onTap,
  children,
  ...data
}: {
  label: string
  disabled?: boolean
  onTap: () => void
  children: React.ReactNode
  [k: `data-${string}`]: unknown
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      {...data}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        onTap()
      }}
      className="flex h-14 w-14 cursor-auto items-center justify-center rounded-full bg-white/20 text-white active:bg-white/40 disabled:opacity-50"
    >
      {children}
    </button>
  )
}

const PauseGlyph = () => (
  <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
    <rect x="6" y="5" width="4" height="14" rx="1" />
    <rect x="14" y="5" width="4" height="14" rx="1" />
  </svg>
)
const PlayGlyph = () => (
  <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
    <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" />
  </svg>
)
const NextGlyph = () => (
  <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
    <path d="M5 6.2v11.6a1 1 0 0 0 1.53.85L15 13.3V17a1 1 0 0 0 2 0V7a1 1 0 0 0-2 0v3.7L6.53 5.35A1 1 0 0 0 5 6.2z" />
  </svg>
)

/** The list closes by itself when nobody touches it for this long. */
const PICKER_IDLE_MS = 15_000

/**
 * v0.8.228: "Play on" — Spotify Connect devices (on and signed in right now), above the Now playing card at
 * its width. Tap one = the music moves there and keeps playing. Asked again every 5 s while open; closes by
 * itself after 15 s untouched, or with a tap anywhere else.
 */
function SpeakerPicker({ onClose, onError }: { onClose: () => void; onError: (e: string | null) => void }) {
  const queryClient = useQueryClient()
  const [touchedAt, setTouchedAt] = useState(() => Date.now())
  const [t, setT] = useState(() => Date.now())
  const { data: list, isLoading, error } = useQuery({
    queryKey: ['spotify', 'devices'],
    queryFn: () => ipcInvoke('spotify:devices', undefined),
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
    staleTime: 0,
    gcTime: 0,
    retry: false
  })
  const [switching, setSwitching] = useState<string | null>(null)
  const transfer = useMutation({
    mutationFn: (d: SpotifyDeviceDto) => ipcInvoke('spotify:transfer', { deviceId: d.id! }),
    onMutate: (d) => {
      setSwitching(d.id)
      onError(null)
    },
    onSuccess: (fresh, d) => {
      // Spotify can take a moment to report the new speaker: show the one picked meanwhile
      queryClient.setQueryData<NowPlayingDto | null>(['spotify', 'nowPlaying'], (old) => {
        const base = fresh ?? old
        return base ? { ...base, device: { name: d.name, kind: d.kind } } : base
      })
      onClose()
    },
    onError: (e) => {
      onError(e instanceof Error ? e.message : 'That did not work')
      void queryClient.invalidateQueries({ queryKey: ['spotify', 'devices'] })
    },
    onSettled: () => setSwitching(null)
  })
  useEffect(() => {
    const id = setInterval(() => setT(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const left = Math.max(0, Math.ceil((touchedAt + PICKER_IDLE_MS - t) / 1000))
  useEffect(() => {
    if (left === 0 && !switching) onClose()
  }, [left, switching, onClose])
  const touch = (e: React.PointerEvent): void => {
    e.stopPropagation()
    setTouchedAt(Date.now())
    setT(Date.now())
    void ipcInvoke('kiosk:controlTap', undefined)
  }
  return (
    <div
      className={`${GLANCE_CARD} absolute bottom-full left-0 mb-2.5 w-[37.5rem] !bg-[rgba(22,26,32,0.86)]`}
      style={{ ...STACK_CARD, animation: 'fade-in 0.25s ease both' }}
      data-speaker-picker
      role="dialog"
      aria-label="Play on"
      onPointerDown={touch}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-baseline justify-between gap-3">
        <div className={SMALL_HEADER}>Play on</div>
        <div className="text-sm font-bold text-white/50" data-speaker-countdown>
          Closes by itself in {left} s
        </div>
      </div>
      <div className="mt-1.5 max-h-[22.5rem] overflow-y-auto" data-speaker-list>
        {isLoading ? (
          <div className="py-3 text-lg font-bold text-white/70">Looking for speakers…</div>
        ) : error ? (
          <div className="py-3 text-lg font-bold text-amber-200" data-speaker-list-error>
            {error instanceof Error ? error.message : "Couldn't get the speakers"}
          </div>
        ) : !list || list.length === 0 ? (
          <div className="py-3 text-lg font-bold text-white/70" data-speaker-empty>
            No speakers found. Open Spotify on a speaker, TV or phone and it shows up here.
          </div>
        ) : (
          list.map((d) => {
            const busy = switching !== null && switching === d.id
            const off = d.restricted
            return (
              <button
                key={d.id ?? d.name}
                type="button"
                disabled={off || d.active || switching !== null}
                data-speaker-row={d.id ?? ''}
                data-speaker-active={d.active || undefined}
                data-speaker-restricted={off || undefined}
                onClick={(e) => {
                  e.stopPropagation()
                  if (!off && !d.active && d.id) transfer.mutate(d)
                }}
                className={`flex h-16 w-full cursor-auto items-center gap-3.5 rounded-xl px-2 text-left active:bg-white/10 ${off ? 'opacity-45' : ''} ${d.active ? 'bg-white/8' : ''}`}
              >
                <span
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${d.active ? 'bg-[#1ed760] text-black' : 'bg-white/14 text-white'}`}
                >
                  <SpeakerIcon kind={d.kind} className="h-6 w-6" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[19px] font-bold text-white">{d.name}</span>
                  <span className={`flex items-center gap-2 text-[15px] font-bold ${d.active ? 'text-[#1ed760]' : 'text-white/60'}`}>
                    {busy ? (
                      <>
                        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden />
                        Switching…
                      </>
                    ) : d.active ? (
                      <>
                        <PlayingBars />
                        Playing here
                      </>
                    ) : off ? (
                      "Can't switch from here"
                    ) : (
                      d.typeLabel
                    )}
                  </span>
                </span>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}

/** Three little bars that bounce, beside "Playing here". */
const PlayingBars = () => (
  <span className="flex h-3.5 items-end gap-[2px]" aria-hidden>
    {[0, 0.2, 0.4].map((delay) => (
      <span
        key={delay}
        className="w-[3px] origin-bottom rounded-sm bg-current"
        style={{ height: '100%', animation: `np-bar 0.9s ease-in-out ${delay}s infinite` }}
      />
    ))}
  </span>
)

const LyricsIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M4 6h16" />
    <path d="M4 11h12" />
    <path d="M4 16h9" />
    <circle cx="18" cy="17" r="2.5" />
    <path d="M20.5 17V9.5" />
  </svg>
)

/**
 * v0.8.230: full-screen lyrics over the screensaver (mockup option 2): two sung lines faint, the line being sung big,
 * three to come. Tap anywhere (or ✕) to go back to the photos; that tap doesn't close the screensaver. It follows the
 * next song if that one has lyrics too, and goes away when there are none.
 */
function LyricsScreen({ np, onClose }: { np: NowPlayingDto; onClose: () => void }) {
  const [t, setT] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setT(Date.now()), 250)
    return () => clearInterval(id)
  }, [])
  const at = progressNow(np, t)
  const rows = screenLines(np.lyrics ?? [], at)
  const pct = np.durationMs > 0 ? (at / np.durationMs) * 100 : 0
  return (
    <div
      role="dialog"
      aria-label={`Lyrics: ${np.title}`}
      className="fixed inset-0 z-[3] cursor-auto bg-[rgba(10,12,16,0.78)] text-white backdrop-blur-xl select-none"
      style={{ animation: 'fade-in 0.3s ease both' }}
      data-lyrics-screen
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="absolute top-7 left-9 flex items-center gap-4">
        {np.art ? (
          <img src={np.art} alt="" className="h-[72px] w-[72px] rounded-xl object-cover shadow-lg" />
        ) : (
          <div className="flex h-[72px] w-[72px] items-center justify-center rounded-xl bg-white/15 text-4xl" aria-hidden>
            ♪
          </div>
        )}
        <div className="min-w-0">
          <div className="truncate text-[28px] font-extrabold" data-lyrics-screen-title>
            {np.title}
          </div>
          <div className="truncate text-[22px] font-bold text-white/70">
            {[np.artist, np.device?.name].filter(Boolean).join(' · ')}
          </div>
        </div>
      </div>
      <button
        type="button"
        aria-label="Close the lyrics"
        className="absolute top-7 right-9 flex h-16 w-16 cursor-auto items-center justify-center rounded-full bg-white/16 active:bg-white/30"
        data-lyrics-close
      >
        <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12" />
          <path d="M18 6 6 18" />
        </svg>
      </button>
      <div className="absolute top-[170px] right-[120px] bottom-[120px] left-[120px] flex flex-col justify-center gap-[22px]" aria-live="polite">
        {rows.map((r) => (
          <div
            key={r.key}
            data-lyrics-row={r.role}
            className={`line-clamp-2 leading-[1.15] font-extrabold transition-all duration-300 ${
              r.role === 'now' ? 'text-[64px] text-white' : r.role === 'past' ? 'text-[44px] text-white/30' : 'text-[44px] text-white/50'
            }`}
          >
            {r.text}
          </div>
        ))}
      </div>
      <div className="absolute right-[120px] bottom-12 left-[120px] flex items-center gap-[18px]">
        <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-white/22">
          <div className="h-full bg-white/85" style={{ width: `${pct}%` }} />
        </div>
        <span className="text-xl font-bold text-white/70 tabular-nums">
          {formatTrackTime(at)} / {formatTrackTime(np.durationMs)}
        </span>
      </div>
    </div>
  )
}

/** Line icons for the speaker chip and the list. */
function SpeakerIcon({ kind, className }: { kind: SpeakerKind; className?: string }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className,
    'aria-hidden': true
  }
  switch (kind) {
    case 'tv':
      return (
        <svg {...common}>
          <rect x="2.5" y="4.5" width="19" height="12.5" rx="2" />
          <path d="M8 20.5h8" />
        </svg>
      )
    case 'tablet':
      return (
        <svg {...common}>
          <rect x="4.5" y="2.5" width="15" height="19" rx="2" />
          <path d="M11 18h2" />
        </svg>
      )
    case 'phone':
      return (
        <svg {...common}>
          <rect x="7" y="2.5" width="10" height="19" rx="2" />
          <path d="M11 18h2" />
        </svg>
      )
    case 'computer':
      return (
        <svg {...common}>
          <rect x="3.5" y="4.5" width="17" height="11" rx="1.5" />
          <path d="M2 19.5h20" />
        </svg>
      )
    default:
      return (
        <svg {...common}>
          <rect x="5.5" y="2.5" width="13" height="19" rx="2.5" />
          <circle cx="12" cy="14.5" r="3.5" />
          <circle cx="12" cy="7" r="1" fill="currentColor" />
        </svg>
      )
  }
}

/** Today's meals, Next up's twin: breakfast goes at 9 am, lunch at 1 pm, dinner at 6 pm; the snack stays, last. */
function ScreensaverMeals({ now }: { now: DateTime }) {
  const todayKey = now.toISODate()!
  const { data: meals = [] } = useMeals(todayKey, todayKey)
  const shown = mealsAhead(meals, now.hour)
  if (shown.length === 0) return null
  return (
    <div className={GLANCE_CARD} style={STACK_CARD} data-meals-card>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4">
        <div className={`col-span-2 ${SMALL_HEADER}`}>Meals today</div>
        {shown.map((m) => (
          <Fragment key={m.slot}>
            {/* the meal's colour as a dot (the purple snack is too dark for text on the frosted card) */}
            <span className="mt-1 flex items-center gap-2.5 text-2xl font-bold text-white/70" data-meal-line={m.slot}>
              <span className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: SLOT_META[m.slot].color }} />
              {SLOT_META[m.slot].label}
            </span>
            <span className="mt-1 truncate text-2xl font-bold">{m.text}</span>
          </Fragment>
        ))}
      </div>
    </div>
  )
}

/**
 * What's next (five timed events, all one size), bottom-right over the photos: the rest of today, running into
 * tomorrow — under a small "Tomorrow" header — once today's are done.
 */
function ScreensaverGlance({ now }: { now: DateTime }) {
  const { data: leaveTimes = [] } = useLeaveTimes()
  const todayKey = now.toISODate()!
  const tomorrowKey = now.plus({ days: 1 }).toISODate()!
  const range = useMemo(() => agendaRange(todayKey, ZONE, 2), [todayKey])
  const { byDay } = useCalendarData(range)
  const timed = (key: string) => (byDay.get(key) ?? []).filter((o) => !o.allDay)
  const today = withoutEnded(timed(todayKey), now.toMillis())
  const todayKeys = new Set(today.map((o) => o.key))
  const upcoming = [
    ...today.map((o) => ({ o, tomorrow: false })),
    // an event running past midnight is listed on both days: keep it under today
    ...timed(tomorrowKey)
      .filter((o) => !todayKeys.has(o.key))
      .map((o) => ({ o, tomorrow: true }))
  ]
  if (upcoming.length === 0) return null
  const time = (iso: string) => DateTime.fromISO(iso).setZone(ZONE).toFormat('h:mm a').toLowerCase()
  const leaveFor = (key: string) => leaveTimes.find((t) => t.key === key)
  return (
    <div className={GLANCE_CARD} style={STACK_CARD} data-next-up-card>
      {/* one grid (time | title | leave by), so every title starts in line whatever the time's width;
          tomorrow's events sit under their own small header, like Next up's */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-3">
        <div className={`col-span-3 ${SMALL_HEADER}`}>Next up</div>
        {upcoming.slice(0, 5).map(({ o, tomorrow }, i, shown) => (
          <Fragment key={o.key}>
            {tomorrow && !shown[i - 1]?.tomorrow && (
              <div className={`col-span-3 ${i > 0 ? 'mt-2' : ''} ${SMALL_HEADER}`} data-next-up-tomorrow>
                Tomorrow
              </div>
            )}
            <span className="mt-1 text-2xl font-bold tabular-nums" data-next-up-line>
              {Date.parse(o.start) <= now.toMillis() ? 'Now' : time(o.start)}
            </span>
            {/* no leave-by time: the title runs on into that column instead of stopping short */}
            <span className={`mt-1 truncate text-2xl font-bold ${leaveFor(o.key) ? '' : 'col-span-2'}`} data-next-up-title>
              {o.title}
            </span>
            {leaveFor(o.key) && (
              <span className="mt-1 pl-2 text-2xl font-bold text-white/70 tabular-nums" data-next-up-leave>
                🚗 {time(leaveFor(o.key)!.leaveAt)}
              </span>
            )}
          </Fragment>
        ))}
      </div>
    </div>
  )
}

/** The next three countdowns, top-right — Next up's twin, soonest first. */
function ScreensaverCountdowns({ today }: { today: string }) {
  const { data: countdowns = [] } = useCountdowns()
  const shown = countdowns
    .map((c) => ({ c, label: countdownLabel(c.date, today) }))
    .filter((x): x is { c: (typeof countdowns)[number]; label: string } => x.label !== null)
    .slice(0, 3)
  if (shown.length === 0) return null
  return (
    // the top-right wrapper (Screensaver) holds the 10px / 24px corner margins; the card is zoomed like the bottom cards
    <div>
      <div className={GLANCE_CARD} style={STACK_CARD} data-countdowns-card>
        <div className="text-sm font-extrabold tracking-wider text-white/60 uppercase">Countdowns</div>
        {/* all one size, like Next up's lines — the soonest isn't singled out. One grid (emoji | title | days)
            with the emoji in a fixed-width centred cell, so every title starts at the same x whatever the
            emoji's width (v0.8.208) */}
        <div className="grid grid-cols-[1.5em_minmax(0,1fr)_auto] items-baseline gap-x-2.5 text-2xl font-bold">
          {shown.map(({ c, label }) => (
            <div key={c.id} className="contents" data-countdown-line>
              <span className="mt-1 text-center" aria-hidden data-countdown-emoji>
                {c.emoji ?? '⏳'}
              </span>
              <span className="mt-1 truncate" data-countdown-title>
                {c.title}
              </span>
              <span className="mt-1 pl-4 text-right tabular-nums">{label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * v0.8.249: the Oilers' game on game days, under Countdowns (top-right). Before: who, where (vs = home,
 * @ = away), the start time and Canadian TV. During: the score, period and clock. After: the final score and
 * Win / Loss, until 4 am. Asked only while the screensaver is up; nothing on other days or if the NHL can't be reached.
 */
function ScreensaverOilers() {
  const { data: game } = useOilersToday(true)
  if (!game) return null
  return (
    <div className={`${GLANCE_CARD} min-w-[22rem]`} style={STACK_CARD} data-oilers-card data-oilers-state={game.state}>
      <OilersHeader game={game} />
      {game.state === 'pre' ? <OilersPreGame game={game} /> : <OilersScore game={game} />}
    </div>
  )
}

function OilersHeader({ game }: { game: OilersGameDto }) {
  if (game.state === 'live') {
    return (
      <div className={`flex items-center gap-2 ${SMALL_HEADER}`}>
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" aria-hidden />
        Oilers · Live
      </div>
    )
  }
  if (game.state === 'final') return <div className={SMALL_HEADER}>Oilers · Final</div>
  const evening = DateTime.fromISO(game.start).setZone(ZONE).hour >= 17
  return <div className={SMALL_HEADER}>Oilers game {evening ? 'tonight' : 'today'}</div>
}

/** NHL logos sit in a 3:2 frame with room around them, so the box is 3:2 too (and pulled into the row's height). */
function TeamLogo({ team }: { team: OilersTeamLine }) {
  return team.logo ? (
    <img src={team.logo} alt={team.abbrev} className="-my-2 h-16 w-24 shrink-0 object-contain" data-oilers-logo={team.abbrev} />
  ) : (
    <span className="flex h-12 w-16 shrink-0 items-center justify-center text-xl font-extrabold">{team.abbrev}</span>
  )
}

function OilersPreGame({ game }: { game: OilersGameDto }) {
  const time = DateTime.fromISO(game.start).setZone(ZONE).toFormat('h:mm a').toLowerCase()
  return (
    <div className="mt-1 flex items-center gap-3">
      <TeamLogo team={game.oilers} />
      <span className="text-xl font-bold text-white/70">{game.home ? 'vs' : '@'}</span>
      <TeamLogo team={game.opponent} />
      <span className="min-w-0 flex-1 truncate text-2xl font-bold">{game.opponent.name}</span>
      <span className="flex flex-col items-end pl-3">
        <span className="text-2xl font-bold tabular-nums" data-oilers-time>
          {time}
        </span>
        {game.tv && <span className="text-base font-bold text-white/70">{game.tv}</span>}
      </span>
    </div>
  )
}

function OilersScore({ game }: { game: OilersGameDto }) {
  // the Oilers on the left, home or away; @ / vs says where it's played
  const status =
    game.state === 'final'
      ? (resultLabel(game) ?? 'Final')
      : game.intermission
        ? `${game.period ?? ''} intermission`.trim()
        : [game.period, game.clock].filter(Boolean).join(' · ')
  const won = game.state === 'final' && (game.oilers.score ?? 0) > (game.opponent.score ?? 0)
  return (
    <div className="mt-1 flex items-center gap-3">
      <TeamLogo team={game.oilers} />
      <span className="text-4xl font-extrabold tabular-nums" data-oilers-score="EDM">
        {game.oilers.score ?? 0}
      </span>
      <span className="text-2xl font-bold text-white/60">{game.home ? 'vs' : '@'}</span>
      <span className="text-4xl font-extrabold tabular-nums" data-oilers-score="opp">
        {game.opponent.score ?? 0}
      </span>
      <TeamLogo team={game.opponent} />
      <span className={`ml-auto pl-3 text-2xl font-bold ${won ? 'text-amber-300' : 'text-white/80'}`} data-oilers-status>
        {won ? `🎉 ${status}` : status}
      </span>
    </div>
  )
}

function SleepOverlay({ onWake }: { onWake: () => void }) {
  const now = useClock()
  return (
    <div className="fixed inset-0 z-[90] cursor-none bg-black" onPointerDown={consumeWakeTap(onWake)}>
      <div className="absolute right-8 bottom-6 flex items-center gap-[72px] text-[90px] leading-none font-semibold text-white/15 select-none">
        <SleepWeather />
        <span>{now.toFormat('h:mm a').toLowerCase()}</span>
      </div>
    </div>
  )
}

/** The screensaver's weather, as faint as the sleep clock it sits beside. */
function SleepWeather() {
  const { data: weather } = useWeather()
  if (!weather) return null
  const Icon = weatherIcon(weather.code, weather.isDay)
  const today = weather.daily[0]
  return (
    <span className="flex items-center gap-9">
      <Icon className="h-[108px] w-[108px]" />
      <span>{weather.temperature}°</span>
      {today && (
        <span
          className="flex flex-col items-end text-[50px] leading-tight tabular-nums"
          aria-label={`Today: high ${today.high}°, low ${today.low}°`}
        >
          <span>{today.high}°</span>
          <span className="opacity-70">{today.low}°</span>
        </span>
      )}
    </span>
  )
}

/** Mounts the sleep and screensaver layers based on main-process kiosk events. */
export function KioskOverlays() {
  const [screensaver, setScreensaver] = useState(false)
  const [sleeping, setSleeping] = useState(false)
  const setCovered = useKioskState((s) => s.setCovered)
  const setSleepingState = useKioskState((s) => s.setSleeping)

  // let expensive tiles (camera streams) pause while a layer covers them
  const covered = sleeping || screensaver
  useEffect(() => {
    setCovered(covered)
  }, [covered, setCovered])
  // back from the screensaver or sleep: a fresh start — the default screen (Home), on today
  // (OPE-19), with Settings or an event editor someone left open closed
  const goToday = useUi((s) => s.goToday)
  const setView = useUi((s) => s.setView)
  const setSettingsOpen = useUi((s) => s.setSettingsOpen)
  const closeEditor = useUi((s) => s.closeEditor)
  const { data: kioskSettings } = useSettings()
  const defaultView = kioskSettings?.defaultView ?? 'home'
  // does today have AM routines? (read fresh at each wake: the date rolls over overnight)
  const [wakeDay, setWakeDay] = useState(() => DateTime.now().setZone(ZONE).toISODate()!)
  useEffect(() => {
    if (covered) setWakeDay(DateTime.now().setZone(ZONE).toISODate()!)
  }, [covered])
  const { data: dayChecklists = [] } = useChecklistsDay(wakeDay)
  const hasAmRoutines = dayChecklists.some((c) => c.slot === 'am')
  const wasCovered = useRef(false)
  useEffect(() => {
    if (wasCovered.current && !covered) {
      // weekdays: the first wake of the morning opens AM, and evenings from the set time open PM (v0.8.200)
      const input = kioskSettings ? routineInput(kioskSettings) : null
      const tab = input ? landingTab(input) : null
      const today = DateTime.now().setZone(ZONE).toISODate()!
      if (tab === 'am') amShownOn = today
      if (tab === 'pm') pmShownOn = today
      // before 9:00 on a day with AM routines, stay on whatever tab was showing (v0.8.203)
      const keep = !tab && input !== null && keepTabOnWake(input.nowMinutes, hasAmRoutines)
      if (!keep) setView(tab ?? defaultView)
      goToday()
      setSettingsOpen(false)
      closeEditor()
    }
    wasCovered.current = covered
  }, [covered, goToday, setView, defaultView, setSettingsOpen, closeEditor, kioskSettings, hasAmRoutines])
  // while in use: AM on a weekday morning (the app started then), PM at the set time; once each
  useEffect(() => {
    if (covered || !kioskSettings) return
    const check = (): void => {
      const tab = switchNow({ ...routineInput(kioskSettings), pmShownOn })
      if (!tab) return
      const today = DateTime.now().setZone(ZONE).toISODate()!
      if (tab === 'am') amShownOn = today
      else pmShownOn = today
      setView(tab)
    }
    check()
    const t = setInterval(check, 30_000)
    return () => clearInterval(t)
  }, [covered, kioskSettings, setView])
  useEffect(() => {
    setSleepingState(sleeping)
  }, [sleeping, setSleepingState])

  useEffect(() => {
    const offIdle = window.osl.on('push:kioskIdle', (d) => {
      setScreensaver((d as { state?: string })?.state === 'screensaver')
    })
    // main decides: asleep in the window, except while woken and still in use
    const offSleep = window.osl.on('push:sleepState', (d) => {
      setSleeping(Boolean((d as { sleeping?: boolean })?.sleeping))
    })
    return () => {
      offIdle()
      offSleep()
    }
  }, [])

  if (sleeping) {
    return (
      <SleepOverlay
        onWake={() => {
          setSleeping(false) // instant; main confirms and keeps it awake while in use
          void ipcInvoke('kiosk:wake', undefined)
        }}
      />
    )
  }
  if (screensaver) return <ScreensaverOverlay onDismiss={() => setScreensaver(false)} />
  return null
}
