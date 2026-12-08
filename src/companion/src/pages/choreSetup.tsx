import { useState, type ReactNode } from 'react'
import { DateTime } from 'luxon'
import type { ChecklistDto, ChoreDto, ChoreMode, Currency, PersonDto, RewardDto, RewardKind } from '@shared/types'
import { REWARD_ICONS } from '@shared/rewardIcons'
import { useChecklistMutations, useChecklists, useChoreMutations, useChores, useRewardMutations, useRewards, useVideoGamesStars } from '../api/hooks'
import { formatDollars } from '@shared/money'
import { Card, CurrencyIcon, EmptyNote, GemIcon, GhostButton, PersonAvatar, PrimaryButton, StarIcon, TextInput, textOn } from '../components/ui'
import { anchorOnSave, defaultAssignees, scheduleOf, toRecurrence, type ScheduleKind } from '@shared/choreSchedule'
import { describeRecurrence } from '@shared/recurrence/build'
import { useBackHandler } from '../lib/backButton'

/*
 * The chore, checklist and reward editors and the lists that open them: everything behind the Chores tab's
 * full-screen Set up page (and the "+ Add" sheet's "A regular chore").
 */

export const STEP_BUTTON =
  'pressable flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-paper-deep text-2xl font-extrabold text-ink-soft disabled:opacity-30'

/** A bottom sheet over a dimmed page; tapping outside it closes it. */
export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  // Android back closes the sheet (not the app)
  useBackHandler(true, onClose)
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={onClose} data-no-swipe>
      <div
        className="max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl bg-card p-5"
        style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}

