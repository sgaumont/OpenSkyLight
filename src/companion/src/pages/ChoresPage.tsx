import { useState, type ReactNode } from 'react'
import type { AllowanceDto, DayChecklistDto, DayChoreDto, PersonDto } from '@shared/types'
import {
  useAllowances,
  useBalances,
  useChecklistMutations,
  useChecklistsDay,
  useChoreMutations,
  useChoresDay,
  usePendingUnlocks,
  useShopRequestMutations,
  useShopRequests,
  usePeople,
  useToday
} from '../api/hooks'
import { formatDollars } from '@shared/money'
import { BottomSheet, Card, CheckCircle, CurrencyIcon, EmptyNote, GemIcon, GhostButton, PersonAvatar, PrimaryButton, BoneIcon, TextInput } from '../components/ui'
import { sortDayChores } from '@shared/choreOrder'
import { stillShown } from '@shared/todo'
import { canAddMore, claimSummary, countLabel, countOf, isCounted } from '@shared/choreCount'
import { setProgressLabel } from '@shared/setProgress'
import { dayLabel } from '@shared/dayLabel'
import { ChoreSheet, Sheet, STEP_BUTTON } from './choreSetup'
import { GemStepper, TodoRow, useNowTick } from './todos'
import { KidSheet } from './KidSheet'
import { SetupPage } from './SetupPage'
import { allowanceLine } from './MoneyPanel'

/*
 * The phone's Chores tab (parents only use the phone): one card per kid (stars, gems, dollars owed,
 * what they did today, their checklists), then "Still to do today" (To dos and chores nobody has done
 * yet, + Add), then "Set up chores, rewards & more", a full-screen page. Mockup "B · One card per kid".
 */

/**
 * "Who did it?" for a chore anyone can do: one big button per family member. A chore done
 * more than once a day stays open to count — each tap adds one; "Undo last" (or, for an
 * Everyone chore, a person's −) takes one back.
 */
