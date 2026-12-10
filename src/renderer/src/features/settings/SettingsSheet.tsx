import { REWARD_ICONS } from '@shared/rewardIcons'
import { useEffect, useState, type ReactNode } from 'react'
import { DateTime } from 'luxon'
import type {
  CalendarDto,
  CalendarViewKind,
  ChoreDto,
  ChoreMode,
  Currency,
  PersonDto,
  PersonRole,
  RewardDto,
  RewardKind
} from '@shared/types'
import { DEFAULT_SETTINGS, PERSON_COLORS } from '@shared/types'
import {
  stepTextSize,
  tabTextSize,
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  withTabTextSize
} from '@shared/textSize'
import { describeRecurrence } from '@shared/recurrence/build'
import {
  useAuthMutations,
  useBinMutations,
  useBinStatus,
  useAuthStatus,
  useSetVideoGamesStars,
  useVideoGamesStars,
  useBackupMutations,
  useBackupStatus,
  useCalendarMutations,
  useCalendars,
  useCallsOnlyMutations,
  useCallsOnlyPhones,
  useCompanionMutations,
  useCompanionStatus,
  useChoreMutations,
  useChores,
  useCitySearch,
  useRedemptions,
  useRewardMutations,
  useRewards,
  useGoogleMutations,
  useGoogleStatus,
  useIcsMutations,
  useNotifyMutations,
  useNotifyStatus,
  usePeople,
  usePeopleMutations,
  useRemoteCalendars,
  useSettings,
  useSettingsMutation,
  useSyncNow,
  useSyncStatus
} from '../../api/hooks'
import { GameTimeLog } from '../chores/GameTimeLog'
import { CountdownsSection } from '../countdowns/CountdownsSection'
import { TravelSection } from '../travel/TravelSection'
import { SpotifySection } from '../spotify/SpotifySection'
import { ArriveOffsetChip } from '../calendar/ArriveOffset'
import { ClothingSection } from '../weather/Clothing'
import { PinDialog } from '../../components/PinDialog'
import { TimeField } from '../../components/DateTimePickers'
import { ipcInvoke } from '../../api/client'
import { useUi, ZONE } from '../../stores/uiStore'
import { BigButton, Dialog, FieldLabel, SegmentedControl, Sheet, Toggle } from '../../components/ui'
import { OskInput } from '../../components/Osk'
import { GemIcon, CurrencyIcon, BoneIcon, PlusIcon } from '../../components/icons'
import { formatDollars } from '@shared/money'
import {
  ChecklistsSection,
  PeoplePicker,
  PendingUnlocks,
  ScheduleField,
  usePendingUnlockCount
} from '../chores/ChoreSettings'
import { anchorOnSave, defaultAssignees, scheduleOf, toRecurrence, type ScheduleKind } from '@shared/choreSchedule'
import { initials, textOn } from '../../lib/format'
import QRCode from 'qrcode'
import { useToasts } from '../../stores/toastStore'
import { PUSH_KINDS, PUSH_LABELS } from '@shared/pushAlerts'
import { showMorningSummaryNow, showSummaryNow, SUMMARIES_ON } from '../kiosk/KioskOverlays'
import { BinBadge } from '../bins/Bins'

type Tab = 'family' | 'calendars' | 'chores' | 'general'

export function SettingsSheet() {
  const open = useUi((s) => s.settingsOpen)
  const setOpen = useUi((s) => s.setSettingsOpen)
  const [tab, setTab] = useState<Tab>('family')
  // opened from the header's issue line: go straight to the tab that explains it
  const requestedTab = useUi((s) => s.settingsTab)
  useEffect(() => {
    if (open && requestedTab) setTab(requestedTab)
  }, [open, requestedTab])
  const [pinError, setPinError] = useState<string | null>(null)
  const { data: auth } = useAuthStatus()
  const authMutations = useAuthMutations()

  const close = (): void => {
    setOpen(false)
    setPinError(null)
    // closing settings re-arms the parental lock immediately
    if (auth?.pinSet) authMutations.lock.mutate(undefined)
  }

  // The PIN gate guards EVERY way into settings (main-side IPC gating is the
  // actual security boundary; this is the matching UX).
  const locked = (auth?.pinSet ?? false) && !(auth?.unlocked ?? false)
  if (open && locked) {
    return (
      <PinDialog
        open
        title="Enter parent PIN"
        autoAccept
        error={pinError}
        onClose={close}
        onSubmit={(pin) =>
          authMutations.verifyPin.mutate(
            { pin },
            {
              onSuccess: (res) => {
                if (!res.valid) setPinError('Wrong PIN — try again')
                else setPinError(null)
              }
            }
          )
        }
      />
    )
  }

  return (
    <Sheet open={open} onClose={close} title="Settings" wide>
      <div className="mb-5">
        <SegmentedControl
          value={tab}
          onChange={setTab}
          options={[
            { value: 'family', label: 'Family' },
            { value: 'calendars', label: 'Calendars' },
            { value: 'chores', label: 'Chores' },
            { value: 'general', label: 'General' }
          ]}
        />
      </div>
      {tab === 'family' && <FamilyTab />}
      {tab === 'calendars' && <CalendarsTab />}
      {tab === 'chores' && <ChoresTab />}
      {tab === 'general' && <GeneralTab />}
    </Sheet>
  )
}

function ColorGrid({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {PERSON_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          className={`pressable h-12 w-12 rounded-full ${value === c ? 'ring-4 ring-ink ring-offset-2 ring-offset-card' : ''}`}
          style={{ backgroundColor: c }}
        />
      ))}
    </div>
  )
}

function FamilyTab() {
  const { data: people = [] } = usePeople()
  const mutations = usePeopleMutations()
  const [editing, setEditing] = useState<PersonDto | 'new' | null>(null)
  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(PERSON_COLORS[0])
  const [role, setRole] = useState<PersonRole>('child')

  const openEditor = (p: PersonDto | 'new'): void => {
    setEditing(p)
    if (p === 'new') {
      setName('')
      setColor(PERSON_COLORS[people.length % PERSON_COLORS.length])
      setRole('child')
    } else {
      setName(p.name)
      setColor(p.color)
      setRole(p.role)
    }
  }

  const save = (): void => {
    if (!name.trim()) return
    if (editing === 'new') mutations.create.mutate({ name: name.trim(), color, role })
    else if (editing) mutations.update.mutate({ id: editing.id, name: name.trim(), color, role })
    setEditing(null)
  }

  return (
    <div className="flex flex-col gap-3">
      {people.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => openEditor(p)}
          className="pressable flex items-center gap-4 rounded-2xl bg-panel p-3 text-left hover:bg-paper-deep"
        >
          <span
            className="flex h-14 w-14 items-center justify-center rounded-full text-lg font-extrabold"
            style={{ backgroundColor: p.color, color: textOn(p.color) }}
          >
            {initials(p.name)}
          </span>
          <span className="flex-1">
            <span className="block text-xl font-bold">{p.name}</span>
            <span className="block text-sm font-bold text-ink-faint capitalize">{p.role}</span>
          </span>
        </button>
      ))}
      <BigButton variant="ghost" onClick={() => openEditor('new')}>
        <span className="flex items-center justify-center gap-2">
          <PlusIcon size={20} /> Add family member
        </span>
      </BigButton>

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add family member' : 'Edit family member'}
      >
        <div className="flex flex-col gap-4">
          <div>
            <FieldLabel>Name</FieldLabel>
            <OskInput value={name} onChange={setName} placeholder="Name" autoFocus={editing === 'new'} />
          </div>
          <div>
            <FieldLabel>Color</FieldLabel>
            <ColorGrid value={color} onChange={setColor} />
          </div>
          <div>
            <FieldLabel>Role</FieldLabel>
            <SegmentedControl
              value={role}
              onChange={setRole}
              options={[
                { value: 'parent', label: 'Parent' },
                { value: 'child', label: 'Child' }
              ]}
            />
          </div>
          <div className="mt-2 flex gap-3">
            {editing !== 'new' && editing && (
              <BigButton
                variant="danger"
                onClick={() => {
                  mutations.remove.mutate({ id: editing.id })
                  setEditing(null)
                }}
              >
                Remove
              </BigButton>
            )}
            <div className="flex-1" />
            <BigButton variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </BigButton>
            <BigButton onClick={save} disabled={!name.trim()}>
              Save
            </BigButton>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

function SyncStatusRow() {
  const { data: status } = useSyncStatus()
  const syncNow = useSyncNow()
  if (!status) return null
  const dot = status.state === 'error' ? 'bg-ember' : status.state === 'syncing' ? 'bg-sun' : 'bg-[#46A758]'
  const label =
    status.state === 'syncing' ? 'Syncing…' : status.state === 'error' ? (status.lastError ?? 'Sync error') : 'Up to date'
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-panel px-4 py-3">
      <span className={`h-3.5 w-3.5 rounded-full ${dot}`} />
      <span className="min-w-0 flex-1 truncate text-base font-bold text-ink-soft">{label}</span>
      <button
        type="button"
        onClick={() => syncNow.mutate(undefined)}
        className="pressable rounded-full border-2 border-line bg-card px-4 py-1.5 text-sm font-bold text-ink-soft"
      >
        Sync now
      </button>
    </div>
  )
}

