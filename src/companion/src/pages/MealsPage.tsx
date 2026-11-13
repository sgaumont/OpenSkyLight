import { useState } from 'react'
import { DateTime } from 'luxon'
import { MEAL_SLOTS, type MealSlotKind } from '@shared/types'
import { useMealMutations, useMeals, useToday } from '../api/hooks'
import { Card, PrimaryButton, TextInput } from '../components/ui'

const SLOT_COLORS: Record<MealSlotKind, string> = {
  breakfast: '#FFB224',
  lunch: '#46A758',
  dinner: '#D95B3A',
  snack: '#6E56CF'
}

/**
 * The week's meals: a strip of seven day buttons (today + 6; a dot = something planned that day),
 * then just the picked day's breakfast / lunch / dinner / snack to read or edit. Was seven stacked
 * day cards (~1,800 px of scrolling) until v0.8.186.
 */
export function MealsPage() {
  const today = DateTime.fromISO(useToday())
  const start = today.toISODate()!
  const end = today.plus({ days: 6 }).toISODate()!
  const { data: meals = [] } = useMeals(start, end)
  const mutations = useMealMutations()
  const [editing, setEditing] = useState<{ date: string; slot: MealSlotKind; text: string } | null>(null)
  // 0 = today … 6
  const [picked, setPicked] = useState(0)

  const mealFor = (date: string, slot: MealSlotKind): string | null =>
    meals.find((m) => m.date === date && m.slot === slot)?.text ?? null

  const save = (): void => {
    if (!editing) return
    const text = editing.text.trim()
    mutations.set.mutate({ date: editing.date, slot: editing.slot, text: text === '' ? null : text })
    setEditing(null)
  }

  const days = Array.from({ length: 7 }, (_, i) => today.plus({ days: i }))
  const day = days[Math.min(picked, 6)]
  const date = day.toISODate()!
  const i = Math.min(picked, 6)

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Pick a day" data-meal-days>
        {days.map((d, n) => {
          const iso = d.toISODate()!
          const planned = meals.some((m) => m.date === iso && m.text)
          const on = n === i
          return (
            <button
              key={iso}
              type="button"
              aria-pressed={on}
              aria-label={`${n === 0 ? 'Today' : d.toFormat('cccc')} ${d.toFormat('LLL d')}${planned ? ', has meals' : ''}`}
              onClick={() => {
                setPicked(n)
                setEditing(null)
              }}
              className={`pressable flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-2xl shadow-card ${
                on ? 'bg-ember text-white' : 'bg-card text-ink'
              }`}
              data-meal-day={iso}
            >
              <span className={`text-[11px] font-extrabold ${on ? 'text-white' : 'text-ink-faint'}`}>
                {n === 0 ? 'Today' : d.toFormat('ccc')}
              </span>
              <span className="text-lg leading-none font-extrabold tabular-nums">{d.toFormat('d')}</span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${planned ? (on ? 'bg-white' : 'bg-ember') : 'bg-transparent'}`}
                aria-hidden="true"
              />
            </button>
          )
        })}
      </div>
      <Card key={date}>
        <h2 className="mb-1 font-display text-xl font-semibold">
          {i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : day.toFormat('cccc')}
          <span className="ml-2 text-base font-bold text-ink-faint">{day.toFormat('LLL d')}</span>
        </h2>
        {MEAL_SLOTS.map((slot) => {
          const text = mealFor(date, slot)
          const isEditing = editing?.date === date && editing.slot === slot
          return (
            <div key={slot} className="flex min-h-11 items-center gap-3 border-b border-line/60 last:border-0">
              <span className="w-20 shrink-0 text-sm font-extrabold uppercase" style={{ color: SLOT_COLORS[slot] }}>
                {slot}
              </span>
              {isEditing ? (
                <form
                  className="flex min-w-0 flex-1 gap-2 py-1"
                  onSubmit={(e) => {
                    e.preventDefault()
                    save()
                  }}
                >
                  <TextInput
                    value={editing.text}
                    onChange={(t) => setEditing({ ...editing, text: t })}
                    placeholder="What's cooking?"
                    autoFocus
                  />
                  <PrimaryButton type="submit">Save</PrimaryButton>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditing({ date, slot, text: text ?? '' })}
                  className="pressable min-w-0 flex-1 py-2 text-left text-base font-semibold"
                >
                  {text ?? <span className="text-ink-faint">Add…</span>}
                </button>
              )}
            </div>
          )
        })}
      </Card>
    </div>
  )
}