const WEEKDAY_SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** A row of mutually exclusive choices. */
export function Segmented<T extends string>({
  value,
  options,
  onChange
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="flex overflow-hidden rounded-xl bg-paper-deep">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-11 flex-1 px-2 text-sm font-extrabold ${value === o.value ? 'bg-card shadow-card' : 'text-ink-soft'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <div className="mb-1.5 text-sm font-extrabold text-ink-soft">{children}</div>
}

/** "Repeats": every day / chosen weekdays / one time. */
function ScheduleField({
  schedule,
  weekdays,
  onSchedule,
  onWeekdays
}: {
  schedule: ScheduleKind
  weekdays: number[]
  onSchedule: (s: ScheduleKind) => void
  onWeekdays: (d: number[]) => void
}) {
  return (
    <div>
      <FieldLabel>Repeats</FieldLabel>
      <Segmented
        value={schedule}
        onChange={onSchedule}
        options={[
          { value: 'daily', label: 'Every day' },
          { value: 'weekly', label: 'Weekly' },
          { value: 'once', label: 'One time' }
        ]}
      />
      {schedule === 'weekly' && (
        <div className="mt-2 flex justify-between">
          {WEEKDAY_SHORT.map((label, i) => {
            const on = weekdays.includes(i)
            return (
              <button
                key={i}
                type="button"
                aria-pressed={on}
                aria-label={WEEKDAY_NAMES[i]}
                onClick={() => onWeekdays(on ? weekdays.filter((d) => d !== i) : [...weekdays, i])}
                className={`pressable flex h-10 w-10 items-center justify-center rounded-full text-base font-extrabold ${
                  on ? 'bg-ember text-white' : 'bg-paper-deep text-ink-soft'
                }`}
              >
                {label}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Toggle family members in or out. */
function PeoplePicker({
  people,
  selected,
  onChange
}: {
  people: PersonDto[]
  selected: string[]
  onChange: (ids: string[]) => void
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {people.map((p) => {
        const on = selected.includes(p.id)
        return (
          <button
            key={p.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((id) => id !== p.id) : [...selected, p.id])}
            className={`pressable flex items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-sm font-extrabold ${
              on ? '' : 'bg-paper-deep text-ink-soft'
            }`}
            style={on ? { backgroundColor: p.color, color: textOn(p.color) } : undefined}
          >
            <PersonAvatar name={p.name} color={p.color} size="sm" />
            {p.name}
          </button>
        )
      })}
    </div>
  )
}

/** Delete needs a second tap, so a stray thumb can't lose a chore. */
function DeleteButton({ onDelete }: { onDelete: () => void }) {
  const [armed, setArmed] = useState(false)
  return (
    <button
      type="button"
      onClick={() => (armed ? onDelete() : setArmed(true))}
      className={`pressable min-h-11 rounded-xl px-4 text-base font-extrabold ${
        armed ? 'bg-ember-deep text-white' : 'bg-paper-deep text-ember-deep'
      }`}
    >
      {armed ? 'Tap again to delete' : 'Delete'}
    </button>
  )
}

/** Add or edit a chore: the same fields as the kiosk's chore editor. */
export function ChoreSheet({ chore, people, onClose }: { chore: ChoreDto | 'new'; people: PersonDto[]; onClose: () => void }) {
  const mutations = useChoreMutations()
  const isNew = chore === 'new'
  const today = DateTime.now()
  // rrule weekdays: 0 = Monday; luxon: 1 = Monday. A new weekly chore starts on today's.
  const todayWeekday = today.weekday - 1
  const [title, setTitle] = useState(isNew ? '' : chore.title)
  const [stars, setStars] = useState(isNew ? 1 : chore.starsValue)
  const [coins, setCoins] = useState(isNew ? 0 : chore.coinsValue)
  // real money a tick pays (OPE-29), in 25¢ steps
  const [cents, setCents] = useState(isNew ? 0 : chore.dollarsCents)
  const [mode, setMode] = useState<ChoreMode>(isNew ? 'anyone' : chore.mode)
  const [assignees, setAssignees] = useState<string[]>(
    !isNew && chore.mode !== 'anyone' ? chore.assignees : defaultAssignees(people)
  )
  const [schedule, setSchedule] = useState<ScheduleKind>(isNew ? 'daily' : scheduleOf(chore.recurrence))
  const [weekdays, setWeekdays] = useState<number[]>(isNew ? [todayWeekday] : (chore.recurrence?.byWeekdays ?? [todayWeekday]))
  const [routine, setRoutine] = useState<'any' | 'morning' | 'evening'>(isNew ? 'any' : (chore.routine ?? 'any'))
  const [times, setTimes] = useState(isNew ? 1 : (chore.times ?? 1))
  const [noLimit, setNoLimit] = useState(!isNew && chore.times === null)
  const valid = title.trim() !== '' && (mode === 'anyone' || assignees.length > 0)
  const busy = mutations.create.isPending || mutations.update.isPending || mutations.remove.isPending
  const error = mutations.create.error ?? mutations.update.error ?? mutations.remove.error

  const save = (): void => {
    if (!valid) return
    const common = {
      title: title.trim(),
      starsValue: stars,
      coinsValue: coins,
      dollarsCents: mode === 'videogames' ? 0 : cents,
      recurrence: toRecurrence(schedule, weekdays),
      routine: routine === 'any' ? null : routine,
      mode,
      ...(mode !== 'anyone' ? { assignees } : {}),
      // only weekly and one-time chores can be done more than once on their day
      times: schedule === 'daily' ? 1 : noLimit ? null : times
    }
    if (isNew) {
      mutations.create.mutate({ ...common, anchorDate: today.toISODate()! }, { onSuccess: onClose })
    } else {
      const anchorDate = anchorOnSave(chore.recurrence, schedule, today.toISODate()!)
      mutations.update.mutate({ id: chore.id, ...common, ...(anchorDate ? { anchorDate } : {}) }, { onSuccess: onClose })
    }
  }

  return (
    <Sheet onClose={onClose}>
      <h2 className="mb-3 font-display text-xl font-semibold">{isNew ? 'New chore' : 'Edit chore'}</h2>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <TextInput value={title} onChange={setTitle} placeholder="Chore (e.g. Feed the dog)" autoFocus={isNew} />
        <div>
          <FieldLabel>Who does it</FieldLabel>
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              // "Everyone" is no longer offered for new chores; an existing one keeps it so it isn't changed by accident
              { value: 'anyone', label: 'Whoever' },
              ...(!isNew && chore.mode === 'each' ? [{ value: 'each' as const, label: 'Everyone' }] : []),
              { value: 'videogames', label: '⭐ Video Games' }
            ]}
          />
          {mode !== 'anyone' && (
            <div className="mt-2">
              <PeoplePicker people={people} selected={assignees} onChange={setAssignees} />
            </div>
          )}
        </div>
        {mode === 'videogames' && <VideoGamesNote />}
        <div className="flex flex-wrap items-end gap-4">
          <div className={mode === 'videogames' ? 'hidden' : ''} data-chore-coins>
            <FieldLabel>Gems</FieldLabel>
            <div className="flex items-center gap-1.5">
              <button type="button" aria-label="Fewer gems" onClick={() => setCoins((n) => Math.max(0, n - 1))} className={STEP_BUTTON}>
                −
              </button>
              <span className="min-w-11 text-center text-base font-extrabold tabular-nums">
                <GemIcon /> {coins}
              </span>
              <button type="button" aria-label="More gems" onClick={() => setCoins((n) => Math.min(20, n + 1))} className={STEP_BUTTON}>
                +
              </button>
            </div>
          </div>
          <div className={mode === 'videogames' ? 'hidden' : ''} data-chore-dollars>
            <FieldLabel>Dollars</FieldLabel>
            <div className="flex items-center gap-1.5">
              <button type="button" aria-label="25 cents less" onClick={() => setCents((n) => Math.max(0, n - 25))} className={STEP_BUTTON}>
                −
              </button>
              <span className="min-w-16 text-center text-base font-extrabold tabular-nums text-money">{formatDollars(cents)}</span>
              <button type="button" aria-label="25 cents more" onClick={() => setCents((n) => Math.min(2000, n + 25))} className={STEP_BUTTON}>
                +
              </button>
            </div>
          </div>
          <div className={`order-first ${mode === 'videogames' ? 'hidden' : ''}`}>
            <FieldLabel>Stars</FieldLabel>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Fewer stars"
                onClick={() => setStars((n) => Math.max(0, n - 1))}
                className={STEP_BUTTON}
              >
                −
              </button>
              <span className="min-w-11 text-center text-base font-extrabold tabular-nums"><StarIcon /> {stars}</span>
              <button
                type="button"
                aria-label="More stars"
                onClick={() => setStars((n) => Math.min(20, n + 1))}
                className={STEP_BUTTON}
              >
                +
              </button>
            </div>
          </div>
          <div className="min-w-0 basis-full">
            <FieldLabel>Time of day</FieldLabel>
            <Segmented
              value={routine}
              onChange={setRoutine}
              options={[
                { value: 'any', label: 'Any' },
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
            <div className="flex items-center gap-3">
              {!noLimit && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Fewer times"
                    onClick={() => setTimes((n) => Math.max(1, n - 1))}
                    className={STEP_BUTTON}
                  >
                    −
                  </button>
                  <span className="min-w-11 text-center text-base font-extrabold tabular-nums" data-times>
                    {times}×
                  </span>
                  <button
                    type="button"
                    aria-label="More times"
                    onClick={() => setTimes((n) => Math.min(10, n + 1))}
                    className={STEP_BUTTON}
                  >
                    +
                  </button>
                </div>
              )}
              <button
                type="button"
                aria-pressed={noLimit}
                onClick={() => setNoLimit(!noLimit)}
                className={`pressable min-h-10 rounded-full px-4 text-sm font-extrabold ${
                  noLimit ? 'bg-ember text-white' : 'bg-paper-deep text-ink-soft'
                }`}
              >
                No limit
              </button>
            </div>
          </div>
        )}
        {error && <p className="text-sm font-bold text-ember-deep">{error.message}</p>}
        <div className="flex gap-2 [&>*]:flex-1">
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton type="submit" disabled={!valid || busy}>
            {isNew ? 'Add chore' : 'Save'}
          </PrimaryButton>
        </div>
        {!isNew && (
          <div className="flex gap-2 [&>*]:flex-1">
            <GhostButton onClick={() => mutations.update.mutate({ id: chore.id, active: !chore.active }, { onSuccess: onClose })}>
              {chore.active ? 'Pause' : 'Resume'}
            </GhostButton>
            <DeleteButton onDelete={() => mutations.remove.mutate({ id: chore.id }, { onSuccess: onClose })} />
          </div>
        )}
      </form>
    </Sheet>
  )
}

/** Add or edit a checklist: what it unlocks, who, the items, and when it repeats. */
export function ChecklistSheet({
  checklist,
  people,
  onClose
}: {
  checklist: ChecklistDto | 'new'
  people: PersonDto[]
  onClose: () => void
}) {
  const mutations = useChecklistMutations()
  const isNew = checklist === 'new'
  const [title, setTitle] = useState(isNew ? '' : checklist.title)
  const [assignees, setAssignees] = useState<string[]>(isNew ? defaultAssignees(people) : checklist.assignees)
  // a new checklist defaults to weekends
  const [schedule, setSchedule] = useState<ScheduleKind>(isNew ? 'weekly' : scheduleOf(checklist.recurrence))
  const [weekdays, setWeekdays] = useState<number[]>(isNew ? [5, 6] : (checklist.recurrence?.byWeekdays ?? []))
  const [items, setItems] = useState<{ id?: string; title: string }[]>(
    isNew ? [{ title: '' }, { title: '' }, { title: '' }] : checklist.items
  )
  const filled = items.map((i) => ({ ...i, title: i.title.trim() })).filter((i) => i.title)
  const valid = title.trim() !== '' && assignees.length > 0 && filled.length > 0
  const busy = mutations.create.isPending || mutations.update.isPending || mutations.remove.isPending
  const error = mutations.create.error ?? mutations.update.error ?? mutations.remove.error
  const today = DateTime.now().toISODate()!

  const save = (): void => {
    if (!valid) return
    const input = { title: title.trim(), assignees, recurrence: toRecurrence(schedule, weekdays), items: filled }
    if (isNew) mutations.create.mutate({ ...input, anchorDate: today }, { onSuccess: onClose })
    else {
      const anchorDate = anchorOnSave(checklist.recurrence, schedule, today)
      mutations.update.mutate({ id: checklist.id, ...input, ...(anchorDate ? { anchorDate } : {}) }, { onSuccess: onClose })
    }
  }

  return (
    <Sheet onClose={onClose}>
      <h2 className="mb-3 font-display text-xl font-semibold">{isNew ? 'New checklist' : 'Edit checklist'}</h2>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div>
          <FieldLabel>Unlocks</FieldLabel>
          <TextInput value={title} onChange={setTitle} placeholder="e.g. Video game time" autoFocus={isNew} />
        </div>
        <div>
          <FieldLabel>Who</FieldLabel>
          <PeoplePicker people={people} selected={assignees} onChange={setAssignees} />
        </div>
        <div>
          <FieldLabel>To do</FieldLabel>
          <div className="flex flex-col gap-2">
            {items.map((item, i) => (
              <div key={item.id ?? `new-${i}`} className="flex items-center gap-2">
                <TextInput
                  value={item.title}
                  onChange={(v) => setItems(items.map((it, j) => (j === i ? { ...it, title: v } : it)))}
                  placeholder={['e.g. Go outside', 'e.g. Read for 15 minutes', 'e.g. Something artistic'][i] ?? 'Another item'}
                />
                <button
                  type="button"
                  aria-label="Remove item"
                  onClick={() => setItems(items.filter((_, j) => j !== i))}
                  className="pressable h-11 w-11 shrink-0 rounded-xl bg-paper-deep text-lg font-extrabold text-ink-soft"
                >
                  ×
                </button>
              </div>
            ))}
            {items.length < 20 && <GhostButton onClick={() => setItems([...items, { title: '' }])}>+ Add item</GhostButton>}
          </div>
        </div>
        <ScheduleField schedule={schedule} weekdays={weekdays} onSchedule={setSchedule} onWeekdays={setWeekdays} />
        {error && <p className="text-sm font-bold text-ember-deep">{error.message}</p>}
        <div className="flex gap-2 [&>*]:flex-1">
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton type="submit" disabled={!valid || busy}>
            {isNew ? 'Add checklist' : 'Save'}
          </PrimaryButton>
        </div>
        {!isNew && (
          <div className="flex [&>*]:flex-1">
            <DeleteButton onDelete={() => mutations.remove.mutate({ id: checklist.id }, { onSuccess: onClose })} />
          </div>
        )}
      </form>
    </Sheet>
  )
}
/** Shown instead of the stars field: Video Games chores pay only as a whole set. */
function VideoGamesNote() {
  const { data } = useVideoGamesStars()
  return (
    <p className="rounded-xl bg-sun-soft px-3 py-2 text-sm font-bold text-ink-soft">
      Pays nothing alone: finishing all of the day's ⭐ Video Games chores earns <StarIcon /> {data?.stars ?? '…'} (again for
      each full set), once a parent approves.
    </p>
  )
}

const namesOf = (people: PersonDto[], ids: string[]): string =>
  ids
    .map((id) => people.find((p) => p.id === id)?.name)
    .filter(Boolean)
    .join(', ')
const repeats = (r: ChoreDto['recurrence']): string => (r ? describeRecurrence(r) : 'One time')

/** Every regular chore (paused ones dimmed), A–Z; tap one to edit it, or add one. */
export function ChoreList({ people }: { people: PersonDto[] }) {
  const { data: chores = [] } = useChores()
  const [editing, setEditing] = useState<ChoreDto | 'new' | null>(null)
  // one-off To do items live on the Chores tab itself
  const regular = chores.filter((c) => !c.untilDone).sort((a, b) => a.title.localeCompare(b.title))
  return (
    <Card>
      <div data-setup-chores>
        {regular.length === 0 && <EmptyNote>No chores yet.</EmptyNote>}
        {regular.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setEditing(c)}
            className={`pressable flex w-full items-center gap-2.5 border-b border-line/60 py-2 text-left last:border-0 ${
              c.active ? '' : 'opacity-50'
            }`}
            data-setup-chore
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-bold">{c.title}</span>
              <span className="block truncate text-xs font-extrabold text-ink-faint">
                {c.active ? '' : 'Paused · '}
                {c.mode === 'each'
                  ? `Everyone: ${namesOf(people, c.assignees)} · `
                  : c.mode === 'videogames'
                    ? `⭐ Video Games: ${namesOf(people, c.assignees)} · `
                    : ''}
                {repeats(c.recurrence)}
                {c.times === null ? ' · no limit' : c.times > 1 ? ` · ${c.times}×` : ''}
                {c.routine ? ` · ${c.routine}` : ''}
              </span>
            </span>
            {c.starsValue > 0 && <span className="shrink-0 text-sm font-extrabold text-ink-faint"><StarIcon /> {c.starsValue}</span>}
            {c.coinsValue > 0 && <span className="shrink-0 text-sm font-extrabold text-ink-faint"><GemIcon /> {c.coinsValue}</span>}
            {c.dollarsCents > 0 && <span className="shrink-0 text-sm font-extrabold text-money">{formatDollars(c.dollarsCents)}</span>}
          </button>
        ))}
        <div className="mt-2 flex [&>*]:flex-1">
          <GhostButton onClick={() => setEditing('new')}>+ New chore</GhostButton>
        </div>
      </div>
      {editing && <ChoreSheet chore={editing} people={people} onClose={() => setEditing(null)} />}
    </Card>
  )
}

/** The checklists (not the AM / PM routines, which have their own screen); tap one to edit it, or add one. */
export function ChecklistList({ people }: { people: PersonDto[] }) {
  const checklists = useChecklists().data?.filter((c) => !c.slot) ?? []
  const [editing, setEditing] = useState<ChecklistDto | 'new' | null>(null)
  return (
    <Card>
      <div data-setup-checklists>
        {checklists.length === 0 && <EmptyNote>No checklists yet.</EmptyNote>}
        {checklists.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setEditing(c)}
            className="pressable flex w-full flex-col border-b border-line/60 py-2 text-left last:border-0"
          >
            <span className="truncate text-base font-bold">⭐ {c.title}</span>
            <span className="truncate text-xs font-extrabold text-ink-faint">{c.items.map((i) => i.title).join(' · ')}</span>
            <span className="truncate text-xs font-extrabold text-ink-faint">
              {namesOf(people, c.assignees)} · {repeats(c.recurrence)}
            </span>
          </button>
        ))}
        <p className="py-2 text-xs font-semibold text-ink-faint">
          Each person does every item; once they've ticked them all, a parent approves it and it's unlocked for the day.
        </p>
        <GhostButton onClick={() => setEditing('new')}>+ New checklist</GhostButton>
      </div>
      {editing && <ChecklistSheet checklist={editing} people={people} onClose={() => setEditing(null)} />}
    </Card>
  )
}