function ClaimSheet({
  chore,
  people,
  onPick,
  onUndo,
  onClose
}: {
  chore: DayChoreDto
  people: PersonDto[]
  onPick: (personId: string) => void
  onUndo: (personId?: string) => void
  onClose: () => void
}) {
  const counted = isCounted(chore)
  const each = chore.mode !== 'anyone'
  const candidates = each ? people.filter((p) => chore.assignees.includes(p.id)) : people
  const nameOf = (id: string): string | undefined => people.find((p) => p.id === id)?.name
  const last = chore.claims.at(-1)
  return (
    <Sheet onClose={onClose}>
      <h2 className="truncate font-display text-xl font-semibold">{chore.title}</h2>
      <p className="mb-3 text-sm font-extrabold text-ink-faint">
        Who did it?
        {chore.starsValue > 0 && (
          <>
            {' · '}
            <BoneIcon /> {chore.starsValue}
          </>
        )}
        {chore.coinsValue > 0 && (
          <>
            {' · '}
            <GemIcon /> {chore.coinsValue}
          </>
        )}
        {chore.dollarsCents > 0 && (
          <span className="text-money">
            {' · '}
            {formatDollars(chore.dollarsCents)}
          </span>
        )}
        {counted && !each && ` · today ${countLabel(chore)}`}
        {counted && !each && chore.claims.length > 0 && ` · ${claimSummary(chore.claims, nameOf)}`}
      </p>
      <div className="mb-3 flex flex-col gap-2">
        {candidates.map((p) => {
          const full = counted && !canAddMore(chore, each ? p.id : undefined)
          return (
            <div key={p.id} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onPick(p.id)}
                disabled={full}
                className="pressable flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-2xl bg-paper-deep px-3 text-left text-lg font-extrabold disabled:opacity-40"
              >
                <PersonAvatar name={p.name} color={p.color} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {counted && each && <span className="shrink-0 text-base text-ink-soft">{countLabel(chore, p.id)}</span>}
              </button>
              {counted && each && (
                <button
                  type="button"
                  aria-label={`One less for ${p.name}`}
                  onClick={() => onUndo(p.id)}
                  disabled={countOf(chore, p.id) === 0}
                  className={STEP_BUTTON}
                >
                  −
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className="flex gap-2 [&>*]:flex-1">
        {counted && !each && last && <GhostButton onClick={() => onUndo()}>Undo last ({nameOf(last) ?? 'Someone'})</GhostButton>}
        {counted ? <PrimaryButton onClick={onClose}>Done</PrimaryButton> : <GhostButton onClick={onClose}>Cancel</GhostButton>}
      </div>
    </Sheet>
  )
}

/**
 * An "everyone" chore: one button per person; a tap ticks or un-ticks just them. One done more
 * than once a day shows each person's count, and a tap opens the counting sheet (`onCount`).
 */
function EachChoreRow({
  chore,
  people,
  date,
  onCount
}: {
  chore: DayChoreDto
  people: PersonDto[]
  date: string
  onCount?: () => void
}) {
  const mutations = useChoreMutations()
  const counted = isCounted(chore)
  return (
    <div className="border-b border-line/60 py-2 last:border-0">
      <div className="flex items-center gap-2">
        <span className={`min-w-0 flex-1 truncate text-base font-semibold ${chore.completed ? 'text-ink-faint line-through' : ''}`}>
          {chore.title}
        </span>
        {chore.starsValue > 0 && <span className="shrink-0 text-sm font-extrabold text-ink-faint"><BoneIcon /> {chore.starsValue}</span>}
        {chore.coinsValue > 0 && <span className="shrink-0 text-sm font-extrabold text-ink-faint"><GemIcon /> {chore.coinsValue}</span>}
        {chore.dollarsCents > 0 && <span className="shrink-0 text-sm font-extrabold text-money">{formatDollars(chore.dollarsCents)}</span>}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {chore.assignees.map((id) => {
          const p = people.find((x) => x.id === id)
          if (!p) return null
          const done = chore.doneBy.includes(id)
          return (
            <button
              key={id}
              type="button"
              aria-pressed={done}
              onClick={() =>
                counted && onCount
                  ? onCount()
                  : done
                    ? mutations.uncomplete.mutate({ choreId: chore.choreId, date, personId: id })
                    : mutations.complete.mutate({ choreId: chore.choreId, date, personId: id })
              }
              className={`pressable flex items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-sm font-extrabold ${
                done ? 'text-white' : 'bg-paper-deep text-ink-soft'
              }`}
              style={done ? { backgroundColor: p.color } : undefined}
            >
              <PersonAvatar name={p.name} color={p.color} size="sm" />
              {done ? '✓ ' : ''}
              {p.name}
              {counted && <span className="opacity-80">{countLabel(chore, id)}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

const UNLOCK_TEXT = { pending: 'waiting for a parent', approved: 'unlocked!' } as const

/**
 * Waiting for a parent: finished checklists and Video Games sets to sign off today, and Shop
 * purchases to OK (nothing is spent until then; a timed reward's timer starts on OK).
 */
export function PendingUnlocksCard({ people, today }: { people: PersonDto[]; today: string }) {
  const { data: pending = [] } = usePendingUnlocks(today)
  const { data: requests = [] } = useShopRequests()
  const mutations = useChecklistMutations()
  const shop = useShopRequestMutations()
  const [error, setError] = useState<string | null>(null)
  // "Send back" takes two taps: it un-ticks their items (v0.8.193)
  const [sendingBack, setSendingBack] = useState<string | null>(null)
  if (pending.length === 0 && requests.length === 0) return null
  const nameOf = (id: string): string => people.find((p) => p.id === id)?.name ?? 'Someone'
  const onError = (e: Error): void => setError(e.message)
  return (
    <div className="rounded-card bg-sun-soft p-4 shadow-card">
      <h2 className="mb-1 font-display text-xl font-semibold">Waiting for you</h2>
      {requests.map((r) => (
        <div key={r.id} className="flex items-center gap-2 border-b border-line/60 py-2 last:border-0" data-shop-request>
          <span className="min-w-0 flex-1 text-base font-bold">
            🛒 {nameOf(r.personId)} wants {r.rewardTitle}
            <span className="ml-1.5 text-ember-deep">
              · <CurrencyIcon currency={r.currency} /> {r.starsSpent}
            </span>
            {r.minutes !== null && <span className="text-ink-faint"> · {r.minutes} min</span>}
          </span>
          <GhostButton onClick={() => shop.deny.mutate({ redemptionId: r.id }, { onError })}>No</GhostButton>
          <PrimaryButton onClick={() => shop.grant.mutate({ redemptionId: r.id }, { onError, onSuccess: () => setError(null) })}>OK</PrimaryButton>
        </div>
      ))}
      {pending.map((u) => {
        const key = `${u.checklistId}:${u.personId}:${u.round ?? 0}`
        const req = { checklistId: u.checklistId, personId: u.personId, date: u.date, round: u.round }
        return (
        <div key={key} className="flex flex-wrap items-center gap-2 border-b border-line/60 py-2 last:border-0" data-pending-unlock>
          <span className="min-w-0 flex-1 text-base font-bold">
            {nameOf(u.personId)} finished 🦴 {u.title}
            {u.kind === 'videogames' && (u.round ?? 1) > 1 ? ` (set ${u.round})` : ''}
            {dayLabel(u.date, today) ? ` · ${dayLabel(u.date, today)}` : ''}
            {u.kind === 'videogames' && (
              <span className="ml-1.5 text-ember-deep">
                · <BoneIcon /> {u.stars}
              </span>
            )}
            {u.coins ? (
              <span className="ml-1.5 text-ember-deep">
                · <GemIcon /> {u.coins}
              </span>
            ) : null}
          </span>
          {sendingBack === key ? (
            <span className="flex w-full items-center gap-2" data-send-back-confirm>
              <span className="min-w-0 flex-1 text-sm font-bold text-ink-soft">Un-tick their items so they do it again?</span>
              <GhostButton onClick={() => setSendingBack(null)}>Cancel</GhostButton>
              <button
                type="button"
                onClick={() =>
                  mutations.sendBack.mutate(req, { onError, onSuccess: () => setError(null), onSettled: () => setSendingBack(null) })
                }
                className="pressable min-h-11 rounded-xl bg-ember px-4 text-base font-extrabold text-white"
              >
                Send back
              </button>
            </span>
          ) : (
            <>
              <GhostButton onClick={() => setSendingBack(key)}>Send back</GhostButton>
              <PrimaryButton onClick={() => mutations.approve.mutate(req, { onError, onSuccess: () => setError(null) })}>Approve</PrimaryButton>
            </>
          )}
        </div>
        )
      })}
      {error && <p className="mt-2 text-sm font-bold text-ember-deep">{error}</p>}
    </div>
  )
}

/** What a kid ticked today (regular chores and To dos; checklist steps show on the checklist rows). */
function doneTodayBy(personId: string, day: DayChoreDto[]): string[] {
  return day
    .filter((c) => (c.mode === 'anyone' ? (isCounted(c) ? c.claims.includes(personId) : c.completedBy === personId) : c.doneBy.includes(personId)))
    .map((c) => c.title)
}

/** A balance tile on a kid's card: "★ 12 / stars". */
function BalanceTile({ children, label, testId }: { children: ReactNode; label: string; testId: string }) {
  return (
    <div className="min-w-0 flex-1 rounded-xl bg-panel py-1.5 text-center" data-balance-tile={testId}>
      <div className="truncate text-lg font-extrabold tabular-nums">{children}</div>
      <div className="text-[11px] font-extrabold text-ink-faint">{label}</div>
    </div>
  )
}

/**
 * One kid: their balances (tap → their sheet), what they've done today, and a row per checklist with a
 * progress bar; tapping a checklist opens its steps right there, ticked for this kid.
 */
function KidCard({
  kid,
  stars,
  gems,
  dollars,
  allowance,
  day,
  checklists,
  today,
  onOpen,
  onCount
}: {
  kid: PersonDto
  stars: number
  gems: number
  dollars: number
  allowance: AllowanceDto | null
  day: DayChoreDto[]
  checklists: DayChecklistDto[]
  today: string
  onOpen: () => void
  onCount: (choreId: string) => void
}) {
  const mutations = useChoreMutations()
  const [openList, setOpenList] = useState<string | null>(null)
  const done = doneTodayBy(kid.id, day)
  const mine = checklists.filter((cl) => cl.people.some((s) => s.personId === kid.id))
  return (
    <Card>
      <div data-kid-card={kid.id}>
        <button type="button" onClick={onOpen} className="pressable flex w-full items-center gap-2.5 text-left" aria-label={`${kid.name}: bones, gems and dollars`} data-balance-row>
          <PersonAvatar name={kid.name} color={kid.color} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-display text-xl font-semibold">{kid.name}</span>
            {allowance && <span className="block truncate text-xs font-bold text-ink-faint">{allowanceLine(allowance)}</span>}
          </span>
          <span className="shrink-0 pl-1 text-xl font-bold text-ink-faint">›</span>
        </button>
        <button type="button" onClick={onOpen} className="pressable mt-2.5 flex w-full gap-2" tabIndex={-1} aria-hidden>
          <BalanceTile label="bones" testId="stars">
            <span className="text-ember-deep">
              <BoneIcon /> {stars}
            </span>
          </BalanceTile>
          <BalanceTile label="gems" testId="gems">
            <span className="text-ink">
              <GemIcon /> {gems}
            </span>
          </BalanceTile>
          <BalanceTile label="owed" testId="dollars">
            <span className="text-money" data-dollars-owed>
              {formatDollars(dollars)}
            </span>
          </BalanceTile>
        </button>
        <p className="mt-2.5 text-sm font-bold text-ink-soft" data-done-today>
          {done.length > 0 ? (
            <>
              <span className="font-extrabold text-ink-faint">Done today: </span>
              {done.join(', ')}
            </>
          ) : (
            <span className="text-ink-faint">Nothing ticked yet today</span>
          )}
        </p>
        {mine.map((cl) => {
          const s = cl.people.find((x) => x.personId === kid.id)!
          const open = openList === cl.checklistId
          const pct = s.total > 0 ? Math.min(100, (s.done / s.total) * 100) : 0
          const finished = s.unlock !== 'locked' || (s.total > 0 && s.done >= s.total)
          return (
            <div key={cl.checklistId} className="mt-2 border-t border-line/60 pt-2" data-kid-checklist={cl.checklistId}>
              <button
                type="button"
                onClick={() => setOpenList(open ? null : cl.checklistId)}
                aria-expanded={open}
                className="pressable flex w-full items-center gap-2 text-left"
              >
                <span className="min-w-0 flex-1 truncate text-base font-bold">{cl.title}</span>
                <span className={`shrink-0 text-sm font-extrabold ${finished ? 'text-[#2F8A3E]' : 'text-ink-faint'}`}>
                  {setProgressLabel(cl, s, UNLOCK_TEXT)}
                </span>
                <span className={`shrink-0 text-lg font-bold text-ink-faint transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
              </button>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-line">
                <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: kid.color }} />
              </div>
              {open && (
                <div className="mt-1" data-kid-checklist-steps>
                  {cl.items.map((item) => {
                    const ticked = item.doneBy.includes(kid.id)
                    const counted = isCounted(item)
                    const tap = (): void => {
                      if (counted) onCount(item.choreId)
                      else if (ticked) mutations.uncomplete.mutate({ choreId: item.choreId, date: today, personId: kid.id })
                      else mutations.complete.mutate({ choreId: item.choreId, date: today, personId: kid.id })
                    }
                    return (
                      <div key={item.choreId} className="flex items-center border-b border-line/40 last:border-0" data-step={ticked ? 'done' : 'open'}>
                        <CheckCircle checked={ticked} color={kid.color} onTap={tap} label={`${ticked ? 'Uncheck' : 'Check off'} ${item.title} for ${kid.name}`} />
                        <span className={`min-w-0 flex-1 cursor-pointer truncate py-2 text-base font-semibold ${ticked ? 'text-ink-faint line-through' : ''}`} onClick={tap}>
                          {item.title}
                        </span>
                        {counted && <span className="shrink-0 text-sm font-extrabold text-ink-soft">{countLabel(item, kid.id)}</span>}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

/** A chore anyone can do: tick → "who did it?"; done → tap to un-tick. A counted one always asks. */
function AnyoneChoreRow({ chore, people, today, onClaim }: { chore: DayChoreDto; people: PersonDto[]; today: string; onClaim: (id: string) => void }) {
  const mutations = useChoreMutations()
  const counted = isCounted(chore)
  const nameOf = (id: string): string | undefined => people.find((p) => p.id === id)?.name
  // the latest doer's colour (the only one, for a plain chore)
  const claimer = people.find((p) => p.id === (counted ? chore.claims.at(-1) : chore.completedBy))
  const tap = (): void => {
    if (!counted && chore.completed) mutations.uncomplete.mutate({ choreId: chore.choreId, date: today })
    else onClaim(chore.choreId)
  }
  return (
    <div className="flex items-center border-b border-line/60 last:border-0" data-chore-row={chore.completed ? 'done' : 'open'}>
      <CheckCircle
        checked={chore.completed}
        color={claimer?.color ?? '#999'}
        onTap={tap}
        label={`${chore.completed ? 'Uncheck' : 'Check off'} ${chore.title}`}
      />
      <span className="min-w-0 flex-1 cursor-pointer py-2" onClick={tap}>
        <span className={`block truncate text-base font-semibold ${chore.completed ? 'text-ink-faint line-through' : ''}`}>{chore.title}</span>
        {counted
          ? chore.claims.length > 0 && <span className="block truncate text-xs font-extrabold text-ink-faint">{claimSummary(chore.claims, nameOf)}</span>
          : claimer && <span className="block truncate text-xs font-extrabold text-ink-faint">{claimer.name}</span>}
      </span>
      {counted && (
        <span className="mr-2 shrink-0 rounded-full bg-paper-deep px-2 py-0.5 text-sm font-extrabold text-ink-soft">{countLabel(chore)}</span>
      )}
      {chore.starsValue > 0 && (
        <span className="shrink-0 text-sm font-extrabold text-ink-faint">
          <BoneIcon /> {chore.starsValue}
        </span>
      )}
      {chore.coinsValue > 0 && (
        <span className="ml-1.5 shrink-0 text-sm font-extrabold text-ink-faint">
          <GemIcon /> {chore.coinsValue}
        </span>
      )}
      {chore.dollarsCents > 0 && <span className="ml-1.5 shrink-0 text-sm font-extrabold text-money">{formatDollars(chore.dollarsCents)}</span>}
    </div>
  )
}

/** "+ Add": a one-off To do (name + gems, added right here) or a regular chore (the full chore editor). */
function AddSheet({ onClose, onRegular }: { onClose: () => void; onRegular: () => void }) {
  const mutations = useChoreMutations()
  const [text, setText] = useState('')
  const [gems, setGems] = useState(0)
  const add = (): void => {
    const title = text.trim()
    if (!title) return
    mutations.create.mutate({ title, starsValue: 0, coinsValue: gems, untilDone: true }, { onSuccess: onClose })
  }
  const option = (selected: boolean, title: string, sub: string, onClick: () => void, id: string) => (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`pressable flex flex-col gap-0.5 rounded-2xl border-2 px-4 py-3 text-left ${selected ? 'border-ember bg-ember-soft' : 'border-line bg-card'}`}
      data-add-kind={id}
    >
      <span className="text-base font-extrabold">{title}</span>
      <span className="text-xs font-bold text-ink-faint">{sub}</span>
    </button>
  )
  return (
    <BottomSheet onClose={onClose} label="Add">
      <div className="flex flex-col gap-4" data-add-sheet>
        <div className="flex items-center gap-2">
          <h2 className="flex-1 font-display text-xl font-semibold">Add</h2>
          <GhostButton onClick={onClose}>Close</GhostButton>
        </div>
        <div className="flex flex-col gap-2">
          {option(true, 'A to do', 'A one-off job. Stays on the list until someone does it.', () => {}, 'todo')}
          {option(false, 'A regular chore', 'Repeats: every day, some weekdays, or once. Pays bones, gems or dollars.', onRegular, 'chore')}
        </div>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            add()
          }}
          data-todo-add
        >
          <TextInput value={text} onChange={setText} placeholder="What needs doing?" autoFocus />
          <div className="flex items-center gap-3">
            <span className="flex-1 text-base font-bold text-ink-soft">Pays</span>
            <GemStepper value={gems} onChange={setGems} />
          </div>
          {mutations.create.error && <p className="text-sm font-bold text-ember-deep">{mutations.create.error.message}</p>}
          <PrimaryButton type="submit" disabled={text.trim() === '' || mutations.create.isPending}>
            Add to do
          </PrimaryButton>
        </form>
      </div>
    </BottomSheet>
  )
}

export function ChoresPage() {
  const today = useToday()
  const now = useNowTick()
  const { data: allDay = [], isPending } = useChoresDay(today)
  // AM / PM routines live on the tablet's own tabs (v0.8.200)
  const checklists = useChecklistsDay(today).data?.filter((c) => !c.slot) ?? []
  const { data: people = [] } = usePeople()
  const { data: balances = [] } = useBalances()
  const { data: allowances = [] } = useAllowances()
  const mutations = useChoreMutations()
  const [setupOpen, setSetupOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [newChore, setNewChore] = useState(false)
  const [showDone, setShowDone] = useState(false)
  // whose sheet is open: a kid, or 'all' (stars and gems for everyone at once)
  const [sheetFor, setSheetFor] = useState<string | 'all' | null>(null)
  // the chore whose "who did it?" picker is open — as it is now, so a counting sheet shows each tick
  const [claimingId, setClaimingId] = useState<string | null>(null)
  // Video Games tasks and checklist items live in their set's rows, not the plain chore list
  const claiming =
    allDay.find((c) => c.choreId === claimingId) ?? checklists.flatMap((cl) => cl.items).find((c) => c.choreId === claimingId) ?? null

  const kids = people.filter((p) => p.role === 'child')
  const shown = kids.length > 0 ? kids : people
  const bal = (id: string) => balances.find((b) => b.personId === id)
  const starsOf = (id: string): number => bal(id)?.balance ?? 0
  const gemsOf = (id: string): number => bal(id)?.coins ?? 0
  const dollarsOf = (id: string): number => bal(id)?.dollars ?? 0
  const allowanceOf = (id: string): AllowanceDto | null => allowances.find((a) => a.personId === id) ?? null

  // To dos (shown until 10 minutes after they're ticked) first, then the regular chores A–Z
  const todos = sortDayChores(allDay.filter((c) => c.untilDone && stillShown(c, now)))
  const chores = sortDayChores(allDay.filter((c) => !c.untilDone))
  const left = [...todos, ...chores].filter((c) => !c.completed)
  const done = [...todos, ...chores].filter((c) => c.completed)
  const sheetKid = sheetFor && sheetFor !== 'all' ? people.find((p) => p.id === sheetFor) : null

  const row = (c: DayChoreDto) =>
    c.untilDone ? (
      <TodoRow key={c.choreId} todo={c} people={people} today={today} onClaim={setClaimingId} />
    ) : c.mode !== 'anyone' ? (
      <EachChoreRow key={c.choreId} chore={c} people={people} date={today} onCount={() => setClaimingId(c.choreId)} />
    ) : (
      <AnyoneChoreRow key={c.choreId} chore={c} people={people} today={today} onClaim={setClaimingId} />
    )

  return (
    <div className="flex flex-col gap-4">
      {/* What waits for a parent (sign-offs, Shop requests) is on the Today tab (OPE-25). */}
      {shown.map((kid) => (
        <KidCard
          key={kid.id}
          kid={kid}
          stars={starsOf(kid.id)}
          gems={gemsOf(kid.id)}
          dollars={dollarsOf(kid.id)}
          allowance={allowanceOf(kid.id)}
          day={allDay}
          checklists={checklists}
          today={today}
          onOpen={() => setSheetFor(kid.id)}
          onCount={setClaimingId}
        />
      ))}
      {shown.length > 1 && (
        <button
          type="button"
          onClick={() => setSheetFor('all')}
          className="pressable -mt-1 self-center px-3 py-1 text-sm font-extrabold text-ink-soft"
          data-balance-row="all"
        >
          Bones &amp; gems for everyone at once ›
        </button>
      )}

      <Card>
        <div data-still-to-do>
          <div className="mb-1 flex items-baseline gap-2.5">
            <h2 className="flex-1 truncate font-display text-xl font-semibold">Still to do today</h2>
            {!isPending && <span className="text-sm font-extrabold text-ink-faint">{left.length === 0 ? 'all done' : `${left.length} left`}</span>}
          </div>
          {isPending && <EmptyNote>Loading…</EmptyNote>}
          {!isPending && left.length === 0 && (
            <EmptyNote>{done.length > 0 ? 'Everything is done for today.' : 'No chores today.'}</EmptyNote>
          )}
          {left.map(row)}
          {checklists.length > 0 && <p className="pt-2 text-xs font-semibold text-ink-faint">Checklist steps are ticked from each kid's card.</p>}
          {done.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowDone(!showDone)}
                aria-expanded={showDone}
                className="pressable mt-1 flex w-full items-center gap-2 py-2 text-left text-sm font-extrabold text-ink-soft"
                data-show-done
              >
                <span className="flex-1">Done today ({done.length})</span>
                <span className={`text-lg transition-transform ${showDone ? 'rotate-90' : ''}`}>›</span>
              </button>
              {showDone && <div data-done-list>{done.map(row)}</div>}
            </>
          )}
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="pressable mt-3 flex min-h-12 w-full items-center justify-center rounded-2xl border-2 border-dashed border-line text-base font-extrabold text-ink-soft"
            data-add-button
          >
            + Add a chore or to do
          </button>
        </div>
      </Card>

      <button
        type="button"
        onClick={() => setSetupOpen(true)}
        className="pressable flex min-h-12 items-center gap-2 rounded-2xl border-2 border-line px-4 text-left text-base font-extrabold text-ink-soft"
        data-manage-section="closed"
      >
        <span className="flex-1">Set up chores, rewards &amp; more</span>
        <span className="text-xl">›</span>
      </button>

      {claiming && (
        <ClaimSheet
          chore={claiming}
          people={people}
          onClose={() => setClaimingId(null)}
          onPick={(personId) => {
            // a counting sheet stays open for the next one
            if (!isCounted(claiming)) setClaimingId(null)
            mutations.complete.mutate({ choreId: claiming.choreId, date: today, personId })
          }}
          onUndo={(personId) => mutations.uncomplete.mutate({ choreId: claiming.choreId, date: today, ...(personId ? { personId } : {}) })}
        />
      )}
      {sheetFor && (sheetFor === 'all' || sheetKid) && (
        <KidSheet
          who={sheetFor === 'all' ? 'all' : sheetKid!}
          kids={shown}
          starsOf={starsOf}
          gemsOf={gemsOf}
          dollarsOf={dollarsOf}
          allowance={sheetKid ? allowanceOf(sheetKid.id) : null}
          onClose={() => setSheetFor(null)}
        />
      )}
      {adding && (
        <AddSheet
          onClose={() => setAdding(false)}
          onRegular={() => {
            setAdding(false)
            setNewChore(true)
          }}
        />
      )}
      {newChore && <ChoreSheet chore="new" people={people} onClose={() => setNewChore(false)} />}
      {setupOpen && <SetupPage people={people} onClose={() => setSetupOpen(false)} />}
    </div>
  )
}
