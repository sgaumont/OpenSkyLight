/**
 * Pictures for routine steps (v0.8.200). Only emoji Windows 10 draws: newer ones (🪥 toothbrush,
 * 🪙 coin) show as an empty box on the tablet, so they aren't offered.
 */
export const ROUTINE_ICONS = [
  '🛏️', '👕', '🧦', '🥣', '🦷', '🚽', '🧼', '🚿', '🛁', '💇', '🎒', '👟', '🧥', '🧤',
  '📚', '📖', '✏️', '🎹', '🐱', '🐶', '🍽️', '🧹', '🧸', '💊', '💧', '🙏', '💤', '⭐'
] as const

/** A starting point for each slot, so a new routine isn't empty. */
export const ROUTINE_TEMPLATES: Record<'am' | 'pm', { title: string; icon: string; timerMinutes?: number }[]> = {
  am: [
    { title: 'Make bed', icon: '🛏️' },
    { title: 'Get dressed', icon: '👕' },
    { title: 'Breakfast', icon: '🥣' },
    { title: 'Brush teeth', icon: '🦷', timerMinutes: 2 },
    { title: 'Pack backpack', icon: '🎒' },
    { title: 'Shoes & coat', icon: '👟' }
  ],
  pm: [
    { title: 'Tidy room', icon: '🧸' },
    { title: 'Bath or shower', icon: '🛁' },
    { title: 'Pyjamas', icon: '👕' },
    { title: 'Brush teeth', icon: '🦷', timerMinutes: 2 },
    { title: 'Read a book', icon: '📖', timerMinutes: 15 },
    { title: 'Lights out', icon: '💤' }
  ]
}

export const ROUTINE_TITLES: Record<'am' | 'pm', string> = { am: 'Morning routine', pm: 'Bedtime routine' }
