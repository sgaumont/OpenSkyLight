import type { ReactNode, SVGProps } from 'react'
import { useBackHandler } from '../lib/backButton'

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-card bg-card p-4 shadow-card ${className}`}>{children}</div>
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="mb-2 text-xs font-extrabold tracking-wider text-ink-faint uppercase">{children}</div>
}

/** Big round tap target for checking things off. */
export function CheckCircle({
  checked,
  color,
  onTap,
  label
}: {
  checked: boolean
  color?: string
  onTap: () => void
  label: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onTap}
      className="pressable flex h-11 w-11 shrink-0 items-center justify-center"
    >
      <span
        className={`flex h-7 w-7 items-center justify-center rounded-full border-2 transition-colors ${
          checked ? 'border-transparent text-white' : 'border-line bg-transparent'
        }`}
        style={checked ? { backgroundColor: color ?? 'var(--color-ember)' } : undefined}
      >
        {checked && (
          <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M3 8.5 6.5 12 13 4.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
    </button>
  )
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
}

export function textOn(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#34302a' : '#ffffff'
}

export function PersonAvatar({ name, color, size = 'md' }: { name: string; color: string; size?: 'sm' | 'md' }) {
  const cls = size === 'sm' ? 'h-6 w-6 text-[10px]' : 'h-9 w-9 text-sm'
  return (
    <span
      className={`flex ${cls} shrink-0 items-center justify-center rounded-full font-extrabold`}
      style={{ backgroundColor: color, color: textOn(color) }}
    >
      {initials(name)}
    </span>
  )
}

export function PrimaryButton({
  children,
  onClick,
  disabled,
  type = 'button'
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  type?: 'button' | 'submit'
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className="pressable min-h-11 rounded-xl bg-ember px-4 text-base font-extrabold text-white disabled:opacity-40"
    >
      {children}
    </button>
  )
}

export function GhostButton({
  children,
  onClick,
  type = 'button'
}: {
  children: ReactNode
  onClick?: () => void
  type?: 'button' | 'submit'
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      className="pressable min-h-11 rounded-xl bg-paper-deep px-4 text-base font-extrabold text-ink-soft"
    >
      {children}
    </button>
  )
}

export function TextInput({
  value,
  onChange,
  placeholder,
  autoFocus,
  inputMode
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  autoFocus?: boolean
  inputMode?: 'text' | 'numeric' | 'decimal'
}) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      autoFocus={autoFocus}
      inputMode={inputMode}
      enterKeyHint="done"
      className="min-h-11 w-full min-w-0 rounded-xl border border-line bg-paper px-3 text-base font-semibold outline-none placeholder:text-ink-faint focus:border-ember"
    />
  )
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-base font-semibold text-ink-faint">{children}</p>
}

/** A blue gem, sized to the text around it — the gems currency's mark (same as the kiosk's). */
export function GemIcon({ className = '', ...p }: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden className={`inline-block shrink-0 align-[-0.25em] ${className}`} {...p}>
      <path d="M7 3h10l5 6-10 12L2 9Z" fill="#3FA9F5" stroke="#1C5FA8" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M2.4 9h19.2M7 3l2.5 6L12 3l2.5 6L17 3M9.5 9 12 20.6 14.5 9" fill="none" stroke="#1C5FA8" strokeWidth="1.1" strokeLinejoin="round" />
      <path d="M5.2 8.2 7 4.6" fill="none" stroke="#D6F0FF" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

/** A green $ disc, sized to the text around it — dollars, real money owed (same as the kiosk's). */
export function DollarIcon({ className = '', ...p }: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden className={`inline-block shrink-0 align-[-0.25em] ${className}`} {...p}>
      <circle cx="12" cy="12" r="10" fill="#2E9E5B" stroke="#1E6B3D" strokeWidth="1.5" />
      <path d="M14.9 8.6c-.5-1-1.6-1.6-2.9-1.6-1.7 0-2.9.9-2.9 2.2 0 3 6 1.6 6 4.6 0 1.4-1.3 2.3-3.1 2.3-1.4 0-2.6-.6-3.1-1.7M12 5.6v12.8" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

/** the bone for bones (stored as stars), the gem for gems (stored as 'coins'), $ for dollars. */
export function CurrencyIcon({ currency, ...p }: SVGProps<SVGSVGElement> & { currency: 'stars' | 'coins' | 'dollars' }) {
  return currency === 'coins' ? <GemIcon {...p} /> : currency === 'dollars' ? <DollarIcon {...p} /> : <BoneIcon {...p} />
}

/** A bone, sized to the text around it — the bones currency (stored as stars)'s mark (same as the kiosk's). */
export function BoneIcon({ className = '', ...p }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1.2em"
      height="1.2em"
      fill="currentColor"
      fillRule="evenodd"
      aria-hidden
      className={`inline-block shrink-0 align-[-0.25em] ${className}`}
      {...p}
    >
      <g transform="rotate(-35 12 12)">
        <rect x="5" y="9.7" width="14" height="4.6" rx="1" />
        <circle cx="5" cy="9.4" r="2.9" />
        <circle cx="5" cy="14.6" r="2.9" />
        <circle cx="19" cy="9.4" r="2.9" />
        <circle cx="19" cy="14.6" r="2.9" />
      </g>
    </svg>
  )
}

/** A bottom sheet over a dimmed page; tapping outside it (or Android back) closes it. */
export function BottomSheet({ onClose, children, label }: { onClose: () => void; children: ReactNode; label?: string }) {
  useBackHandler(true, onClose)
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={onClose} role="presentation">
      <div
        role="dialog"
        aria-label={label}
        className="max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl bg-card p-5"
        style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}

/** An Android-style on/off switch with its label on the left (the whole row is the tap target). */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: ReactNode }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="pressable flex min-h-12 w-full items-center gap-3 rounded-xl px-1 text-left text-base font-bold text-ink"
    >
      <span className="min-w-0 flex-1">{label}</span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${checked ? 'bg-ember' : 'bg-line'}`} aria-hidden="true">
        <span
          className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow-card transition-transform ${checked ? 'translate-x-5' : ''}`}
        />
      </span>
    </button>
  )
}