function GoogleSection() {
  const { data: status } = useGoogleStatus()
  const google = useGoogleMutations()
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [expandedAccount, setExpandedAccount] = useState<string | null>(null)
  const { data: remoteCals = [], isLoading: remoteLoading } = useRemoteCalendars(expandedAccount)

  if (!status) return null

  const saveAndConnect = (): void => {
    google.setCredentials.mutate(
      { clientId, clientSecret },
      { onSuccess: () => google.connect.mutate(undefined) }
    )
  }

  return (
    <div>
      <FieldLabel>Google Calendar</FieldLabel>
      {!status.configured ? (
        <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
          <p className="text-base font-semibold text-ink-soft">
            Two-way sync uses your own (free) Google Cloud project. Create a{' '}
            <span className="font-extrabold">Desktop app</span> OAuth client in the Google Cloud console, enable the
            Calendar API, and paste the credentials here.
          </p>
          <OskInput value={clientId} onChange={setClientId} placeholder="OAuth client ID" />
          <OskInput value={clientSecret} onChange={setClientSecret} placeholder="OAuth client secret" />
          <BigButton onClick={saveAndConnect} disabled={clientId.trim().length < 10 || clientSecret.trim().length < 5}>
            {google.connect.isPending ? 'Waiting for browser sign-in…' : 'Save & connect Google'}
          </BigButton>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {status.accounts.map((account) => (
            <div key={account.id} className="rounded-2xl bg-panel p-3">
              <div className="flex items-center gap-3">
                <span className="flex-1">
                  <span className="block text-lg font-bold">{account.email}</span>
                  {account.error && <span className="block text-sm font-bold text-ember-deep">{account.error}</span>}
                </span>
                <button
                  type="button"
                  onClick={() => setExpandedAccount(expandedAccount === account.id ? null : account.id)}
                  className="pressable rounded-full border-2 border-line bg-card px-4 py-1.5 text-sm font-bold text-ink-soft"
                >
                  {expandedAccount === account.id ? 'Hide calendars' : 'Choose calendars'}
                </button>
                <button
                  type="button"
                  onClick={() => google.disconnect.mutate({ accountId: account.id })}
                  className="pressable rounded-full border-2 border-ember-soft px-4 py-1.5 text-sm font-bold text-ember-deep"
                >
                  Disconnect
                </button>
              </div>
              {expandedAccount === account.id && (
                <div className="mt-3 flex flex-col gap-2">
                  {remoteLoading && <p className="text-sm font-bold text-ink-faint">Loading calendars…</p>}
                  {remoteCals.map((rc) => (
                    <div key={rc.id} className="flex items-center gap-3 rounded-xl bg-card px-3 py-2">
                      <span className="h-5 w-5 rounded-full" style={{ backgroundColor: rc.color }} />
                      <span className="min-w-0 flex-1 truncate text-base font-bold">
                        {rc.name}
                        {rc.readOnly && <span className="ml-2 text-xs font-extrabold text-ink-faint">READ-ONLY</span>}
                      </span>
                      <Toggle
                        checked={rc.selected}
                        onChange={(selected) =>
                          google.setCalendarSelected.mutate({
                            accountId: account.id,
                            googleCalendarId: rc.id,
                            name: rc.name,
                            color: rc.color,
                            readOnly: rc.readOnly,
                            selected
                          })
                        }
                        label={`Sync ${rc.name}`}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
          <BigButton variant="ghost" onClick={() => google.connect.mutate(undefined)} disabled={google.connect.isPending}>
            {google.connect.isPending ? 'Waiting for browser sign-in…' : 'Add Google account'}
          </BigButton>
        </div>
      )}
    </div>
  )
}

function IcsSection() {
  const { data: calendars = [] } = useCalendars()
  const calendarMutations = useCalendarMutations()
  const ics = useIcsMutations()
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const feeds = calendars.filter((c) => c.provider === 'ics')

  const add = (): void => {
    ics.add.mutate(
      { url: url.trim(), name: name.trim() || 'Subscribed calendar', color: PERSON_COLORS[9] },
      {
        onSuccess: () => {
          setUrl('')
          setName('')
        }
      }
    )
  }

  return (
    <div>
      <FieldLabel>Subscribed feeds (ICS)</FieldLabel>
      <div className="flex flex-col gap-2">
        {feeds.map((c) => (
          <div key={c.id} className="flex items-center gap-3 rounded-2xl bg-panel p-3">
            <span className="h-6 w-6 rounded-full" style={{ backgroundColor: c.color }} />
            <span className="min-w-0 flex-1 truncate text-lg font-bold">{c.name}</span>
            <ArriveOffsetChip calendar={c} />
            <Toggle
              checked={c.visible}
              onChange={(visible) => calendarMutations.update.mutate({ id: c.id, visible })}
              label="Visible"
            />
            <button
              type="button"
              onClick={() => calendarMutations.remove.mutate({ id: c.id })}
              className="pressable rounded-full border-2 border-ember-soft px-4 py-1.5 text-sm font-bold text-ember-deep"
            >
              Remove
            </button>
          </div>
        ))}
        <div className="flex flex-col gap-2 rounded-2xl bg-panel p-3 sm:flex-row">
          <OskInput value={url} onChange={setUrl} placeholder="https://… .ics feed URL" className="flex-[2]" />
          <OskInput value={name} onChange={setName} placeholder="Name" className="flex-1" />
          <BigButton variant="ghost" onClick={add} disabled={!/^https?:\/\/.+/.test(url.trim()) || ics.add.isPending}>
            Add
          </BigButton>
        </div>
      </div>
    </div>
  )
}

function CalendarsTab() {
  const { data: calendars = [] } = useCalendars()
  const mutations = useCalendarMutations()
  const [editing, setEditing] = useState<CalendarDto | 'new' | null>(null)
  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(PERSON_COLORS[5])
  const manageable = calendars.filter((c) => c.provider !== 'ics')

  const openEditor = (c: CalendarDto | 'new'): void => {
    setEditing(c)
    setName(c === 'new' ? '' : c.name)
    setColor(c === 'new' ? PERSON_COLORS[5] : c.color)
  }

  const save = (): void => {
    if (!name.trim()) return
    if (editing === 'new') mutations.create.mutate({ name: name.trim(), color })
    else if (editing) mutations.update.mutate({ id: editing.id, name: name.trim(), color })
    setEditing(null)
  }

  return (
    <div className="flex flex-col gap-6">
      <SyncStatusRow />
      <GoogleSection />
      <IcsSection />
      <div>
        <FieldLabel>Calendars on this display</FieldLabel>
        <div className="flex flex-col gap-2">
          {manageable.map((c) => (
            <div key={c.id} className="flex items-center gap-4 rounded-2xl bg-panel p-3">
              <button
                type="button"
                onClick={() => openEditor(c)}
                className="pressable flex flex-1 items-center gap-4 text-left"
              >
                <span className="h-8 w-8 rounded-full" style={{ backgroundColor: c.color }} />
                <span className="flex-1">
                  <span className="block text-xl font-bold">{c.name}</span>
                  <span className="block text-sm font-bold text-ink-faint capitalize">{c.provider}</span>
                </span>
              </button>
              <ArriveOffsetChip calendar={c} />
              <Toggle
                checked={c.visible}
                onChange={(visible) => mutations.update.mutate({ id: c.id, visible })}
                label="Visible"
              />
            </div>
          ))}
          <BigButton variant="ghost" onClick={() => openEditor('new')}>
            <span className="flex items-center justify-center gap-2">
              <PlusIcon size={20} /> Add local calendar
            </span>
          </BigButton>
        </div>
      </div>

      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add calendar' : 'Edit calendar'}>
        <div className="flex flex-col gap-4">
          <div>
            <FieldLabel>Name</FieldLabel>
            <OskInput value={name} onChange={setName} placeholder="Calendar name" autoFocus={editing === 'new'} />
          </div>
          <div>
            <FieldLabel>Color</FieldLabel>
            <ColorGrid value={color} onChange={setColor} />
          </div>
          <div className="mt-2 flex gap-3">
            {editing !== 'new' && editing && (
              <BigButton
                variant="danger"
                onClick={() => {
                  mutations.remove.mutate({ id: editing.id })
                  setEditing(null)
                }}
              >
                Delete
              </BigButton>
            )}
            <div className="flex-1" />
            <BigButton variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </BigButton>
            <BigButton onClick={save} disabled={!name.trim()}>
              Save
            </BigButton>
          </div>
        </div>
      </Dialog>
      <TravelSection />
    </div>
  )
}

/** Video Games tasks pay nothing alone — shown instead of the stars field. */
function VideoGamesStarsNote() {
  const { data } = useVideoGamesStars()
  return (
    <div className="max-w-60">
      <FieldLabel>Game time</FieldLabel>
      <p className="text-sm font-bold text-ink-soft">
        None alone — the whole day's set pays <BoneIcon /> {data?.stars ?? '…'}, once a parent approves.
      </p>
    </div>
  )
}

/** Icons a reward can have in the Shop (none = a star). */
/** The Video Games set reward: controllers for each finished set (each time through, if repeatable). */
function VideoGamesReward() {
  const { data } = useVideoGamesStars()
  const set = useSetVideoGamesStars()
  if (!data) return null
  return (
    <div>
      <FieldLabel>🦴 Video Games reward</FieldLabel>
      <div className="flex items-center gap-4 rounded-2xl bg-panel p-4">
        <span className="flex-1 text-base font-semibold text-ink-soft">
          Game time for finishing all of a day's Video Games chores — again for each full set, if they can be done more
          than once that day.
        </span>
        <Stepper value={data.stars} onChange={(stars) => set.mutate({ stars })} min={0} max={99} />
      </div>
    </div>
  )
}

function Stepper({
  value,
  onChange,
  min = 0,
  max = 99,
  format
}: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  /** how the value is shown (dollars: quarters → "$1.25") */
  format?: (v: number) => string
}) {
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        className="pressable flex h-12 w-12 items-center justify-center rounded-full bg-paper-deep text-2xl font-bold"
      >
        −
      </button>
      <span className={`text-center text-2xl font-extrabold ${format ? 'w-24 text-money tabular-nums' : 'w-12'}`}>{format ? format(value) : value}</span>
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        className="pressable flex h-12 w-12 items-center justify-center rounded-full bg-paper-deep text-2xl font-bold"
      >
        +
      </button>
    </div>
  )
}

/**
 * One-off To do items still to do (they're added from a phone's Chores tab): remove one that's no
 * longer needed. Ticking one off happens on the To do tile or the Chores screen.
 */
function TodoSettings() {
  const { data: chores = [] } = useChores()
  const { remove } = useChoreMutations()
  const [confirm, setConfirm] = useState<string | null>(null)
  const todos = chores.filter((c) => c.untilDone).sort((a, b) => a.title.localeCompare(b.title))
  return (
    <div data-todo-settings>
      <FieldLabel>To do</FieldLabel>
      <div className="flex flex-col gap-2">
        {todos.length === 0 && (
          <p className="text-sm font-semibold text-ink-faint">Nothing to do. Add one-off jobs from a phone's Chores tab.</p>
        )}
        {todos.map((t) => (
          <div key={t.id} className="flex items-center gap-3 rounded-2xl bg-panel p-3">
            <span className="min-w-0 flex-1 truncate text-lg font-bold">{t.title}</span>
            {t.coinsValue > 0 && <span className="text-base font-extrabold text-ink-soft"><GemIcon /> {t.coinsValue}</span>}
            {confirm === t.id ? (
              <BigButton variant="danger" onClick={() => remove.mutate({ id: t.id }, { onSettled: () => setConfirm(null) })}>
                Remove?
              </BigButton>
            ) : (
              <BigButton variant="ghost" onClick={() => setConfirm(t.id)}>
                ✕
              </BigButton>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function ChoresTab() {
  const { data: people = [] } = usePeople()
  const { data: chores = [] } = useChores()
  const { data: rewards = [] } = useRewards()
  const { data: redemptions = [] } = useRedemptions()
  const choreMutations = useChoreMutations()
  const rewardMutations = useRewardMutations()
  const pushToast = useToasts((s) => s.push)
  const peopleById = new Map(people.map((p) => [p.id, p]))
  const pendingUnlocks = usePendingUnlockCount()

  const [editingChore, setEditingChore] = useState<ChoreDto | 'new' | null>(null)
  const [choreTitle, setChoreTitle] = useState('')
  const [choreStars, setChoreStars] = useState(1)
  const [choreCoins, setChoreCoins] = useState(0)
  // real money a tick pays (OPE-29), counted in quarters here
  const [choreQuarters, setChoreQuarters] = useState(0)
  const [schedule, setSchedule] = useState<ScheduleKind>('daily')
  const [weekdays, setWeekdays] = useState<number[]>([])
  const [routine, setRoutine] = useState<'any' | 'morning' | 'evening'>('any')
  const [mode, setMode] = useState<ChoreMode>('anyone')
  const [assignees, setAssignees] = useState<string[]>([])
  const [times, setTimes] = useState(1)
  const [noLimit, setNoLimit] = useState(false)

  const [editingReward, setEditingReward] = useState<RewardDto | 'new' | null>(null)
  const [rewardTitle, setRewardTitle] = useState('')
  const [rewardCost, setRewardCost] = useState(10)
  const [rewardKind, setRewardKind] = useState<RewardKind>('static')
  const [rewardBonus, setRewardBonus] = useState(0)
  const [rewardIcon, setRewardIcon] = useState<string | null>(null)
  const [rewardCurrency, setRewardCurrency] = useState<Currency>('stars')
  const openRewardEditor = (r: RewardDto | 'new'): void => {
    setEditingReward(r)
    setRewardTitle(r === 'new' ? '' : r.title)
    setRewardCost(r === 'new' || r.kind === 'dynamic' ? 10 : r.costStars)
    setRewardKind(r === 'new' ? 'static' : r.kind)
    setRewardBonus(r === 'new' ? 0 : r.bonusMinutes)
    setRewardIcon(r === 'new' ? null : r.icon)
    setRewardCurrency(r === 'new' ? 'stars' : r.currency)
  }

  const openChoreEditor = (c: ChoreDto | 'new'): void => {
    setEditingChore(c)
    if (c === 'new') {
      setChoreTitle('')
      setChoreStars(1)
      setChoreCoins(0)
      setChoreQuarters(0)
      setSchedule('daily')
      setWeekdays([])
      setRoutine('any')
      setMode('anyone')
      setAssignees(defaultAssignees(people))
      setTimes(1)
      setNoLimit(false)
    } else {
      setChoreTitle(c.title)
      setChoreStars(c.starsValue)
      setChoreCoins(c.coinsValue)
      setChoreQuarters(Math.round(c.dollarsCents / 25))
      setSchedule(scheduleOf(c.recurrence))
      setWeekdays(c.recurrence?.byWeekdays ?? [])
      setRoutine(c.routine ?? 'any')
      setMode(c.mode)
      setAssignees(c.mode !== 'anyone' ? c.assignees : defaultAssignees(people))
      setTimes(c.times ?? 1)
      setNoLimit(c.times === null)
    }
  }

  const choreValid = choreTitle.trim() !== '' && (mode === 'anyone' || assignees.length > 0)

  const saveChore = (): void => {
    if (!choreValid) return
    const common = {
      title: choreTitle.trim(),
      starsValue: choreStars,
      coinsValue: choreCoins,
      dollarsCents: mode === 'videogames' ? 0 : choreQuarters * 25,
      recurrence: toRecurrence(schedule, weekdays),
      routine: routine === 'any' ? null : routine,
      mode,
      ...(mode !== 'anyone' ? { assignees } : {}),
      // only weekly and one-time chores can be done more than once on their day
      times: schedule === 'daily' ? 1 : noLimit ? null : times
    }
    if (editingChore === 'new') choreMutations.create.mutate(common)
    else if (editingChore) {
      const anchorDate = anchorOnSave(editingChore.recurrence, schedule, DateTime.now().setZone(ZONE).toISODate()!)
      choreMutations.update.mutate({ id: editingChore.id, ...common, ...(anchorDate ? { anchorDate } : {}) })
    }
    setEditingChore(null)
  }

  const saveReward = (): void => {
    if (!rewardTitle.trim()) return
    const input = {
      title: rewardTitle.trim(),
      kind: rewardKind,
      costStars: rewardKind === 'static' ? rewardCost : 1,
      bonusMinutes: rewardKind === 'dynamic' ? rewardBonus : 0,
      icon: rewardIcon,
      // timers run on stars; only a set price can be in coins
      currency: rewardKind === 'static' ? rewardCurrency : ('stars' as const)
    }
    if (editingReward === 'new') rewardMutations.create.mutate(input)
    else if (editingReward) rewardMutations.update.mutate({ id: editingReward.id, ...input })
    setEditingReward(null)
  }

  return (
    <div className="flex flex-col gap-6">
      {(redemptions.length > 0 || pendingUnlocks > 0) && (
        <div>
          <FieldLabel>Waiting for approval</FieldLabel>
          <div className="flex flex-col gap-2">
            <PendingUnlocks />
            {redemptions.map((r) => (
              // a Shop purchase: nothing is spent until OK (a timed reward's timer starts then)
              <div key={r.id} className="flex items-center gap-3 rounded-2xl bg-sun-soft p-3" data-shop-request>
                <span className="min-w-0 flex-1 truncate text-lg font-bold">
                  🛒 {peopleById.get(r.personId)?.name ?? 'Someone'} → {r.rewardTitle}
                  {r.minutes !== null && <span className="text-ink-faint"> · {r.minutes} min</span>}
                </span>
                <span className="text-base font-extrabold text-ember-deep"><CurrencyIcon currency={r.currency} /> {r.starsSpent}</span>
                <BigButton variant="ghost" onClick={() => rewardMutations.deny.mutate({ redemptionId: r.id })}>
                  No
                </BigButton>
                <BigButton onClick={() => rewardMutations.grant.mutate({ redemptionId: r.id }, { onError: (e) => pushToast(e.message) })}>OK</BigButton>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* who earned, lost and used game time, and when */}
      <GameTimeLog />

      <div>
        <FieldLabel>Chores & routines</FieldLabel>
        <div className="flex flex-col gap-2">
          {chores.filter((c) => !c.untilDone).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => openChoreEditor(c)}
              className="pressable flex items-center gap-3 rounded-2xl bg-panel p-3 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-lg font-bold">{c.title}</span>
                <span className="block text-sm font-bold text-ink-faint">
                  {c.mode !== 'anyone'
                    ? `${c.mode === 'videogames' ? '🦴 Video Games' : 'Everyone'}: ${c.assignees
                        .map((id) => peopleById.get(id)?.name)
                        .filter(Boolean)
                        .join(', ')} · `
                    : ''}
                  {c.recurrence ? describeRecurrence(c.recurrence) : 'One time'}
                  {c.times === null ? ' · no limit' : c.times > 1 ? ` · ${c.times}×` : ''}
                  {c.routine ? ` · ${c.routine}` : ''}
                </span>
              </span>
              {c.starsValue > 0 && <span className="text-base font-extrabold text-ember-deep"><BoneIcon /> {c.starsValue}</span>}
              {c.coinsValue > 0 && <span className="text-base font-extrabold text-ink-soft"><GemIcon /> {c.coinsValue}</span>}
              {c.dollarsCents > 0 && <span className="text-base font-extrabold text-money">{formatDollars(c.dollarsCents)}</span>}
            </button>
          ))}
          <BigButton variant="ghost" onClick={() => openChoreEditor('new')}>
            <span className="flex items-center justify-center gap-2">
              <PlusIcon size={20} /> Add chore
            </span>
          </BigButton>
          <p className="text-sm font-semibold text-ink-faint">
            "Whoever does it" chores aren't assigned: the first to finish claims it (and its game time). "Video Games"
            chores are done by each person picked, but pay nothing alone: finishing all of the day's Video Games
            chores earns the reward below, once a parent approves.
          </p>
        </div>
      </div>

      <TodoSettings />

      <VideoGamesReward />

      <ChecklistsSection />

      <div>
        <FieldLabel>Rewards</FieldLabel>
        <div className="flex flex-col gap-2">
          {rewards.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => openRewardEditor(r)}
              className="pressable flex items-center gap-3 rounded-2xl bg-panel p-3 text-left"
              data-reward-row={r.kind}
            >
              <span className="w-8 shrink-0 text-center text-2xl">{r.icon ?? '⭐'}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-lg font-bold">{r.title}</span>
                <span className="block text-sm font-bold text-ink-faint">
                  {r.kind === 'dynamic'
                    ? `Dynamic · kid picks the bones, 1 a minute${r.bonusMinutes > 0 ? ` · +${r.bonusMinutes} min bonus` : ''}`
                    : 'Static · a parent hands it over'}
                </span>
              </span>
              {r.kind === 'static' && (
                <span className="text-base font-extrabold text-ember-deep">
                  <CurrencyIcon currency={r.currency} /> {r.costStars}
                </span>
              )}
            </button>
          ))}
          <BigButton
            variant="ghost"
            onClick={() => openRewardEditor('new')}
          >
            <span className="flex items-center justify-center gap-2">
              <PlusIcon size={20} /> Add reward
            </span>
          </BigButton>
        </div>
      </div>

      <Dialog
        open={editingChore !== null}
        onClose={() => setEditingChore(null)}
        title={editingChore === 'new' ? 'Add chore' : 'Edit chore'}
      >
        <div className="flex flex-col gap-4">
          <div>
            <FieldLabel>Chore</FieldLabel>
            <OskInput value={choreTitle} onChange={setChoreTitle} placeholder="e.g. Make your bed" autoFocus={editingChore === 'new'} />
          </div>
          <div>
            <FieldLabel>Who does it</FieldLabel>
            <SegmentedControl
              value={mode}
              onChange={setMode}
              // "Everyone" is no longer offered for new chores; an existing one keeps it so it isn't changed by accident
              options={[
                { value: 'anyone', label: 'Whoever does it' },
                ...(editingChore !== 'new' && editingChore?.mode === 'each' ? [{ value: 'each' as const, label: 'Everyone' }] : []),
                { value: 'videogames', label: '🦴 Video Games' }
              ]}
            />
            {mode !== 'anyone' && (
              <div className="mt-3">
                <PeoplePicker people={people} selected={assignees} onChange={setAssignees} />
              </div>
            )}
          </div>
          <div className="flex items-end gap-6">
            {mode === 'videogames' ? (
              <VideoGamesStarsNote />
            ) : (
              <>
                <div>
                  <FieldLabel>Bones</FieldLabel>
                  <Stepper value={choreStars} onChange={setChoreStars} max={20} />
                </div>
                <div data-chore-coins>
                  <FieldLabel>Gems</FieldLabel>
                  <Stepper value={choreCoins} onChange={setChoreCoins} max={20} />
                </div>
                <div data-chore-dollars>
                  <FieldLabel>Dollars</FieldLabel>
                  <Stepper value={choreQuarters} onChange={setChoreQuarters} max={80} format={(q) => formatDollars(q * 25)} />
                </div>
              </>
            )}
            <div className="flex-1">
              <FieldLabel>Routine</FieldLabel>
              <SegmentedControl
                value={routine}
                onChange={setRoutine}
                options={[
                  { value: 'any', label: 'Anytime' },
                  { value: 'morning', label: 'Morning' },
                  { value: 'evening', label: 'Evening' }
                ]}
              />
            </div>
          </div>
          <ScheduleField schedule={schedule} weekdays={weekdays} onSchedule={setSchedule} onWeekdays={setWeekdays} />
          {schedule !== 'daily' && (
            <div>
              <FieldLabel>{mode !== 'anyone' ? 'Times that day, each' : 'Times that day'}</FieldLabel>
              <div className="flex items-center gap-4">
                {!noLimit && <Stepper value={times} onChange={setTimes} min={1} max={10} />}
                <button
                  type="button"
                  aria-pressed={noLimit}
                  onClick={() => setNoLimit(!noLimit)}
                  className={`pressable min-h-12 rounded-full px-5 text-lg font-bold ${
                    noLimit ? 'bg-ember text-white' : 'bg-paper-deep text-ink-soft'
                  }`}
                >
                  No limit
                </button>
              </div>
            </div>
          )}
          <div className="mt-1 flex gap-3">
            {editingChore !== 'new' && editingChore && (
              <BigButton
                variant="danger"
                onClick={() => {
                  choreMutations.remove.mutate({ id: editingChore.id })
                  setEditingChore(null)
                }}
              >
                Delete
              </BigButton>
            )}
            <div className="flex-1" />
            <BigButton variant="ghost" onClick={() => setEditingChore(null)}>
              Cancel
            </BigButton>
            <BigButton onClick={saveChore} disabled={!choreValid}>
              Save
            </BigButton>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={editingReward !== null}
        onClose={() => setEditingReward(null)}
        title={editingReward === 'new' ? 'Add reward' : 'Edit reward'}
      >
        <div className="flex flex-col gap-4">
          <div>
            <FieldLabel>Reward</FieldLabel>
            <OskInput value={rewardTitle} onChange={setRewardTitle} placeholder="e.g. Movie night pick" autoFocus={editingReward === 'new'} />
          </div>
          <div>
            <FieldLabel>Type</FieldLabel>
            <SegmentedControl
              value={rewardKind}
              onChange={setRewardKind}
              options={[
                { value: 'static', label: 'Static' },
                { value: 'dynamic', label: 'Dynamic' }
              ]}
            />
            <p className="mt-1.5 text-sm font-bold text-ink-faint">
              {rewardKind === 'static'
                ? 'A set price (a pack of gum for 5 bones). A parent hands it over from here.'
                : 'The kid picks how many bones to spend, 1 a minute, and a timer runs (like Video Game Time).'}
            </p>
          </div>
          {rewardKind === 'static' ? (
            <>
              <div>
                <FieldLabel>Paid with</FieldLabel>
                <SegmentedControl
                  value={rewardCurrency}
                  onChange={setRewardCurrency}
                  options={[
                    { value: 'stars', label: '🦴 Bones' },
                    { value: 'coins', label: 'Gems' }
                  ]}
                />
              </div>
              <div>
                <FieldLabel>{rewardCurrency === 'coins' ? 'Cost in gems' : 'Cost in bones'}</FieldLabel>
                <Stepper value={rewardCost} onChange={setRewardCost} min={1} max={999} />
              </div>
            </>
          ) : (
            <div>
              <FieldLabel>Bonus time (minutes)</FieldLabel>
              <Stepper value={rewardBonus} onChange={setRewardBonus} min={0} max={60} />
              <p className="mt-1.5 text-sm font-bold text-ink-faint">Added to every timer — e.g. 3 minutes to get the console going.</p>
            </div>
          )}
          <div>
            <FieldLabel>Icon</FieldLabel>
            <div className="flex flex-wrap gap-2" data-reward-icons>
              {REWARD_ICONS.map((e) => (
                <button
                  key={e ?? 'none'}
                  type="button"
                  aria-pressed={rewardIcon === e}
                  onClick={() => setRewardIcon(e)}
                  className={`pressable h-12 w-12 rounded-full text-2xl ${rewardIcon === e ? 'bg-ember-soft ring-2 ring-ember' : 'bg-paper-deep'}`}
                >
                  {e ?? '⭐'}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-1 flex gap-3">
            {editingReward !== 'new' && editingReward && (
              <BigButton
                variant="danger"
                onClick={() => {
                  rewardMutations.remove.mutate({ id: editingReward.id })
                  setEditingReward(null)
                }}
              >
                Delete
              </BigButton>
            )}
            <div className="flex-1" />
            <BigButton variant="ghost" onClick={() => setEditingReward(null)}>
              Cancel
            </BigButton>
            <BigButton onClick={saveReward} disabled={!rewardTitle.trim()}>
              Save
            </BigButton>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

function WeatherSection() {
  const { data: settings } = useSettings()
  const mutation = useSettingsMutation()
  const search = useCitySearch()
  const [query, setQuery] = useState('')
  if (!settings) return null

  return (
    <div>
      <FieldLabel>Weather</FieldLabel>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        {settings.weather ? (
          <div className="flex items-center gap-3">
            <span className="flex-1 text-lg font-bold">{settings.weather.label}</span>
            <button
              type="button"
              onClick={() => mutation.mutate({ weather: null })}
              className="pressable rounded-full border-2 border-ember-soft px-4 py-1.5 text-sm font-bold text-ember-deep"
            >
              Remove
            </button>
          </div>
        ) : (
          <p className="text-base font-semibold text-ink-soft">Pick a location to show the forecast in the header.</p>
        )}
        <div className="flex gap-2">
          <OskInput value={query} onChange={setQuery} placeholder="Search city…" className="flex-1" />
          <BigButton variant="ghost" onClick={() => search.mutate(query)} disabled={query.trim().length < 2 || search.isPending}>
            Search
          </BigButton>
        </div>
        {search.data && (
          <div className="flex flex-col gap-1.5">
            {search.data.length === 0 && <p className="text-sm font-bold text-ink-faint">No places found</p>}
            {search.data.map((city) => (
              <button
                key={`${city.lat},${city.lon}`}
                type="button"
                onClick={() => {
                  mutation.mutate({ weather: city })
                  search.reset()
                  setQuery('')
                }}
                className="pressable rounded-xl bg-card px-4 py-2.5 text-left text-base font-bold hover:bg-sun-soft"
              >
                {city.label}
              </button>
            ))}
          </div>
        )}
        <div>
          <FieldLabel>Units</FieldLabel>
          <SegmentedControl
            value={settings.temperatureUnit}
            onChange={(temperatureUnit) => mutation.mutate({ temperatureUnit })}
            options={[
              { value: 'f', label: '°F' },
              { value: 'c', label: '°C' }
            ]}
          />
        </div>
      </div>
    </div>
  )
}

function ParentalLockSection() {
  const { data: auth } = useAuthStatus()
  const authMutations = useAuthMutations()
  const [step, setStep] = useState<null | 'new' | 'confirm'>(null)
  const [firstPin, setFirstPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  if (!auth) return null

  return (
    <div>
      <FieldLabel>Parental lock</FieldLabel>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <p className="text-base font-semibold text-ink-soft">
          {auth.pinSet
            ? 'A PIN is required to open settings and manage calendars, people, and sync.'
            : 'Set a PIN so kids can use the calendar but not change settings.'}
        </p>
        <div className="flex gap-3">
          <BigButton
            variant="ghost"
            onClick={() => {
              setError(null)
              setStep('new')
            }}
          >
            {auth.pinSet ? 'Change PIN' : 'Set PIN'}
          </BigButton>
          {auth.pinSet && (
            <BigButton variant="danger" onClick={() => authMutations.setPin.mutate({ pin: null })}>
              Remove PIN
            </BigButton>
          )}
        </div>
      </div>

      <PinDialog
        open={step !== null}
        title={step === 'confirm' ? 'Enter it once more' : 'Choose a PIN (4–8 digits)'}
        error={error}
        onClose={() => setStep(null)}
        onSubmit={(pin) => {
          if (step === 'new') {
            setFirstPin(pin)
            setError(null)
            setStep('confirm')
          } else if (pin === firstPin) {
            authMutations.setPin.mutate({ pin })
            setStep(null)
          } else {
            setError("PINs didn't match — start again")
            setStep('new')
          }
        }}
      />
    </div>
  )
}

function CompanionSection() {
  const { data: settings } = useSettings()
  const mutation = useSettingsMutation()
  const { data: status } = useCompanionStatus()
  const companionMutations = useCompanionMutations()
  // forName (v0.8.224): a calls-only phone's pairing code ("Grandma"), not a family phone's
  const [qr, setQr] = useState<{ url: string; dataUrl: string; forName?: string } | null>(null)
  const [portDraft, setPortDraft] = useState<string | null>(null)
  if (!settings) return null
  const companion = settings.companion

  const pair = async (): Promise<void> => {
    const { url } = await companionMutations.issueToken.mutateAsync(undefined)
    await showQr(url)
  }
  const showQr = async (url: string, forName?: string): Promise<void> => {
    const dataUrl = await QRCode.toDataURL(url, { width: 480, margin: 1 })
    setQr({ url, dataUrl, ...(forName ? { forName } : {}) })
  }
  // the same pairing link at another of this computer's addresses (e.g. Tailscale instead of home Wi-Fi)
  // (each address keeps its own scheme and port: http://ip:port/, or https://<name>.ts.net/)
  const switchTo = (address: string): void => {
    if (!qr) return
    const next = new URL(qr.url)
    const to = new URL(address)
    next.protocol = to.protocol
    next.host = to.host
    void showQr(next.toString(), qr.forName)
  }
  const qrHost = qr ? new URL(qr.url).hostname : null
  const otherAddresses = (status?.urls ?? []).filter((u) => new URL(u).hostname !== qrHost)
  // the secure Tailscale address — the one phone notifications need
  const secure = status?.secure
  const secureUrl = secure?.host && secure.serving ? `https://${secure.host}/` : null
  if (secureUrl && secure?.host !== qrHost) otherAddresses.unshift(secureUrl)

  const draftPort = portDraft === null ? companion.port : Number(portDraft)
  const portValid = Number.isInteger(draftPort) && draftPort >= 1024 && draftPort <= 65535

  return (
    <div>
      <FieldLabel>Companion app</FieldLabel>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <div className="flex items-center gap-3">
          <span className="flex-1 text-base font-semibold text-ink-soft">
            Let phones on your home Wi-Fi edit lists, meals, and chores
          </span>
          <Toggle
            checked={companion.enabled}
            onChange={(enabled) => mutation.mutate({ companion: { ...companion, enabled } })}
            label="Companion app"
          />
        </div>

        {companion.enabled && (
          <>
            <div className="flex items-center gap-3">
              <span className="text-base font-bold text-ink-soft">Port</span>
              <div className="w-28">
                <OskInput
                  value={portDraft ?? String(companion.port)}
                  onChange={(v) => setPortDraft(v.replace(/\D/g, '').slice(0, 5))}
                  placeholder="8420"
                />
              </div>
              {portDraft !== null && draftPort !== companion.port && (
                <BigButton
                  variant="ghost"
                  disabled={!portValid}
                  onClick={() => {
                    mutation.mutate({ companion: { ...companion, port: draftPort } })
                    setPortDraft(null)
                  }}
                >
                  Apply
                </BigButton>
              )}
              <span className="flex-1 text-right text-sm font-semibold text-ink-faint">
                {status?.running
                  ? `Serving${status.urls[0] ? ` at ${status.urls[0]}` : ''}`
                  : (status?.lastError ?? 'Starting…')}
              </span>
            </div>

            <div className="flex gap-3">
              <BigButton onClick={() => void pair()} disabled={!status?.running}>
                Pair a phone
              </BigButton>
              {(status?.pairedCount ?? 0) > 0 && (
                <BigButton variant="danger" onClick={() => companionMutations.unpairAll.mutate(undefined)}>
                  Unpair all devices ({status?.pairedCount})
                </BigButton>
              )}
            </div>
            <p className="text-sm font-semibold text-ink-faint">
              If phones can't connect, allow OpenSkyLight through Windows Firewall (Private networks).
            </p>
            <CallsOnlyPhones running={!!status?.running} onCode={(url, name) => void showQr(url, name)} />
            <AndroidAppCard
              app={status?.androidApp ?? null}
              urls={[...(status?.urls ?? []), ...(secureUrl ? [secureUrl] : [])]}
            />
            <PhoneAppsCard
              apps={status?.phoneApps ?? []}
              urls={[...(status?.urls ?? []), ...(secureUrl ? [secureUrl] : [])]}
            />
            <PhoneNotifications />
          </>
        )}
      </div>

      <Dialog
        open={qr !== null}
        onClose={() => setQr(null)}
        title={qr?.forName ? `Scan from Family Skyview on ${qr.forName}'s phone` : "Scan with the phone's camera"}
      >
        {qr && (
          <div className="flex flex-col items-center gap-3">
            <img src={qr.dataUrl} alt="Pairing QR code" className="h-64 w-64 rounded-xl bg-white p-2" />
            <p className="max-w-sm text-center text-sm font-semibold break-all text-ink-faint">{qr.url}</p>
            {qrHost && (
              <p className="text-sm font-bold text-ink-soft" data-qr-network>
                This code uses {networkLabel(qrHost)}
                {networkLabel(qrHost).startsWith('Tailscale') && ' — works at home and away'}
                {qrHost.endsWith('.ts.net') && ', with phone notifications'}
              </p>
            )}
            {otherAddresses.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2" data-switch-address>
                <span className="text-sm font-semibold text-ink-faint">Wrong network?</span>
                {otherAddresses.map((u) => (
                  <BigButton key={u} variant="ghost" onClick={() => switchTo(u)}>
                    Use {networkLabel(new URL(u).hostname)}
                    <span className="ml-2 text-sm font-semibold opacity-60">{new URL(u).hostname}</span>
                  </BigButton>
                ))}
              </div>
            )}
            {/* phone notifications need https: say how to get it when Tailscale is here but not serving */}
            {secure?.host && !secure.serving && (
              <p className="max-w-sm text-center text-sm font-semibold text-ink-soft" data-secure-hint>
                For phone notifications, set up the secure address once on this PC
                {secure.certs ? '' : ' (and turn on HTTPS certificates in the Tailscale admin console)'}:{' '}
                <code className="font-bold">tailscale serve --bg {status?.port}</code>
              </p>
            )}
            {qr.forName ? (
              <p className="max-w-sm text-center text-sm font-semibold text-ink-soft" data-calls-only-qr>
                Install Family Skyview on {qr.forName}'s phone first (📲 Android app below), open it and tap Scan. This
                code only lets that phone call this tablet and answer its calls: no calendar, chores, lists or chat.
              </p>
            ) : (
              <p className="max-w-sm text-center text-sm font-semibold text-ink-soft">
                Then use the phone browser's “Add to Home Screen” to keep it like an app. Each scan pairs one
                device — close this and pair again for the next phone.
              </p>
            )}
            <BigButton onClick={() => setQr(null)}>Done</BigButton>
          </div>
        )}
      </Dialog>
    </div>
  )
}

/**
 * The Android app (Family Skyview) this tablet hands out: a QR code that downloads it to a phone.
 * Phones that have it update themselves from here when this tablet is newer.
 */
function AndroidAppCard({ app, urls }: { app: { version: string; sizeBytes: number; path: string } | null; urls: string[] }) {
  const [qr, setQr] = useState<{ url: string; dataUrl: string } | null>(null)
  const show = async (base: string): Promise<void> => {
    if (!app) return
    setQr(await downloadQr(app.path, base))
  }
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3" data-android-app={app?.version ?? 'none'}>
      <span className="text-base font-bold text-ink">📲 Android app (Family Skyview)</span>
      {app ? (
        <>
          <span className="text-sm font-semibold text-ink-faint">
            Version {app.version} · {Math.round(app.sizeBytes / 1_000_000)} MB. Phones that have it are offered each
            new version when this tablet updates.
          </span>
          <div className="flex">
            <BigButton onClick={() => void show(urls[0])} disabled={urls.length === 0}>
              Get it on a phone
            </BigButton>
          </div>
        </>
      ) : (
        <span className="text-sm font-semibold text-ink-faint">
          This tablet build doesn't include the Android app. Phones can still use the web app (Pair a phone).
        </span>
      )}
      <DownloadQrDialog qr={qr} urls={urls} onPick={(u) => void show(u)} onClose={() => setQr(null)}>
        <li>Open the link and download Family Skyview.</li>
        <li>Open the download. Android asks once to allow installing apps from the browser: allow it.</li>
        <li>Install, open Family Skyview, then tap <b>Pair a phone</b> here and scan that code from the app.</li>
      </DownloadQrDialog>
    </div>
  )
}

/**
 * v0.8.246: other Android apps this tablet hands out, from the phone-apps folder next to its exe
 * (e.g. Oil Country). One "Get it on a phone" QR each; no pairing involved.
 */
function PhoneAppsCard({
  apps,
  urls
}: {
  apps: { name: string; version: string; sizeBytes: number; path: string }[]
  urls: string[]
}) {
  const [qr, setQr] = useState<{ url: string; dataUrl: string; name: string; path: string } | null>(null)
  if (apps.length === 0) return null
  const show = async (app: { name: string; path: string }, base: string): Promise<void> => {
    setQr({ ...(await downloadQr(app.path, base)), name: app.name, path: app.path })
  }
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3" data-phone-apps={apps.length}>
      <span className="text-base font-bold text-ink">📲 More apps for phones</span>
      {apps.map((a) => (
        <div key={a.path} className="flex items-center gap-3" data-phone-app={a.name}>
          <span className="flex-1 text-sm font-semibold text-ink-soft">
            <b className="text-ink">{a.name}</b> · version {a.version} · {Math.max(1, Math.round(a.sizeBytes / 1_000_000))} MB
          </span>
          <BigButton onClick={() => void show(a, urls[0])} disabled={urls.length === 0}>
            Get it on a phone
          </BigButton>
        </div>
      ))}
      <DownloadQrDialog
        qr={qr}
        urls={urls}
        onPick={(u) => qr && void show(qr, u)}
        onClose={() => setQr(null)}
      >
        <li>Join this home's Wi-Fi, then scan with the phone's camera and open the link.</li>
        <li>Open the download. Android asks once to allow installing apps from the browser: allow it.</li>
        <li>Install, then open {qr?.name ?? 'the app'}.</li>
      </DownloadQrDialog>
    </div>
  )
}

async function downloadQr(path: string, base: string): Promise<{ url: string; dataUrl: string }> {
  const url = new URL(path, base).toString()
  return { url, dataUrl: await QRCode.toDataURL(url, { width: 480, margin: 1 }) }
}

/** The download QR, the link under it, other-network buttons, and numbered steps (children). */
function DownloadQrDialog({
  qr,
  urls,
  onPick,
  onClose,
  children
}: {
  qr: { url: string; dataUrl: string } | null
  urls: string[]
  onPick: (base: string) => void
  onClose: () => void
  children: ReactNode
}) {
  const others = qr ? urls.filter((u) => new URL(u).host !== new URL(qr.url).host) : []
  return (
    <Dialog open={qr !== null} onClose={onClose} title="Scan with the phone's camera">
      {qr && (
        <div className="flex flex-col items-center gap-3" data-android-app-qr>
          <img src={qr.dataUrl} alt="Download QR code" className="h-64 w-64 rounded-xl bg-white p-2" />
          <p className="max-w-sm text-center text-sm font-semibold break-all text-ink-faint">{qr.url}</p>
          {others.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <span className="text-sm font-semibold text-ink-faint">Wrong network?</span>
              {others.map((u) => (
                <BigButton key={u} variant="ghost" onClick={() => onPick(u)}>
                  Use {networkLabel(new URL(u).hostname)}
                </BigButton>
              ))}
            </div>
          )}
          <ol className="max-w-sm list-decimal pl-5 text-sm font-semibold text-ink-soft">{children}</ol>
          <BigButton onClick={onClose}>Done</BigButton>
        </div>
      )}
    </Dialog>
  )
}

/**
 * Which phones get notifications (browser Web Push or the Android app), and whether the Android
 * app's Firebase key is on this tablet. Test sends one phone a "this works" alert.
 */
/**
 * v0.8.224: calls-only phones (the grandparents'). Each gets its own named pairing code: its app
 * then only calls this tablet and answers its calls (the tablet is "Family" there), and sees and
 * changes nothing else. "Unpair all devices" leaves these alone; each has its own Remove.
 */
function CallsOnlyPhones({ running, onCode }: { running: boolean; onCode: (url: string, name: string) => void }) {
  const { data: phones = [] } = useCallsOnlyPhones()
  const { add, remove } = useCallsOnlyMutations()
  const pushToast = useToasts((s) => s.push)
  const [name, setName] = useState('')
  const [removing, setRemoving] = useState<string | null>(null)
  const clean = name.replace(/\s+/g, ' ').trim()
  const make = (): void => {
    if (!clean) return
    add.mutate(clean, {
      onSuccess: (r) => {
        setName('')
        onCode(r.url, clean)
      },
      onError: (e) => pushToast(`📞 ${(e as Error).message}`)
    })
  }
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3" data-calls-only-phones>
      <span className="text-base font-bold text-ink">📞 Calls-only phones</span>
      <p className="-mt-2 text-sm font-semibold text-ink-faint">
        For the grandparents: their phone can call this tablet and answer its calls, nothing else — no calendar,
        chores, lists or chat. Their phone calls this tablet “Family”.
      </p>
      {phones.length > 0 && (
        <ul className="flex flex-col gap-2">
          {phones.map((p) => (
            <li key={p.id} className="flex items-center gap-3 rounded-xl bg-card px-4 py-2.5" data-calls-only-phone={p.id}>
              <span className="text-2xl">📞</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-bold text-ink">{p.name}</span>
                <span className="block truncate text-sm font-semibold text-ink-faint">
                  {p.online
                    ? 'Connected now'
                    : p.lastSeen
                      ? `Last connected ${DateTime.fromISO(p.lastSeen).toRelativeCalendar() ?? 'recently'}`
                      : 'Not connected yet — scan the code with their phone'}
                  {(p.online || p.lastSeen) && !p.canRing ? ' · rings only while its app is open' : ''}
                </span>
              </span>
              {removing === p.id ? (
                <BigButton
                  variant="danger"
                  onClick={() => {
                    setRemoving(null)
                    remove.mutate(p.id, { onError: (e) => pushToast(`📞 ${(e as Error).message}`) })
                  }}
                >
                  Tap again to remove
                </BigButton>
              ) : (
                <BigButton variant="ghost" onClick={() => setRemoving(p.id)}>
                  Remove
                </BigButton>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <OskInput value={name} onChange={(v) => setName(v.slice(0, 40))} placeholder="Their name, e.g. Grandma" />
        </div>
        <BigButton onClick={make} disabled={!running || !clean || add.isPending}>
          Pair a calls-only phone
        </BigButton>
      </div>
    </div>
  )
}

function PhoneNotifications() {
  const { data: status } = useNotifyStatus()
  const { data: people = [] } = usePeople()
  const { test, remove } = useNotifyMutations()
  const pushToast = useToasts((s) => s.push)
  const [removing, setRemoving] = useState<string | null>(null)
  if (!status) return null
  const { fcm, phones } = status
  const personName = (id: string | null): string | null => people.find((p) => p.id === id)?.name ?? null
  const android = phones.filter((p) => p.kind === 'fcm').length
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3" data-phone-notifications>
      <span className="text-base font-bold text-ink">🔔 Phone notifications</span>

      <div className="flex flex-col gap-1 rounded-xl bg-card px-4 py-3" data-fcm-state={fcm.state}>
        <span className="text-base font-bold text-ink-soft">
          🤖 Android app (Family Skyview):{' '}
          {fcm.state === 'ready' ? (
            <span className="text-ink">✅ ready</span>
          ) : fcm.state === 'invalid' ? (
            <span className="text-ember-deep">⚠️ the key file can't be used</span>
          ) : (
            <span className="text-ink-faint">not set up yet</span>
          )}
        </span>
        {fcm.state === 'ready' && (
          <span className="text-sm font-semibold text-ink-faint">
            Firebase project {fcm.projectId}
            {android === 0 ? ' · no Android phones signed up yet' : ''}
          </span>
        )}
        {fcm.state === 'invalid' && <span className="text-sm font-semibold text-ember-deep">{fcm.error}</span>}
        {fcm.state !== 'ready' && (
          <span className="text-sm font-semibold text-ink-faint">
            Put the Firebase key file here: <code className="font-bold break-all">{fcm.keyPath}</code> (steps in
            docs/ANDROID-FIREBASE.md). Phones using the browser app don't need it.
          </span>
        )}
      </div>

      {phones.length === 0 ? (
        <p className="text-sm font-semibold text-ink-faint">
          No phones get notifications yet — turn them on in the phone app's 📱 menu.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {phones.map((ph) => {
            const owner = personName(ph.personId)
            const on = PUSH_KINDS.filter((k) => ph.prefs[k])
            return (
              <li key={ph.id} className="flex items-center gap-3 rounded-xl bg-card px-4 py-2.5" data-phone-row={ph.kind}>
                <span className="text-2xl" title={ph.kind === 'fcm' ? 'Android app' : 'Browser'}>
                  {ph.kind === 'fcm' ? '🤖' : '🌐'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-bold text-ink">
                    {ph.deviceName || (owner ? `${owner}'s phone` : 'A phone')}
                  </span>
                  <span className="block truncate text-sm font-semibold text-ink-faint">
                    {ph.kind === 'fcm' ? 'Android app' : 'Browser'}
                    {owner && ph.deviceName ? ` · ${owner}` : ''} ·{' '}
                    {on.length === 0 ? 'every alert off' : on.map((k) => PUSH_LABELS[k].split(' ')[0]).join(' ')}
                  </span>
                </span>
                <BigButton
                  variant="ghost"
                  disabled={test.isPending || (ph.kind === 'fcm' && fcm.state !== 'ready')}
                  onClick={() =>
                    test.mutate(ph.id, {
                      onSuccess: (r) => pushToast(r.delivered ? '🔔 Test sent' : "🔔 Couldn't reach that phone"),
                      onError: (e) => pushToast(`🔔 ${(e as Error).message}`)
                    })
                  }
                >
                  Test
                </BigButton>
                {removing === ph.id ? (
                  <BigButton
                    variant="danger"
                    onClick={() => remove.mutate(ph.id, { onSettled: () => setRemoving(null) })}
                  >
                    Remove?
                  </BigButton>
                ) : (
                  <BigButton variant="ghost" onClick={() => setRemoving(ph.id)}>
                    ✕
                  </BigButton>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** Which network an address belongs to: Tailscale hands out 100.64.0.0/10. */
function networkLabel(host: string): string {
  if (host.endsWith('.ts.net')) return 'Tailscale (https)'
  const [a, b] = host.split('.').map(Number)
  if (a === 100 && b >= 64 && b <= 127) return 'Tailscale'
  if (a === 10 || a === 192 || (a === 172 && b >= 16 && b <= 31)) return 'home Wi-Fi'
  return host
}

function minutesToHhMm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

function hhMmToMinutes(s: string): number {
  const [h, m] = s.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** "06:45" → "6:45 am" */
function formatWake(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

function ScreensaverSection() {
  const { data: settings } = useSettings()
  const mutation = useSettingsMutation()
  if (!settings) return null
  const ss = settings.screensaver

  const pickFolder = async (): Promise<void> => {
    await ipcInvoke('screensaver:pickFolder', undefined)
    // folder is stored main-side; refresh settings
    mutation.mutate({})
  }

  return (
    <div>
      <FieldLabel>Photo screensaver</FieldLabel>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate text-base font-bold text-ink-soft">
            {ss.folder ?? 'No photo folder chosen'}
          </span>
          <button
            type="button"
            onClick={() => void pickFolder()}
            className="pressable rounded-full border-2 border-line bg-card px-4 py-1.5 text-sm font-bold text-ink-soft"
          >
            Choose folder
          </button>
        </div>
        <div className="flex items-end gap-6">
          <div>
            <FieldLabel>Starts after (minutes idle)</FieldLabel>
            <Stepper
              value={ss.idleMinutes}
              min={1}
              max={120}
              onChange={(idleMinutes) => mutation.mutate({ screensaver: { ...ss, idleMinutes } })}
            />
          </div>
          <div className="flex-1" />
          <BigButton
            variant="ghost"
            disabled={!ss.folder}
            onClick={() => void ipcInvoke('kiosk:previewScreensaver', undefined)}
          >
            Preview
          </BigButton>
        </div>
        {/* v0.8.198: the morning summary on demand (it shows by itself from wake-up time until 9:00);
            hidden while the summaries are off (v0.8.222, SUMMARIES_ON) */}
        {SUMMARIES_ON && (
          <>
            <div className="flex items-center gap-4 border-t border-line/60 pt-3">
              <span className="min-w-0 flex-1 text-base font-bold text-ink-soft">
                Morning summary: shows by itself from {settings.sleep.enabled ? formatWake(settings.sleep.end) : '6:00 am'} until 9:00 am
              </span>
              <BigButton variant="ghost" onClick={showMorningSummaryNow}>
                Show morning summary
              </BigButton>
            </div>
            {/* v0.8.213: the 2 hours before the sleep screen (7 to 9 pm with sleep off) */}
            <div className="flex items-center gap-4">
              <span className="min-w-0 flex-1 text-base font-bold text-ink-soft">
                Evening summary: shows by itself from{' '}
                {settings.sleep.enabled
                  ? `${formatWake(minutesToHhMm((hhMmToMinutes(settings.sleep.start) + 1440 - 120) % 1440))} until ${formatWake(settings.sleep.start)}`
                  : '7:00 pm until 9:00 pm'}
              </span>
              <BigButton variant="ghost" onClick={() => showSummaryNow('pm')}>
                Show evening summary
              </BigButton>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function SleepSection() {
  const { data: settings } = useSettings()
  const mutation = useSettingsMutation()
  if (!settings) return null
  const sleep = settings.sleep
  return (
    <div>
      <FieldLabel>Sleep schedule</FieldLabel>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <div className="flex items-center gap-3">
          <span className="flex-1 text-base font-semibold text-ink-soft">
            Turn the screen dark overnight; tap to wake.
          </span>
          <Toggle checked={sleep.enabled} onChange={(enabled) => mutation.mutate({ sleep: { ...sleep, enabled } })} label="Sleep mode" />
        </div>
        {sleep.enabled && (
          <div className="grid grid-cols-2 gap-4">
            <TimeField
              label="Sleep at"
              minutes={hhMmToMinutes(sleep.start)}
              timeFormat={settings.timeFormat}
              onChange={(m) => mutation.mutate({ sleep: { ...sleep, start: minutesToHhMm(m) } })}
            />
            <TimeField
              label="Wake at"
              minutes={hhMmToMinutes(sleep.end)}
              timeFormat={settings.timeFormat}
              onChange={(m) => mutation.mutate({ sleep: { ...sleep, end: minutesToHhMm(m) } })}
            />
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Bin day (v0.8.204): the waste-collection calendar link (easier to paste from the phone: Chores →
 * ⚙ Manage → Bin day), the next pickups it gives, the reminder time and the coins for taking them out.
 */
function BinsSection() {
  const { data: settings } = useSettings()
  const mutation = useSettingsMutation()
  const { data: status } = useBinStatus()
  const bins = useBinMutations()
  const [link, setLink] = useState<string | null>(null)
  if (!settings) return null
  const cfg = settings.bins ?? DEFAULT_SETTINGS.bins
  const editing = link !== null
  return (
    <div data-bins-settings>
      <FieldLabel>Bin day</FieldLabel>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        {editing ? (
          <div className="flex flex-col gap-2">
            <OskInput value={link} onChange={setLink} placeholder="https://… .ics (the city's collection calendar)" autoFocus />
            <div className="flex gap-2">
              <BigButton variant="ghost" onClick={() => setLink(null)}>
                Cancel
              </BigButton>
              <BigButton onClick={() => bins.setUrl.mutate({ url: link.trim() || null }, { onSuccess: () => setLink(null) })}>
                {bins.setUrl.isPending ? 'Checking…' : 'Save link'}
              </BigButton>
            </div>
            {bins.setUrl.error && <span className="text-base font-bold text-ember-deep">{bins.setUrl.error.message}</span>}
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <span className="min-w-0 flex-1 text-base font-semibold text-ink-soft">
              {cfg.url ? 'Pickups come from the collection calendar link.' : 'Add the city’s collection calendar link (or paste it from the phone: Chores → ⚙ Manage → Bin day).'}
            </span>
            <button
              type="button"
              onClick={() => setLink(cfg.url ?? '')}
              className="pressable rounded-full border-2 border-line bg-card px-4 py-1.5 text-sm font-bold text-ink-soft"
            >
              {cfg.url ? 'Change link' : 'Add link'}
            </button>
            {cfg.url && (
              <button
                type="button"
                onClick={() => bins.refresh.mutate(undefined)}
                className="pressable rounded-full border-2 border-line bg-card px-4 py-1.5 text-sm font-bold text-ink-soft"
              >
                {bins.refresh.isPending ? 'Checking…' : 'Check now'}
              </button>
            )}
          </div>
        )}
        {status?.error && <span className="text-base font-bold text-ember-deep">Couldn’t read it: {status.error}</span>}
        {status && status.upcoming.length > 0 && (
          <div className="flex flex-col gap-1.5" data-bins-upcoming>
            {status.upcoming.map((p) => (
              <div key={p.date} className="flex items-center gap-3">
                <span className="w-32 shrink-0 text-base font-extrabold text-ink-soft">{DateTime.fromISO(p.date).toFormat('ccc, LLL d')}</span>
                <span className="flex gap-1.5">
                  {p.kinds.map((k) => (
                    <BinBadge key={k} kind={k} size={30} />
                  ))}
                </span>
                <span className="min-w-0 flex-1 truncate text-base font-bold">{p.title}</span>
              </div>
            ))}
          </div>
        )}
        <div className="grid grid-cols-2 items-end gap-4">
          <TimeField
            label="Remind the evening before at"
            minutes={hhMmToMinutes(cfg.remindAt)}
            timeFormat={settings.timeFormat}
            onChange={(m) => mutation.mutate({ bins: { ...cfg, remindAt: minutesToHhMm(m) } })}
          />
          <div>
            <FieldLabel>Gems for taking them out</FieldLabel>
            <Stepper value={cfg.coins} min={0} max={20} onChange={(coins) => mutation.mutate({ bins: { ...cfg, coins } })} />
          </div>
        </div>
        <span className="text-sm font-semibold text-ink-faint">
          The reminder stays on Home, AM, PM and the screensaver until someone taps who took the bins out. No sound.
        </span>
      </div>
    </div>
  )
}

/** AM / PM tabs (v0.8.200): weekday switching, and when PM takes over. Routines are set up on the phone. */
function RoutinesSection() {
  const { data: settings } = useSettings()
  const mutation = useSettingsMutation()
  if (!settings) return null
  const routines = settings.routines ?? DEFAULT_SETTINGS.routines
  return (
    <div data-routines-settings>
      <FieldLabel>Kids' routines (AM / PM)</FieldLabel>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <div className="flex items-center gap-3">
          <span className="flex-1 text-base font-semibold text-ink-soft">
            On weekdays, open AM the first time the screen wakes in the morning, and switch to PM in the evening.
          </span>
          <Toggle
            checked={routines.autoSwitch}
            onChange={(autoSwitch) => mutation.mutate({ routines: { ...routines, autoSwitch } })}
            label="Switch to AM and PM by itself"
          />
        </div>
        {routines.autoSwitch && (
          <div className="grid grid-cols-2 gap-4">
            <TimeField
              label="Switch to PM at"
              minutes={hhMmToMinutes(routines.pmAt)}
              timeFormat={settings.timeFormat}
              onChange={(m) => mutation.mutate({ routines: { ...routines, pmAt: minutesToHhMm(m) } })}
            />
          </div>
        )}
        <span className="text-sm font-semibold text-ink-faint">Each kid's steps and gems are set up in Family Skyview: Chores → ⚙ Manage → Routines.</span>
      </div>
    </div>
  )
}

/** "today 3:02 am", "Mon 3:02 am", "Oct 12, 3:02 am" */
function backupWhen(iso: string): string {
  const t = DateTime.fromISO(iso).setZone(ZONE)
  const days = Math.round(DateTime.now().setZone(ZONE).startOf('day').diff(t.startOf('day'), 'days').days)
  const time = t.toFormat('h:mm a').toLowerCase()
  if (days === 0) return `today ${time}`
  if (days === 1) return `yesterday ${time}`
  return days < 7 ? `${t.toFormat('ccc')} ${time}` : `${t.toFormat('LLL d')}, ${time}`
}

function BackupSection() {
  const { data: status } = useBackupStatus()
  const backup = useBackupMutations()
  const [confirming, setConfirming] = useState<string | null>(null)
  if (!status) return null
  const problem = status.lastError ?? status.folderError ?? (status.stale ? 'No backup in the last few days.' : null)
  return (
    <div>
      <FieldLabel>Backups</FieldLabel>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <div className="flex items-center gap-3">
          <span className="flex-1 text-base font-semibold text-ink-soft">
            {status.lastAt ? `Last backup ${backupWhen(status.lastAt)}` : 'No backup yet'}
            <span className="block text-sm text-ink-faint">
              Family, chores, game time, lists, meals and settings — every night. Google events come back from Google.
            </span>
          </span>
          <BigButton variant="ghost" disabled={backup.backupNow.isPending} onClick={() => backup.backupNow.mutate(undefined)}>
            {backup.backupNow.isPending ? 'Backing up…' : 'Back up now'}
          </BigButton>
        </div>
        {problem && (
          <p role="alert" className="rounded-xl bg-ember/15 px-3 py-2 text-sm font-bold text-ember-deep">
            ⚠ {problem}
          </p>
        )}

        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 text-sm font-bold text-ink-soft">
            Extra copy: <span className="break-all">{status.folder ?? 'none (copies stay on this tablet)'}</span>
            <span className="block font-semibold text-ink-faint">A USB stick or network folder keeps them safe if the tablet dies.</span>
          </span>
          {status.folder && (
            <button
              type="button"
              onClick={() => backup.clearFolder.mutate(undefined)}
              className="pressable rounded-full px-3 py-1.5 text-sm font-bold text-ink-faint"
            >
              Remove
            </button>
          )}
          <button
            type="button"
            onClick={() => backup.pickFolder.mutate(undefined)}
            className="pressable shrink-0 rounded-full border-2 border-line bg-card px-4 py-1.5 text-sm font-bold text-ink-soft"
          >
            Choose folder
          </button>
        </div>

        {status.backups.length > 0 && (
          <div>
            <FieldLabel>Restore</FieldLabel>
            <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
              {status.backups.map((b) => (
                <div key={b.name} className="flex items-center gap-3 rounded-xl bg-card px-3 py-2">
                  <span className="min-w-0 flex-1 text-base font-bold text-ink-soft">
                    {backupWhen(b.takenAt)}
                    {b.beforeRestore && <span className="ml-2 text-sm text-ink-faint">(saved before a restore)</span>}
                  </span>
                  <span className="text-sm text-ink-faint tabular-nums">{b.sizeKb} KB</span>
                  {confirming === b.name ? (
                    <button
                      type="button"
                      onClick={() => backup.restore.mutate({ name: b.name })}
                      className="pressable rounded-full bg-ember px-4 py-1.5 text-sm font-extrabold text-white"
                    >
                      Tap again — app restarts
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirming(b.name)}
                      className="pressable rounded-full border-2 border-line px-4 py-1.5 text-sm font-bold text-ink-soft"
                    >
                      Restore
                    </button>
                  )}
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs font-semibold text-ink-faint">
              Restoring replaces everything with that day's copy (today's data is saved first, as "saved before a restore").
              If the app won't open: close it, then copy a backup from{' '}
              {String.raw`%APPDATA%\OpenSkyLight\backups`} over {String.raw`%APPDATA%\OpenSkyLight\openskylight.db`}.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

function TextSizeStepper({ value, onChange, label }: { value: number; onChange: (pct: number) => void; label: string }) {
  return (
    <div className="flex shrink-0 items-center rounded-2xl bg-paper-deep p-1">
      <button
        type="button"
        aria-label={`Smaller text: ${label}`}
        disabled={value <= TEXT_SIZE_MIN}
        onClick={() => onChange(stepTextSize(value, -1))}
        className="pressable flex h-11 w-12 items-center justify-center rounded-xl text-base font-extrabold text-ink-soft disabled:opacity-30"
      >
        A−
      </button>
      <span className="min-w-16 text-center text-base font-bold tabular-nums">{value}%</span>
      <button
        type="button"
        aria-label={`Larger text: ${label}`}
        disabled={value >= TEXT_SIZE_MAX}
        onClick={() => onChange(stepTextSize(value, 1))}
        className="pressable flex h-11 w-12 items-center justify-center rounded-xl text-xl font-extrabold text-ink-soft disabled:opacity-30"
      >
        A+
      </button>
    </div>
  )
}

const TEXT_SIZE_TABS: { view: CalendarViewKind; label: string }[] = [
  { view: 'home', label: 'Home' },
  { view: 'am', label: 'AM' },
  { view: 'pm', label: 'PM' },
  { view: 'day', label: 'Day' },
  { view: 'week', label: 'Week' },
  { view: 'month', label: 'Month' },
  { view: 'agenda', label: 'Agenda' },
  { view: 'chores', label: 'Chores' },
  { view: 'chats', label: 'Chat' },
  { view: 'shop', label: 'Shop' },
  { view: 'lists', label: 'Lists' }
]

function TextSizeSection() {
  const { data: settings } = useSettings()
  const mutation = useSettingsMutation()
  if (!settings) return null
  const sizes = settings.textSize ?? DEFAULT_SETTINGS.textSize
  return (
    <div>
      <FieldLabel>Text size</FieldLabel>
      <div className="flex items-center gap-3 rounded-2xl bg-panel p-4">
        <span className="flex-1 text-base font-semibold text-ink-soft">Everything (header included)</span>
        <TextSizeStepper
          label="everything"
          value={sizes.global}
          onChange={(global) => mutation.mutate({ textSize: { ...sizes, global } })}
        />
      </div>
      <div className="mt-2 flex flex-col gap-1 rounded-2xl bg-panel p-4">
        {TEXT_SIZE_TABS.map(({ view, label }) => {
          const overridden = sizes.tabs[view] !== undefined
          return (
            <div key={view} className="flex items-center gap-3">
              <span className="flex-1 text-base font-semibold text-ink-soft">
                {label}
                {!overridden && <span className="ml-2 text-sm text-ink-faint">same as everything</span>}
              </span>
              {overridden && (
                <button
                  type="button"
                  onClick={() => mutation.mutate({ textSize: withTabTextSize(sizes, view, sizes.global) })}
                  className="pressable rounded-xl px-3 py-2 text-sm font-bold text-ink-faint"
                >
                  Reset
                </button>
              )}
              <TextSizeStepper
                label={label}
                value={tabTextSize(sizes, view)}
                onChange={(pct) => mutation.mutate({ textSize: withTabTextSize(sizes, view, pct) })}
              />
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex items-center gap-3 rounded-2xl bg-panel p-4">
        <span className="flex-1 text-base font-semibold text-ink-soft">
          Week meals
          <span className="ml-2 text-sm text-ink-faint">meals under each day, relative to Week</span>
        </span>
        {(sizes.weekMeals ?? 100) !== 100 && (
          <button
            type="button"
            onClick={() => mutation.mutate({ textSize: { ...sizes, weekMeals: undefined } })}
            className="pressable rounded-xl px-3 py-2 text-sm font-bold text-ink-faint"
          >
            Reset
          </button>
        )}
        <TextSizeStepper
          label="Week meals"
          value={sizes.weekMeals ?? 100}
          onChange={(pct) => mutation.mutate({ textSize: { ...sizes, weekMeals: pct === 100 ? undefined : pct } })}
        />
      </div>
      <p className="mt-2 text-sm font-semibold text-ink-faint">
        Home tiles can be sized one by one too: tap the pencil on Home, then A− / A+ on a tile.
      </p>
    </div>
  )
}

function GeneralTab() {
  const { data: settings } = useSettings()
  const mutation = useSettingsMutation()
  if (!settings) return null
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <div>
        <FieldLabel>Appearance</FieldLabel>
        <SegmentedControl
          value={settings.theme}
          onChange={(theme) => mutation.mutate({ theme })}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'auto', label: 'Sunset to sunrise' }
          ]}
        />
        {settings.theme === 'auto' && (
          <p className="mt-2 text-sm font-semibold text-ink-faint">
            {settings.weather
              ? `Sun times computed for ${settings.weather.label}.`
              : 'No location set — using 7:00 pm to 7:00 am. Pick a weather location below for real sun times.'}
          </p>
        )}
      </div>
      <TextSizeSection />
      <WeatherSection />
      <ClothingSection />
      <ScreensaverSection />
      <SpotifySection />
      <SleepSection />
      <RoutinesSection />
      <BinsSection />
      <CountdownsSection />
      <BackupSection />
      <ParentalLockSection />
      <CompanionSection />
      <div>
        <FieldLabel>Default screen</FieldLabel>
        <SegmentedControl
          value={settings.defaultView === 'home' ? 'home' : 'week'}
          onChange={(defaultView) => mutation.mutate({ defaultView })}
          options={[
            { value: 'home', label: 'Home' },
            { value: 'week', label: 'Week' }
          ]}
        />
      </div>
      <div>
        <FieldLabel>Week starts on</FieldLabel>
        <SegmentedControl
          value={String(settings.weekStartsOn) as '0' | '1'}
          onChange={(v) => mutation.mutate({ weekStartsOn: Number(v) as 0 | 1 })}
          options={[
            { value: '0', label: 'Sunday' },
            { value: '1', label: 'Monday' }
          ]}
        />
      </div>
      <div>
        <FieldLabel>Week view</FieldLabel>
        <SegmentedControl
          value={settings.weekViewStart}
          onChange={(weekViewStart) => mutation.mutate({ weekViewStart })}
          options={[
            { value: 'rolling', label: 'Rolling (starts today)' },
            { value: 'fixed', label: 'Fixed start day' }
          ]}
        />
      </div>
      <div>
        <FieldLabel>Time format</FieldLabel>
        <SegmentedControl
          value={settings.timeFormat}
          onChange={(timeFormat) => mutation.mutate({ timeFormat })}
          options={[
            { value: '12h', label: '12-hour' },
            { value: '24h', label: '24-hour' }
          ]}
        />
      </div>
      <div className="flex items-center gap-3 rounded-2xl bg-panel p-4">
        <span className="flex-1 text-base font-semibold text-ink-soft">
          Launch OpenSkyLight when the computer starts (installed app only)
        </span>
        <Toggle
          checked={settings.launchOnStartup}
          onChange={(launchOnStartup) => mutation.mutate({ launchOnStartup })}
          label="Launch on startup"
        />
      </div>
    </div>
  )
}
