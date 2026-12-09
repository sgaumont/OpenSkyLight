import { DateTime } from 'luxon'
import { sortDayChores } from '@shared/choreOrder'
import { splitTodos, useNowTick } from './todos'
import type { DayChecklistDto, DayChoreDto, PersonDto, UnlockState } from '@shared/types'
import { useBalances, useChecklistsDay, useChoresDay, usePeople } from '../../api/hooks'
import { useUi, ZONE } from '../../stores/uiStore'
import { initials, isToday, textOn } from '../../lib/format'
import { CheckIcon, GemIcon, BoneIcon, MoonIcon, SunIcon } from '../../components/icons'
import { BigButton } from '../../components/ui'
import { Avatar, useChoreClaim } from './ClaimChore'
import { setProgressLabel } from '@shared/setProgress'
import { claimSummary, countLabel, countOf, isCounted } from '@shared/choreCount'
import { formatDollars } from '@shared/money'

/** Real money a chore pays, or a kid is owed (OPE-29): always green with a $. */
function DollarBadge({ cents }: { cents: number }) {
  return (
    <span className="inline-flex items-center rounded-full bg-paper-deep px-2.5 py-1 text-sm font-extrabold text-money tabular-nums" data-dollar-badge>
      {formatDollars(cents)}
    </span>
  )
}