/** The Shop's rewards, as in the kiosk's Settings → Chores → Rewards: tap one to edit it, or add one. */
export function RewardsCard() {
  const { data: rewards = [] } = useRewards()
  const [editing, setEditing] = useState<RewardDto | 'new' | null>(null)
  return (
    <Card>
      <p className="mb-2 text-sm font-bold text-ink-faint" data-rewards-card>
        What the kids can spend their stars or gems on in the tablet's Shop.
      </p>
      {rewards.length === 0 && <EmptyNote>No rewards yet</EmptyNote>}
      {rewards.map((r) => (
        <button
          key={r.id}
          type="button"
          onClick={() => setEditing(r)}
          className="pressable flex w-full items-center gap-3 border-b border-line/60 py-2.5 text-left last:border-0"
          data-reward-row
        >
          <span className="w-8 shrink-0 text-center text-2xl">{r.icon ?? '⭐'}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base font-bold">{r.title}</span>
            <span className="block text-sm font-bold text-ink-faint">
              {r.kind === 'dynamic'
                ? `Kid picks the stars, 1 a minute${r.bonusMinutes > 0 ? ` · +${r.bonusMinutes} min bonus` : ''}`
                : 'A parent hands it over'}
            </span>
          </span>
          {r.kind === 'static' && (
            <span className="shrink-0 text-base font-extrabold text-ember-deep">
              <CurrencyIcon currency={r.currency} /> {r.costStars}
            </span>
          )}
        </button>
      ))}
      <div className="mt-2 flex [&>*]:flex-1">
        <GhostButton onClick={() => setEditing('new')}>+ New reward</GhostButton>
      </div>
      {editing && <RewardSheet reward={editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}

/** A number with − / + buttons (and typing), kept between min and max. */
function NumberStepper({
  value,
  onChange,
  min,
  max,
  label
}: {
  value: number
  onChange: (n: number) => void
  min: number
  max: number
  label: string
}) {
  const clamp = (n: number): number => Math.min(max, Math.max(min, Math.round(n)))
  return (
    <div className="flex items-center gap-2">
      <button type="button" aria-label={`Less ${label}`} disabled={value <= min} onClick={() => onChange(clamp(value - 1))} className={STEP_BUTTON}>
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(clamp(Number(e.target.value) || min))}
        aria-label={label}
        className="h-10 w-20 rounded-xl border-2 border-line bg-paper text-center text-base font-extrabold tabular-nums outline-none focus:border-ember"
      />
      <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(clamp(value + 1))} className={STEP_BUTTON}>
        +
      </button>
    </div>
  )
}

/** Add or edit a reward: the same fields as the kiosk's reward editor. */
function RewardSheet({ reward, onClose }: { reward: RewardDto | 'new'; onClose: () => void }) {
  const isNew = reward === 'new'
  const mutations = useRewardMutations()
  const [title, setTitle] = useState(isNew ? '' : reward.title)
  const [kind, setKind] = useState<RewardKind>(isNew ? 'static' : reward.kind)
  const [cost, setCost] = useState(isNew || reward.kind === 'dynamic' ? 10 : reward.costStars)
  const [bonus, setBonus] = useState(isNew ? 0 : reward.bonusMinutes)
  const [icon, setIcon] = useState<string | null>(isNew ? null : reward.icon)
  const [currency, setCurrency] = useState<Currency>(isNew ? 'stars' : reward.currency)
  const busy = mutations.create.isPending || mutations.update.isPending
  const error = mutations.create.error ?? mutations.update.error ?? mutations.remove.error
  const valid = title.trim() !== ''
  const save = (): void => {
    if (!valid) return
    const input = {
      title: title.trim(),
      kind,
      costStars: kind === 'static' ? cost : 1,
      bonusMinutes: kind === 'dynamic' ? bonus : 0,
      icon,
      // timers run on stars; only a set price can be in coins
      currency: kind === 'static' ? currency : ('stars' as const)
    }
    if (isNew) mutations.create.mutate(input, { onSuccess: onClose })
    else mutations.update.mutate({ id: reward.id, ...input }, { onSuccess: onClose })
  }
  return (
    <Sheet onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
        data-reward-sheet
      >
        <h2 className="font-display text-xl font-semibold">{isNew ? 'New reward' : 'Edit reward'}</h2>
        <div>
          <FieldLabel>Reward</FieldLabel>
          <TextInput value={title} onChange={setTitle} placeholder="e.g. Movie night pick" autoFocus={isNew} />
        </div>
        <div>
          <FieldLabel>Type</FieldLabel>
          <Segmented
            value={kind}
            onChange={setKind}
            options={[
              { value: 'static', label: 'Static' },
              { value: 'dynamic', label: 'Dynamic' }
            ]}
          />
          <p className="mt-1.5 text-sm font-bold text-ink-faint">
            {kind === 'static'
              ? 'A set price (a pack of gum for 5 stars). A parent hands it over on the tablet.'
              : 'The kid picks how many stars to spend, 1 a minute, and a timer runs (like Video Game Time).'}
          </p>
        </div>
        {kind === 'static' ? (
          <>
            <div>
              <FieldLabel>Paid with</FieldLabel>
              <Segmented
                value={currency}
                onChange={setCurrency}
                options={[
                  { value: 'stars', label: '⭐ Stars' },
                  { value: 'coins', label: '💎 Gems' }
                ]}
              />
            </div>
            <div>
              <FieldLabel>{currency === 'coins' ? 'Cost in gems' : 'Cost in stars'}</FieldLabel>
              <NumberStepper value={cost} onChange={setCost} min={1} max={999} label={currency} />
            </div>
          </>
        ) : (
          <div>
            <FieldLabel>Bonus time (minutes)</FieldLabel>
            <NumberStepper value={bonus} onChange={setBonus} min={0} max={240} label="bonus minutes" />
            <p className="mt-1.5 text-sm font-bold text-ink-faint">Added to every timer — e.g. 3 minutes to get the console going.</p>
          </div>
        )}
        <div>
          <FieldLabel>Icon</FieldLabel>
          <div className="flex flex-wrap gap-2">
            {REWARD_ICONS.map((e) => (
              <button
                key={e ?? 'none'}
                type="button"
                aria-pressed={icon === e}
                onClick={() => setIcon(e)}
                className={`pressable h-11 w-11 rounded-full text-2xl ${icon === e ? 'bg-ember-soft ring-2 ring-ember' : 'bg-paper-deep'}`}
              >
                {e ?? '⭐'}
              </button>
            ))}
          </div>
        </div>
        {error && <p className="text-sm font-bold text-ember-deep">{error.message}</p>}
        <div className="flex gap-2 [&>*]:flex-1">
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton type="submit" disabled={!valid || busy}>
            {isNew ? 'Add reward' : 'Save'}
          </PrimaryButton>
        </div>
        {!isNew && (
          <div className="flex gap-2 [&>*]:flex-1">
            <DeleteButton onDelete={() => mutations.remove.mutate({ id: reward.id }, { onSuccess: onClose })} />
          </div>
        )}
      </form>
    </Sheet>
  )
}
