import { useState, type ReactNode } from 'react'
import type { PersonDto } from '@shared/types'
import { useAllowances, useBinStatus, useChecklists, useChores, useRewards } from '../api/hooks'
import { Card, PersonAvatar } from '../components/ui'
import { useBackHandler } from '../lib/backButton'
import { ChecklistList, ChoreList, RewardsCard } from './choreSetup'
import { RoutinesCard } from './RoutinesCard'
import { BinsCard } from './BinsCard'
import { AllowanceEditor, allowanceLine } from './MoneyPanel'

type Section = 'chores' | 'checklists' | 'routines' | 'rewards' | 'allowances' | 'bins'

const TITLES: Record<Section, string> = {
  chores: 'Chores',
  checklists: 'Checklists',
  routines: 'Morning & evening routines',
  rewards: 'Shop rewards',
  allowances: 'Allowances',
  bins: 'Bin day'
}

/**
 * The Chores tab's Set up page: full screen, slid up from the bottom, over the tabs. A list of what
 * parents set up now and then; each row opens its own screen. Android back (or ‹) steps back to the
 * list, then closes it.
 */
export function SetupPage({ people, onClose }: { people: PersonDto[]; onClose: () => void }) {
  const [section, setSection] = useState<Section | null>(null)
  const back = (): void => (section ? setSection(null) : onClose())
  useBackHandler(true, back)
  return (
    <div
      className="animate-slide-up fixed inset-0 z-40 flex flex-col bg-paper"
      data-no-swipe
      data-setup-page={section ?? 'list'}
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className="flex min-h-14 shrink-0 items-center gap-1 border-b border-line/60 px-2">
        <button
          type="button"
          onClick={back}
          aria-label={section ? 'Back to Set up' : 'Back to Chores'}
          className="pressable flex h-11 w-11 items-center justify-center rounded-full text-3xl font-bold text-ink-soft"
          data-setup-back
        >
          ‹
        </button>
        <h1 className="min-w-0 flex-1 truncate font-display text-xl font-semibold">{section ? TITLES[section] : 'Set up'}</h1>
      </div>
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      >
        {section === null && <SetupList people={people} onOpen={setSection} />}
        {section === 'chores' && <ChoreList people={people} />}
        {section === 'checklists' && <ChecklistList people={people} />}
        {section === 'routines' && <RoutinesCard people={people} />}
        {section === 'rewards' && <RewardsCard />}
        {section === 'allowances' && <Allowances people={people} />}
        {section === 'bins' && <BinsCard />}
      </div>
    </div>
  )
}

function SetupList({ people, onOpen }: { people: PersonDto[]; onOpen: (s: Section) => void }) {
  const { data: chores = [] } = useChores()
  const { data: lists = [] } = useChecklists()
  const { data: rewards = [] } = useRewards()
  const { data: allowances = [] } = useAllowances()
  const { data: bins } = useBinStatus()
  const kids = people.filter((p) => p.role === 'child')
  const allowanceSummary =
    kids
      .map((k) => {
        const a = allowances.find((x) => x.personId === k.id)
        return a ? `${k.name} ${allowanceLine(a)?.replace(' every ', ' ')}` : null
      })
      .filter(Boolean)
      .join(' · ') || 'A weekly amount for each kid'
  const row = (s: Section, sub: string, count?: number): ReactNode => (
    <button
      key={s}
      type="button"
      onClick={() => onOpen(s)}
      className="pressable flex min-h-16 w-full items-center gap-3 border-b border-line/60 py-2 text-left last:border-0"
      data-setup-row={s}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-base font-extrabold">{TITLES[s]}</span>
        <span className="block truncate text-xs font-bold text-ink-faint">{sub}</span>
      </span>
      {count !== undefined && (
        <span className="flex h-6 min-w-7 shrink-0 items-center justify-center rounded-full bg-paper-deep px-1.5 text-xs font-extrabold text-ink-soft">
          {count}
        </span>
      )}
      <span className="shrink-0 text-xl font-bold text-ink-faint">›</span>
    </button>
  )
  return (
    <Card>
      {row('chores', 'Add, change, pause or delete regular chores', chores.filter((c) => !c.untilDone).length)}
      {row('checklists', 'Sets of steps a parent signs off, like Clean room', lists.filter((c) => !c.slot).length)}
      {row('routines', "Each kid's AM / PM steps on the tablet", lists.filter((c) => c.slot).length)}
      {row('rewards', 'What kids can spend bones and gems on', rewards.length)}
      {kids.length > 0 && row('allowances', allowanceSummary)}
      {row('bins', bins?.configured ? `City pickup calendar · ${bins.coins} gems for taking them out` : 'Not set up yet')}
    </Card>
  )
}

/** Each kid's weekly allowance; tap one to change it. */
function Allowances({ people }: { people: PersonDto[] }) {
  const kids = people.filter((p) => p.role === 'child')
  const { data: allowances = [] } = useAllowances()
  const [open, setOpen] = useState<string | null>(null)
  return (
    <Card>
      <div data-setup-allowances>
        {kids.map((k) => {
          const a = allowances.find((x) => x.personId === k.id) ?? null
          return (
            <div key={k.id} className="border-b border-line/60 py-2 last:border-0">
              <button
                type="button"
                onClick={() => setOpen(open === k.id ? null : k.id)}
                aria-expanded={open === k.id}
                className="pressable flex min-h-12 w-full items-center gap-2.5 text-left"
                data-allowance-row={k.id}
              >
                <PersonAvatar name={k.name} color={k.color} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-bold">{k.name}</span>
                  <span className="block truncate text-xs font-bold text-ink-faint">{allowanceLine(a) ?? 'No weekly allowance'}</span>
                </span>
                <span className={`text-xl font-bold text-ink-faint transition-transform ${open === k.id ? 'rotate-90' : ''}`}>›</span>
              </button>
              {open === k.id && (
                <div className="mt-2 rounded-2xl bg-panel p-1">
                  <AllowanceEditor person={k} allowance={a} onSaved={() => setOpen(null)} />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </Card>
  )
}