function StarBadge({ count, coins = false }: { count: number; coins?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-sm font-extrabold ${coins ? 'bg-paper-deep text-ink-soft' : 'bg-sun-soft text-ember-deep'}`}
      {...(coins ? { 'data-coin-badge': true } : {})}
    >
      {coins ? <GemIcon /> : <BoneIcon />}
      {count}
    </span>
  )
}

/**
 * A chore belongs to no one: an open circle until someone claims it, then their colour and name.
 * One done more than once a day shows today's count, and who did it.
 */
function ChoreRow({
  chore,
  peopleById,
  canCheck,
  onTap
}: {
  chore: DayChoreDto
  peopleById: Map<string, PersonDto>
  canCheck: boolean
  onTap: () => void
}) {
  const counted = isCounted(chore)
  // the colour is the latest doer's (the only one, for a plain chore)
  const claimer = peopleById.get((counted ? chore.claims.at(-1) : chore.completedBy) ?? '')
  // a counted chore part-way through: an outline in the latest doer's colour
  const partial = counted && !chore.completed && claimer !== undefined
  return (
    <button
      type="button"
      onClick={onTap}
      disabled={!canCheck}
      className={`pressable flex w-full items-center gap-3 rounded-2xl bg-card p-3 text-left shadow-card disabled:opacity-60 ${
        chore.completed ? 'opacity-75' : ''
      }`}
    >
      <span
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-[3px] transition-colors ${
          claimer ? '' : 'border-line'
        }`}
        style={
          claimer
            ? { borderColor: claimer.color, backgroundColor: partial ? 'transparent' : claimer.color }
            : undefined
        }
      >
        {counted && countOf(chore) > 0 ? (
          <span
            className="text-base font-extrabold"
            style={{ color: claimer ? (partial ? claimer.color : textOn(claimer.color)) : undefined }}
          >
            {countOf(chore)}
          </span>
        ) : (
          chore.completed && (
            <CheckIcon size={24} className="animate-pop" style={{ color: claimer ? textOn(claimer.color) : undefined }} />
          )
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-lg font-bold ${chore.completed ? 'text-ink-faint line-through' : ''}`}>
          {chore.title}
        </span>
        {counted
          ? chore.claims.length > 0 && (
              <span className="block truncate text-sm font-bold" style={{ color: claimer?.color }}>
                {claimSummary(chore.claims, (id) => peopleById.get(id)?.name)}
              </span>
            )
          : chore.completed && (
              <span className="block truncate text-sm font-bold" style={{ color: claimer?.color }}>
                {claimer ? `Done by ${claimer.name}` : 'Done'}
              </span>
            )}
      </span>
      {counted && (
        <span className="shrink-0 rounded-full bg-paper-deep px-2.5 py-1 text-sm font-extrabold text-ink-soft" data-count>
          {countLabel(chore)}
        </span>
      )}
      {chore.starsValue > 0 && <StarBadge count={chore.starsValue} />}
      {chore.coinsValue > 0 && <StarBadge count={chore.coinsValue} coins />}
      {chore.dollarsCents > 0 && <DollarBadge cents={chore.dollarsCents} />}
    </button>
  )
}

/** An 'each' chore: one pill per person; tapping a pill ticks (or un-ticks) just them. */
function EachChoreRow({
  chore,
  peopleById,
  canCheck,
  onToggle
}: {
  chore: DayChoreDto
  peopleById: Map<string, PersonDto>
  canCheck: boolean
  onToggle: (person: PersonDto) => void
}) {
  return (
    <div className={`flex flex-col gap-2.5 rounded-2xl bg-card p-3 shadow-card ${chore.completed ? 'opacity-75' : ''}`}>
      <div className="flex items-center gap-3">
        <span
          className={`min-w-0 flex-1 truncate text-lg font-bold ${chore.completed ? 'text-ink-faint line-through' : ''}`}
        >
          {chore.title}
        </span>
        {chore.starsValue > 0 && <StarBadge count={chore.starsValue} />}
        {chore.coinsValue > 0 && <StarBadge count={chore.coinsValue} coins />}
        {chore.dollarsCents > 0 && <DollarBadge cents={chore.dollarsCents} />}
      </div>
      <div className="flex flex-wrap gap-2">
        {chore.assignees.map((id) => {
          const p = peopleById.get(id)
          if (!p) return null
          const done = chore.doneBy.includes(id)
          return (
            <button
              key={id}
              type="button"
              disabled={!canCheck}
              aria-pressed={done}
              aria-label={`${p.name}: ${chore.title}`}
              onClick={() => onToggle(p)}
              className={`pressable flex min-h-11 items-center gap-2 rounded-full py-1 pr-3.5 pl-1 text-base font-bold disabled:opacity-60 ${
                done ? 'shadow-card' : 'bg-paper-deep text-ink-soft'
              }`}
              style={done ? { backgroundColor: p.color, color: textOn(p.color) } : undefined}
            >
              <span
                className="flex h-9 w-9 items-center justify-center rounded-full text-xs font-extrabold"
                style={{
                  backgroundColor: done ? 'rgba(255,255,255,0.28)' : p.color,
                  color: done ? 'inherit' : textOn(p.color)
                }}
              >
                {done ? <CheckIcon size={20} className="animate-pop" /> : initials(p.name)}
              </span>
              {p.name}
              {isCounted(chore) && <span className="font-extrabold opacity-80">{countLabel(chore, p.id)}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

const UNLOCK_LABEL: Record<UnlockState, string> = {
  locked: '',
  pending: 'Waiting for a parent',
  approved: 'Unlocked!'
}

/** A checklist: each person's progress toward the prize, then its items. */
function ChecklistCard({
  checklist,
  peopleById,
  canCheck,
  onToggle
}: {
  checklist: DayChecklistDto
  peopleById: Map<string, PersonDto>
  canCheck: boolean
  onToggle: (chore: DayChoreDto, person: PersonDto) => void
}) {
  return (
    <div className="flex flex-col gap-3 rounded-card bg-paper-deep/40 p-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1">
        <div className="font-display text-2xl">
          🦴 {checklist.title}
          {checklist.kind === 'videogames' && (
            <span className="ml-2 text-xl text-ember-deep">
              <BoneIcon /> {checklist.stars}
            </span>
          )}
        </div>
        {checklist.people.map((s) => {
          const p = peopleById.get(s.personId)
          if (!p) return null
          return (
            <span
              key={s.personId}
              data-unlock={s.unlock}
              className={`flex items-center gap-2 rounded-full py-1 pr-3 pl-1 text-sm font-extrabold ${
                s.unlock === 'approved'
                  ? 'bg-[#46A758] text-white'
                  : s.unlock === 'pending'
                    ? 'bg-sun-soft text-ember-deep'
                    : 'bg-card text-ink-soft'
              }`}
            >
              <Avatar person={p} size="h-7 w-7 text-[10px]" />
              {p.name} · {setProgressLabel(checklist, s, { pending: UNLOCK_LABEL.pending, approved: UNLOCK_LABEL.approved })}
            </span>
          )
        })}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-2">
        {checklist.items.map((c) => (
          <EachChoreRow key={c.choreId} chore={c} peopleById={peopleById} canCheck={canCheck} onToggle={(p) => onToggle(c, p)} />
        ))}
      </div>
    </div>
  )
}

function FamilyPanel({ people, chores }: { people: PersonDto[]; chores: DayChoreDto[] }) {
  const { data: balances = [] } = useBalances()
  return (
    <div className="flex min-h-0 w-80 shrink-0 flex-col gap-2 overflow-y-auto rounded-card bg-paper-deep/40 p-3">
      {people.map((p) => {
        // every time counts: a chore done twice is two done
        const done = chores.reduce((n, c) => n + c.claims.filter((id) => id === p.id).length, 0)
        return (
          <div key={p.id} className="flex items-center gap-3 rounded-2xl p-1">
            <Avatar person={p} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xl font-bold">{p.name}</div>
              <div className="text-sm font-bold text-ink-faint">{done === 0 ? 'Nothing yet' : `${done} done`}</div>
            </div>
            <StarBadge count={balances.find((b) => b.personId === p.id)?.balance ?? 0} />
            <StarBadge count={balances.find((b) => b.personId === p.id)?.coins ?? 0} coins />
            <DollarBadge cents={balances.find((b) => b.personId === p.id)?.dollars ?? 0} />
          </div>
        )
      })}
    </div>
  )
}

export function ChoresView() {
  const focusedDate = useUi((s) => s.focusedDate)
  const hiddenPeople = useUi((s) => s.hiddenPeople)
  const setSettingsOpen = useUi((s) => s.setSettingsOpen)
  const { data: people = [] } = usePeople()
  const { data: dayChores = [] } = useChoresDay(focusedDate)
  // one-off To do items: their own group, gone 10 minutes after they're ticked
  const now = useNowTick()
  const { chores: regular, todos } = splitTodos(dayChores, now)
  const chores = [...regular, ...todos]
  // AM / PM routines have their own tabs (v0.8.200)
  const checklists = useChecklistsDay(focusedDate).data?.filter((c) => !c.slot) ?? []
  const { tap, toggle, dialog } = useChoreClaim(focusedDate)
  const setView = useUi((s) => s.setView)
  const day = DateTime.fromISO(focusedDate, { zone: ZONE })
  // checking off chores for other days is allowed only for today and the past
  const canCheck = focusedDate <= DateTime.now().setZone(ZONE).toISODate()!
  const peopleById = new Map(people.map((p) => [p.id, p]))
  const visiblePeople = people.filter((p) => !hiddenPeople.includes(p.id))

  const groups: { key: string; label: string | null; Icon: typeof SunIcon | null; items: DayChoreDto[] }[] = [
    // A–Z within each group (v0.8.188)
    { key: 'todo', label: 'To do', Icon: null, items: todos },
    { key: 'morning', label: 'Morning', Icon: SunIcon, items: sortDayChores(regular.filter((c) => c.routine === 'morning')) },
    { key: 'anytime', label: regular.length > 0 && todos.length > 0 ? 'Anytime' : null, Icon: null, items: sortDayChores(regular.filter((c) => c.routine === null)) },
    { key: 'evening', label: 'Evening', Icon: MoonIcon, items: sortDayChores(regular.filter((c) => c.routine === 'evening')) }
  ].filter((g) => g.items.length > 0)
  const doneCount = chores.filter((c) => c.completed).length

  return (
    <div className="flex h-full flex-col px-6 pb-6">
      <div className="animate-rise mb-4 flex items-end gap-4">
        <div className="flex-1">
          <div className="font-display text-4xl">
            {isToday(focusedDate) ? "Today's chores" : `Chores · ${day.toFormat('cccc, LLL d')}`}
          </div>
          {chores.length > 0 && (
            <div className="text-base font-bold text-ink-faint">
              {doneCount}/{chores.length} done · tap a chore when it's finished to claim it
            </div>
          )}
        </div>
        {/* the rewards are bought in the Shop */}
        <BigButton variant="ghost" onClick={() => setView('shop')}>
          <BoneIcon /> Shop
        </BigButton>
      </div>

      {chores.length === 0 && checklists.length === 0 ? (
        <div className="animate-rise mt-16 flex flex-col items-center gap-4 text-center">
          <div className="font-display text-3xl text-ink-faint">No chores for this day</div>
          <p className="max-w-md text-base font-semibold text-ink-soft">
            Parents can set up routines and chores in Settings → Chores.
          </p>
          <BigButton variant="ghost" onClick={() => setSettingsOpen(true)}>
            Open settings
          </BigButton>
        </div>
      ) : (
        <div className="animate-rise flex min-h-0 flex-1 gap-4">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto">
            {checklists.map((cl) => (
              <ChecklistCard key={cl.checklistId} checklist={cl} peopleById={peopleById} canCheck={canCheck} onToggle={toggle} />
            ))}
            {groups.map((g) => (
              <div key={g.key} className="flex flex-col gap-2">
                {g.label && (
                  <div className="mt-1 flex items-center gap-1.5 px-1 text-sm font-extrabold tracking-wide text-ink-faint uppercase">
                    {g.Icon && <g.Icon size={15} />}
                    {g.label}
                  </div>
                )}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-2">
                  {g.items.map((c) =>
                    c.mode !== 'anyone' ? (
                      <EachChoreRow
                        key={c.choreId}
                        chore={c}
                        peopleById={peopleById}
                        canCheck={canCheck}
                        onToggle={(p) => toggle(c, p)}
                      />
                    ) : (
                      <ChoreRow
                        key={c.choreId}
                        chore={c}
                        peopleById={peopleById}
                        canCheck={canCheck}
                        onTap={() => tap(c)}
                      />
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
          {visiblePeople.length > 0 && (
            <FamilyPanel people={visiblePeople} chores={[...chores, ...checklists.flatMap((cl) => cl.items)]} />
          )}
        </div>
      )}

      {dialog}
    </div>
  )
}
