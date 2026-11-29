import React from 'react'
import { IconAlert, IconRefresh } from './Icons'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--pw-accent)] text-white border border-transparent hover:brightness-110 focus-visible:ring-2 focus-visible:ring-[var(--pw-accent)]/50',
  secondary:
    'bg-[var(--pw-surface-2)] text-[var(--pw-text-strong)] border border-[var(--pw-border)] hover:bg-[var(--pw-surface-hover)] hover:border-[var(--pw-border-strong)] focus-visible:ring-2 focus-visible:ring-slate-400/40',
  ghost:
    'bg-transparent text-[var(--pw-text-muted)] border border-transparent hover:text-[var(--pw-text-strong)] hover:bg-[var(--pw-surface-2)] focus-visible:ring-2 focus-visible:ring-slate-400/40',
  danger:
    'bg-red-600/15 text-red-400 light:text-red-700 border border-red-500/30 hover:bg-red-600/25 focus-visible:ring-2 focus-visible:ring-red-500/40',
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-md',
  md: 'h-9 px-4 text-sm gap-2 rounded-lg',
  lg: 'h-11 px-5 text-sm gap-2 rounded-lg',
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading
  return (
    <button
      disabled={isDisabled}
      className={`inline-flex items-center justify-center font-medium transition-[background-color,border-color,transform,opacity] duration-150 cursor-pointer select-none focus:outline-none active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading && (
        <span
          className="w-3.5 h-3.5 border-2 border-current/30 border-t-current rounded-full animate-spin"
          aria-hidden="true"
        />
      )}
      {children}
    </button>
  )
}

type BadgeVariant = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'gold'

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  neutral: 'bg-[var(--pw-surface-2)] text-[var(--pw-text-muted)] border-[var(--pw-border)]',
  accent: 'bg-[var(--pw-accent)]/12 text-[var(--pw-accent)] border-[var(--pw-accent)]/30',
  success: 'bg-emerald-500/12 text-emerald-400 light:text-emerald-700 border-emerald-500/25',
  warning: 'bg-amber-500/12 text-amber-400 light:text-amber-700 border-amber-500/25',
  danger: 'bg-red-500/12 text-red-400 light:text-red-700 border-red-500/25',
  gold: 'bg-yellow-500/12 text-yellow-400 light:text-yellow-700 border-yellow-500/30',
}

export function Badge({
  variant = 'neutral',
  className = '',
  children,
}: {
  variant?: BadgeVariant
  className?: string
  children: React.ReactNode
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-xs font-medium tabular-nums ${BADGE_CLASSES[variant]} ${className}`}
    >
      {children}
    </span>
  )
}

export function Card({
  className = '',
  children,
  style,
}: {
  className?: string
  children: React.ReactNode
  style?: React.CSSProperties
}) {
  return (
    <div
      style={style}
      className={`rounded-xl border border-[var(--pw-border)] bg-[var(--pw-surface)] ${className}`}
    >
      {children}
    </div>
  )
}

export interface TabOption<T extends string> {
  id: T
  label: string
  badge?: string | number
}

export function TabBar<T extends string>({
  tabs,
  active,
  onChange,
  className = '',
}: {
  tabs: TabOption<T>[]
  active: T
  onChange: (id: T) => void
  className?: string
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex items-center gap-1 p-1 rounded-lg border border-[var(--pw-border)] bg-[var(--pw-surface)] ${className}`}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === active
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pw-accent)]/50 ${
              isActive
                ? 'bg-[var(--pw-surface-2)] text-[var(--pw-text-strong)] shadow-xs'
                : 'text-[var(--pw-text-muted)] hover:text-[var(--pw-text-strong)]'
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge !== undefined && (
              <span className="font-mono text-[11px] text-[var(--pw-text-dim)] tabular-nums">
                {tab.badge}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return (
    <div
      className={`rounded-md bg-[var(--pw-surface-2)] animate-pulse ${className}`}
      aria-hidden="true"
    />
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-[var(--pw-border)] bg-[var(--pw-surface)] px-6 py-10 text-center">
      <p className="text-sm font-medium text-[var(--pw-text-strong)]">{title}</p>
      {description && (
        <p className="text-xs text-[var(--pw-text-muted)] max-w-md">{description}</p>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function ErrorState({
  title = 'Unable to load data',
  reason,
  onRetry,
}: {
  title?: string
  reason?: string
  onRetry?: () => void
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-red-500/25 bg-red-500/5 px-6 py-8 text-center">
      <IconAlert className="w-5 h-5 text-red-400" />
      <div className="space-y-1">
        <p className="text-sm font-medium text-[var(--pw-text-strong)]">{title}</p>
        {reason && <p className="font-mono text-xs text-[var(--pw-text-muted)]">{reason}</p>}
      </div>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          <IconRefresh className="w-3.5 h-3.5" />
          <span>Retry</span>
        </Button>
      )}
    </div>
  )
}
