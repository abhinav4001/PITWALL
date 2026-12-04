import React from 'react'
import { BrandLogo } from './BrandLogo'
import type { AppView } from './Masthead'
import { ContourBackdrop } from './ui/ContourBackdrop'

export function EditorialFooter({
  onNavigate,
}: {
  onNavigate: (view: AppView) => void
}) {
  const go = (view: AppView) => {
    onNavigate(view)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <footer className="relative z-40 bg-[var(--accent)] p-4">
      <div className="relative overflow-hidden bg-[var(--surface-black)] text-[var(--foreground-on-dark)] p-6 sm:p-10 lg:p-14">
        <ContourBackdrop tone="dark" />

        <div className="relative z-10 max-w-7xl mx-auto space-y-12">
          {/* Top Row */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-on-dark)] pb-6">
            <button
              type="button"
              onClick={() => go('home')}
              aria-label="PitWall Home"
              className="cursor-pointer focus:outline-none"
            >
              <BrandLogo tone="dark" className="h-7 w-auto" />
            </button>
            <p className="font-sans text-xs font-medium uppercase tracking-[0.2em] text-[var(--accent-badge)]">
              KEEP PUSHING FORWARD.
            </p>
          </div>

          {/* Middle Navigation Column */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-end">
            <nav aria-label="Footer navigation" className="md:col-span-7 flex flex-col gap-2">
              {(
                [
                  { id: 'home', label: 'NEXT RACE' },
                  { id: 'championship', label: 'CHAMPIONSHIP' },
                  { id: 'telemetry', label: 'GP TELEMETRY' },
                  { id: 'comms', label: 'RADIO & FLAGS' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => go(item.id)}
                  className="text-left font-display text-4xl sm:text-5xl font-bold uppercase tracking-tight leading-[0.95] text-[var(--foreground-on-dark)] hover:text-[var(--accent)] transition-colors cursor-pointer w-fit"
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="md:col-span-5 space-y-3 text-xs text-[var(--foreground-on-dark-muted)]">
              <p className="uppercase tracking-[0.14em] text-[var(--foreground-on-dark)] font-medium">
                PITWALL TELEMETRY &amp; STRATEGY
              </p>
              <p className="leading-relaxed">
                Real-time Formula 1 schedule, championship probability modeling, windowed
                OpenF1 car telemetry, Pirelli stint degradation, and FIA race control.
              </p>
            </div>
          </div>

          {/* Bottom Attribution Row */}
          <div className="border-t border-[var(--border-on-dark)] pt-6 flex flex-wrap items-center justify-between gap-4 text-[11px] uppercase tracking-[0.14em] text-[var(--foreground-on-dark-muted)]">
            <span>PITWALL F1 · JOLPICA-F1 &amp; OPENF1 DATA</span>
            <div className="flex items-center gap-6">
              <button
                type="button"
                onClick={() => go('telemetry')}
                className="hover:text-[var(--accent)] transition-colors cursor-pointer"
              >
                TELEMETRY
              </button>
              <button
                type="button"
                onClick={() => go('championship')}
                className="hover:text-[var(--accent)] transition-colors cursor-pointer"
              >
                STANDINGS
              </button>
              <button
                type="button"
                onClick={() => go('comms')}
                className="hover:text-[var(--accent)] transition-colors cursor-pointer"
              >
                RACE CONTROL
              </button>
            </div>
          </div>
        </div>
      </div>
    </footer>
  )
}
