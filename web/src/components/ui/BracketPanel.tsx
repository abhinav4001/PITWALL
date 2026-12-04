import React from 'react'

export interface BracketPanelProps {
  children: React.ReactNode
  variant?: 'transparent' | 'dark' | 'light'
  bracketColor?: string
  className?: string
}

const VARIANT_BG: Record<NonNullable<BracketPanelProps['variant']>, string> = {
  transparent: 'bg-transparent',
  dark: 'bg-[var(--surface-dark)] text-[var(--foreground-on-dark)]',
  light: 'bg-[var(--background)] text-[var(--foreground)]',
}

function Corner({
  position,
  color,
}: {
  position: 'tl' | 'tr' | 'bl' | 'br'
  color: string
}) {
  const posClass =
    position === 'tl'
      ? 'top-0 left-0 rotate-0'
      : position === 'tr'
        ? 'top-0 right-0 rotate-90'
        : position === 'br'
          ? 'bottom-0 right-0 rotate-180'
          : 'bottom-0 left-0 -rotate-90'

  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 10 10"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none absolute ${posClass}`}
    >
      <path d="M0 0.5H10V10.5" stroke={color} strokeWidth="1" />
    </svg>
  )
}

export function BracketPanel({
  children,
  variant = 'transparent',
  bracketColor = 'var(--accent)',
  className = '',
}: BracketPanelProps) {
  return (
    <div className={`relative ${VARIANT_BG[variant]} ${className}`}>
      <Corner position="tl" color={bracketColor} />
      <Corner position="tr" color={bracketColor} />
      <Corner position="bl" color={bracketColor} />
      <Corner position="br" color={bracketColor} />
      {children}
    </div>
  )
}
