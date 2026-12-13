import React, { useEffect, useState } from 'react'
import {
  api,
  isUnavailable,
  type ChampionshipHubResponse,
  type ConstructorStanding,
  type DriverStanding,
} from '../lib/api'
import { useAuth } from '../lib/auth'
import { getTeamToken } from '../lib/teams'
import { TeamLogo } from './TeamLogo'
import { BracketPanel } from './ui/BracketPanel'
import { ChamferButton } from './ui/ChamferButton'
import { ContourBackdrop } from './ui/ContourBackdrop'
import { IconTrophy } from './ui/Icons'
import { ErrorState, Skeleton } from './ui/Primitives'

type StandingsTab = 'drivers' | 'constructors' | 'split'

function matchesFavDriver(fav: string | null | undefined, code: string, name: string): boolean {
  const f = fav?.trim().toLowerCase()
  if (!f) return false
  const c = code.trim().toLowerCase()
  const n = name.trim().toLowerCase()
  if (f === c || f === n) return true
  const last = f.split(/\s+/).pop() ?? ''
  return last.length >= 3 && n.includes(last)
}

function matchesFavTeam(fav: string | null | undefined, teamName: string): boolean {
  const f = fav?.trim().toLowerCase()
  if (!f) return false
  const t = teamName.trim().toLowerCase()
  return f === t || t.includes(f) || f.includes(t) || getTeamToken(f).id === getTeamToken(t).id
}

function DeltaCell({ delta }: { delta?: number }) {
  const val = delta ?? 0
  if (val > 0) {
    return (
      <span className="font-sans text-xs font-medium text-emerald-400 tabular-nums">
        +{val}
      </span>
    )
  }
  if (val < 0) {
    return (
      <span className="font-sans text-xs font-medium text-red-400 tabular-nums">
        {val}
      </span>
    )
  }
  return <span className="text-xs text-[rgb(255_255_255/0.35)] tabular-nums">—</span>
}

function TitleStatusBadge({
  status,
  probability,
  championLabel = '2026 CHAMPION',
}: {
  status?: 'clinched' | 'in_contention' | 'eliminated'
  probability?: number
  championLabel?: string
}) {
  if (status === 'clinched') {
    return (
      <span className="pw-gold-shimmer inline-flex items-center gap-1.5 px-2.5 py-0.5 border border-[#F3C85A]/75 bg-gradient-to-r from-[#FFF3C4]/15 via-[#E5B842]/20 to-[#B8860B]/15 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#FFF0B3] shadow-[0_0_12px_rgba(229,184,66,0.2)] tabular-nums">
        <IconTrophy className="w-3 h-3 text-[#FFD970]" />
        <span>{championLabel}</span>
      </span>
    )
  }
  if (status === 'eliminated') {
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-[11px] font-medium uppercase tracking-[0.1em] text-[var(--foreground-on-dark-faint)] tabular-nums">
        ELIMINATED · 0%
      </span>
    )
  }
  const pct = probability ?? 0
  return (
    <div className="inline-flex items-center gap-2.5">
      <div className="w-16 h-1.5 bg-[var(--surface-dark-raised)] overflow-hidden">
        <div
          className="h-full bg-[var(--accent)]"
          style={{ width: `${Math.min(100, Math.max(3, pct))}%` }}
        />
      </div>
      <span className="text-xs font-medium text-[var(--foreground-on-dark)] tabular-nums">
        {pct.toFixed(1)}%
      </span>
    </div>
  )
}

function LeaderSpotlight({
  title,
  championBadge,
  name,
  subtitle,
  points,
  wins,
  leadMargin,
  teamName,
  teamLogoKey,
  isClinched,
  driverNumber,
}: {
  title: string
  championBadge: string
  name: string
  subtitle: string
  points: number
  wins: number
  leadMargin: number
  teamName: string
  teamLogoKey: string
  isClinched: boolean
  driverNumber?: number
}) {
  const team = getTeamToken(teamName)
  return (
    <BracketPanel
      variant="dark"
      bracketColor={isClinched ? '#F3C85A' : 'var(--accent)'}
      className={`p-6 border ${
        isClinched
          ? 'pw-gold-shimmer pw-champion-card'
          : 'border-[var(--border-on-dark)]'
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] ${
                isClinched ? 'text-[#FFE89E]' : 'text-[var(--accent)]'
              }`}
            >
              <IconTrophy className={`w-3.5 h-3.5 ${isClinched ? 'text-[#FFD970]' : ''}`} />
              <span>{isClinched ? championBadge : title}</span>
            </span>
            <span
              className={`px-2 py-0.5 border text-[10px] font-bold uppercase tracking-[0.12em] ${
                isClinched
                  ? 'bg-gradient-to-b from-[#FFF3C4]/25 to-[#D4A024]/25 border-[#F3C85A]/80 text-[#FFF3C4] shadow-[inset_0_1px_0_rgba(255,244,196,0.3)]'
                  : 'bg-[var(--surface-dark-raised)] border-[var(--border-on-dark)] text-[var(--foreground-on-dark)]'
              }`}
            >
              P1
            </span>
          </div>

          <div className="flex items-center gap-3">
            <span
              className="w-1 h-10 shrink-0"
              style={{ backgroundColor: team.color }}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="flex items-baseline gap-2.5">
                <h3 className="font-display text-2xl sm:text-3xl font-bold uppercase text-[var(--foreground-on-dark)] truncate">
                  {name}
                </h3>
                {driverNumber ? (
                  <span className="text-xs font-medium text-[var(--foreground-on-dark-muted)] tabular-nums">
                    #{driverNumber}
                  </span>
                ) : null}
              </div>
              <p className="text-xs uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)] truncate">
                {subtitle}
              </p>
            </div>
          </div>
        </div>

        <TeamLogo teamKey={teamLogoKey} className="w-10 h-10 shrink-0" />
      </div>

      <dl className="grid grid-cols-3 gap-4 mt-5 pt-4 border-t border-[var(--border-on-dark)]">
        <div>
          <dt className="text-[10px] uppercase tracking-[0.12em] text-[var(--foreground-on-dark-muted)]">POINTS</dt>
          <dd className="font-display text-3xl font-bold text-[var(--foreground-on-dark)] tabular-nums mt-0.5">
            {points}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-[0.12em] text-[var(--foreground-on-dark-muted)]">WINS</dt>
          <dd className="font-display text-3xl font-bold text-[var(--foreground-on-dark)] tabular-nums mt-0.5">
            {wins}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-[0.12em] text-[var(--foreground-on-dark-muted)]">LEAD</dt>
          <dd
            className={`font-display text-3xl font-bold tabular-nums mt-0.5 ${
              isClinched ? 'pw-gold-text' : 'text-[var(--accent-metric)]'
            }`}
          >
            +{leadMargin}
          </dd>
        </div>
      </dl>
    </BracketPanel>
  )
}

function DriversTable({
  drivers,
  maxRemaining,
  season,
  favoriteDriver,
  favoriteTeam,
}: {
  drivers: DriverStanding[]
  maxRemaining: number
  season: string
  favoriteDriver?: string | null
  favoriteTeam?: string | null
}) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null)

  return (
    <BracketPanel variant="dark" className="border border-[var(--border-on-dark)] overflow-hidden">
      <div className="px-5 py-4 border-b border-[var(--border-on-dark)] flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
            DRIVERS&apos; STANDINGS
          </h2>
          <p className="text-[11px] uppercase tracking-[0.12em] text-[var(--foreground-on-dark-muted)]">
            MAX REMAINING POINTS: <span className="text-[var(--accent)] tabular-nums">{maxRemaining}</span>
          </p>
        </div>
        <span
          title="Computed from live standings, remaining GP & Sprint weekends, and weighted Monte-Carlo simulations."
          className="text-[11px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)] border-b border-dotted border-[var(--border-on-dark)] cursor-help"
        >
          PROBABILITY MODEL
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)]/70 text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--foreground-on-dark-muted)]">
              <th className="py-3 pl-4 pr-2 w-12">POS</th>
              <th className="py-3 px-2 w-12">TREND</th>
              <th className="py-3 px-3">DRIVER</th>
              <th className="py-3 px-3 hidden sm:table-cell">TEAM</th>
              <th className="py-3 px-3 text-right">WINS</th>
              <th className="py-3 px-3 text-right hidden md:table-cell">PODIUMS</th>
              <th className="py-3 px-3 text-right">GAP</th>
              <th className="py-3 px-3 text-right">PTS</th>
              <th className="py-3 pl-3 pr-4 text-right">TITLE CHANCE</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-on-dark)] text-sm">
            {drivers.map((d) => {
              const team = getTeamToken(d.team)
              const isLeader = d.position === 1
              const rowKey = `${season}-${d.position}-${d.code}`
              const isFav =
                matchesFavDriver(favoriteDriver, d.code, d.name) ||
                matchesFavTeam(favoriteTeam, d.team)
              const hasScenario = Boolean(
                d.scenario_summary || (d.required_results && d.required_results.length > 0),
              )
              const isExpanded = expandedKey === rowKey

              return (
                <React.Fragment key={rowKey}>
                  <tr
                    className={`transition-colors hover:bg-[var(--surface-dark-raised)]/60 ${
                      d.is_champion
                        ? 'bg-gradient-to-r from-[#F3C85A]/[0.14] via-[#E5B842]/[0.05] to-transparent shadow-[inset_3px_0_0_#F3C85A]'
                        : isFav
                          ? 'bg-[var(--accent)]/[0.08]'
                          : isLeader
                            ? 'bg-[var(--surface-dark-raised)]/40'
                            : ''
                    }`}
                  >
                    <td className="py-3 pl-4 pr-2 font-display text-base font-bold tabular-nums">
                      <span
                        className={
                          d.is_champion
                            ? 'pw-gold-text'
                            : isLeader
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--foreground-on-dark)]'
                        }
                      >
                        {String(d.position).padStart(2, '0')}
                      </span>
                    </td>
                    <td className="py-3 px-2">
                      <DeltaCell delta={d.position_delta} />
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-1 h-5 shrink-0"
                          style={{ backgroundColor: team.color }}
                          aria-hidden="true"
                        />
                        <span className="text-xs text-[var(--foreground-on-dark-muted)] w-6 tabular-nums">
                          {d.driver_number || '—'}
                        </span>
                        <div className="min-w-0">
                          <span className="font-medium text-[var(--foreground-on-dark)] truncate block">
                            {d.name}
                          </span>
                          <span className="text-[11px] uppercase tracking-[0.08em] text-[var(--foreground-on-dark-muted)] sm:hidden">
                            {d.team}
                          </span>
                        </div>
                        {d.is_champion && (
                          <IconTrophy className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
                        )}
                        {isFav && (
                          <span className="px-1.5 py-0.5 border border-[var(--accent)]/60 bg-[var(--accent)]/15 text-[9px] font-semibold uppercase tracking-[0.1em] text-[var(--accent)] shrink-0">
                            FAV
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs uppercase tracking-[0.08em] text-[var(--foreground-on-dark-muted)] hidden sm:table-cell">
                      {d.team}
                    </td>
                    <td className="py-3 px-3 text-right text-xs text-[var(--foreground-on-dark-muted)] tabular-nums">
                      {d.wins}
                    </td>
                    <td className="py-3 px-3 text-right text-xs text-[var(--foreground-on-dark-muted)] tabular-nums hidden md:table-cell">
                      {d.podiums ?? 0}
                    </td>
                    <td className="py-3 px-3 text-right text-xs text-[var(--foreground-on-dark-muted)] tabular-nums">
                      {isLeader ? 'LEADER' : `-${d.gap_to_leader ?? 0}`}
                    </td>
                    <td className="py-3 px-3 text-right font-display text-lg font-bold text-[var(--foreground-on-dark)] tabular-nums">
                      {d.points}
                    </td>
                    <td className="py-3 pl-3 pr-4 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <TitleStatusBadge
                          status={d.title_status}
                          probability={d.title_probability}
                          championLabel={`${season} WORLD CHAMPION`}
                        />
                        {hasScenario && (
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => setExpandedKey(isExpanded ? null : rowKey)}
                            className="px-2 py-0.5 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer"
                          >
                            {isExpanded ? 'HIDE' : 'PATH'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {isExpanded && hasScenario && (
                    <tr className="bg-[var(--surface-dark)]">
                      <td colSpan={9} className="px-5 py-3.5 border-t border-[var(--border-on-dark)]/70">
                        <div className="space-y-2">
                          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">
                            TITLE SCENARIO // {d.code}
                          </div>
                          {d.scenario_summary && (
                            <p className="text-xs text-[var(--foreground-on-dark-muted)] leading-relaxed">
                              {d.scenario_summary}
                            </p>
                          )}
                          {d.required_results && d.required_results.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {d.required_results.map((req, idx) => (
                                <span
                                  key={`${rowKey}-req-${idx}`}
                                  className="px-2 py-0.5 border border-[var(--accent)]/40 bg-[var(--accent)]/10 text-[11px] text-[var(--foreground-on-dark)]"
                                >
                                  {req}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </BracketPanel>
  )
}

function ConstructorsTable({
  constructors,
  maxRemaining,
  season,
  favoriteTeam,
}: {
  constructors: ConstructorStanding[]
  maxRemaining: number
  season: string
  favoriteTeam?: string | null
}) {
  return (
    <BracketPanel variant="dark" className="border border-[var(--border-on-dark)] overflow-hidden">
      <div className="px-5 py-4 border-b border-[var(--border-on-dark)] flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
            CONSTRUCTORS&apos; STANDINGS
          </h2>
          <p className="text-[11px] uppercase tracking-[0.12em] text-[var(--foreground-on-dark-muted)]">
            MAX REMAINING POINTS: <span className="text-[var(--accent)] tabular-nums">{maxRemaining}</span>
          </p>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)]/70 text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--foreground-on-dark-muted)]">
              <th className="py-3 pl-4 pr-2 w-12">POS</th>
              <th className="py-3 px-2 w-12">TREND</th>
              <th className="py-3 px-3">CONSTRUCTOR</th>
              <th className="py-3 px-3 text-right">WINS</th>
              <th className="py-3 px-3 text-right hidden md:table-cell">PODIUMS</th>
              <th className="py-3 px-3 text-right">GAP</th>
              <th className="py-3 px-3 text-right">PTS</th>
              <th className="py-3 pl-3 pr-4 text-right">TITLE CHANCE</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-on-dark)] text-sm">
            {constructors.map((c) => {
              const team = getTeamToken(c.team_name)
              const isLeader = c.position === 1
              const isFav = matchesFavTeam(favoriteTeam, c.team_name)
              return (
                <tr
                  key={`${c.position}-${c.team_name}`}
                  className={`transition-colors hover:bg-[var(--surface-dark-raised)]/60 ${
                    c.is_champion
                      ? 'bg-gradient-to-r from-[#F3C85A]/[0.14] via-[#E5B842]/[0.05] to-transparent shadow-[inset_3px_0_0_#F3C85A]'
                      : isFav
                        ? 'bg-[var(--accent)]/[0.08]'
                        : isLeader
                          ? 'bg-[var(--surface-dark-raised)]/40'
                          : ''
                  }`}
                >
                  <td className="py-3 pl-4 pr-2 font-display text-base font-bold tabular-nums">
                    <span
                      className={
                        c.is_champion
                          ? 'pw-gold-text'
                          : isLeader
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--foreground-on-dark)]'
                      }
                    >
                      {String(c.position).padStart(2, '0')}
                    </span>
                  </td>
                  <td className="py-3 px-2">
                    <DeltaCell delta={c.position_delta} />
                  </td>
                  <td className="py-3 px-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="w-1 h-5 shrink-0"
                        style={{ backgroundColor: team.color }}
                        aria-hidden="true"
                      />
                      <TeamLogo teamKey={c.team_logo_svg} className="w-6 h-6 shrink-0" />
                      <span className="font-medium text-[var(--foreground-on-dark)]">{c.team_name}</span>
                      {c.is_champion && (
                        <IconTrophy className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
                      )}
                      {isFav && (
                        <span className="px-1.5 py-0.5 border border-[var(--accent)]/60 bg-[var(--accent)]/15 text-[9px] font-semibold uppercase tracking-[0.1em] text-[var(--accent)] shrink-0">
                          FAV
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right text-xs text-[var(--foreground-on-dark-muted)] tabular-nums">
                    {c.wins}
                  </td>
                  <td className="py-3 px-3 text-right text-xs text-[var(--foreground-on-dark-muted)] tabular-nums hidden md:table-cell">
                    {c.podiums ?? 0}
                  </td>
                  <td className="py-3 px-3 text-right text-xs text-[var(--foreground-on-dark-muted)] tabular-nums">
                    {isLeader ? 'LEADER' : `-${c.gap_to_leader ?? 0}`}
                  </td>
                  <td className="py-3 px-3 text-right font-display text-lg font-bold text-[var(--foreground-on-dark)] tabular-nums">
                    {c.points}
                  </td>
                  <td className="py-3 pl-3 pr-4 text-right">
                    <TitleStatusBadge
                      status={c.title_status}
                      probability={c.title_probability}
                      championLabel={`${season} CONSTRUCTORS' CHAMPION`}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </BracketPanel>
  )
}

export function ChampionshipHub() {
  const { user, profile } = useAuth()
  const favoriteDriver = user ? profile?.favorite_driver : null
  const favoriteTeam = user ? profile?.favorite_team : null
  const [hub, setHub] = useState<ChampionshipHubResponse | null>(null)
  const [selectedYear, setSelectedYear] = useState<'current' | number>('current')
  const [tab, setTab] = useState<StandingsTab>('drivers')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)

  const load = () => setRetryNonce((n) => n + 1)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      setLoading(true)
      setError(null)
      const data = await api.championshipHub(
        selectedYear === 'current' ? undefined : selectedYear,
      )
      if (cancelled) return
      if (isUnavailable(data)) {
        setError(data.reason)
        setLoading(false)
        return
      }
      setHub(data)
      setLoading(false)
    }
    run()
    return () => {
      cancelled = true
    }
  }, [selectedYear, retryNonce])

  if (loading) {
    return (
      <div className="bg-[var(--surface-black)] min-h-screen max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
        <Skeleton className="h-96" />
      </div>
    )
  }

  if (error || !hub) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12">
        <ErrorState
          title="Could not load championship standings"
          reason={error ?? 'standings_unavailable'}
          onRetry={load}
        />
      </div>
    )
  }

  const p1Driver = hub.drivers[0]
  const p2Driver = hub.drivers[1]
  const p1Constructor = hub.constructors[0]
  const p2Constructor = hub.constructors[1]

  return (
    <div className="bg-[var(--surface-black)] text-[var(--foreground-on-dark)] min-h-screen animate-fadeIn">
      {/* Light Editorial Header with ContourBackdrop */}
      <div className="relative overflow-hidden bg-[var(--background)] text-[var(--foreground)] border-b border-[var(--border-muted)]">
        <ContourBackdrop tone="light" />
        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-12 flex flex-wrap items-end justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-[0.14em] text-[var(--foreground-mid)]">
              <span className="w-2 h-2 bg-[var(--accent-badge)]" aria-hidden="true" />
              <span className="tabular-nums">
                SEASON_{hub.season} · ROUND {hub.rounds_completed} OF {hub.total_rounds}
                {hub.rounds_remaining > 0
                  ? ` · ${hub.rounds_remaining} LEFT${
                      hub.sprints_remaining > 0
                        ? ` (${hub.sprints_remaining} SPRINT${hub.sprints_remaining > 1 ? 'S' : ''})`
                        : ''
                    }`
                  : ' · SEASON COMPLETE'}
              </span>
            </div>
            <h1 className="font-display text-5xl sm:text-6xl font-bold uppercase leading-[0.95] tracking-tight text-[var(--foreground)]">
              CHAMPIONSHIP STANDINGS<span className="text-[var(--accent)]">.</span>
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Championship season"
              value={String(selectedYear)}
              onChange={(e) => {
                const v = e.target.value
                setSelectedYear(v === 'current' ? 'current' : Number(v))
              }}
              className="h-8 px-2.5 border border-[var(--border-muted)] bg-[var(--surface-card)] text-xs font-medium uppercase tracking-[0.08em] text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none cursor-pointer"
            >
              <option value="current">CURRENT SEASON</option>
              <option value="2026">2026</option>
              <option value="2025">2025</option>
              <option value="2024">2024</option>
              <option value="2023">2023</option>
            </select>
            {(
              [
                { id: 'drivers', label: `DRIVERS (${hub.drivers.length})` },
                { id: 'constructors', label: `CONSTRUCTORS (${hub.constructors.length})` },
                { id: 'split', label: 'SPLIT VIEW' },
              ] as const
            ).map((opt) => (
              <ChamferButton
                key={opt.id}
                size="sm"
                variant={tab === opt.id ? 'solid' : 'hollow'}
                tone={tab === opt.id ? 'cta' : 'default'}
                showArrow={false}
                onClick={() => setTab(opt.id)}
                className={tab === opt.id ? '' : '!text-[var(--foreground)]'}
              >
                {opt.label}
              </ChamferButton>
            ))}
          </div>
        </div>
      </div>

      {/* Dark Pit-Wall Standings Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        {(p1Driver || p1Constructor) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {p1Driver && (
              <LeaderSpotlight
                title="DRIVERS' LEADER"
                championBadge={`${hub.season} WORLD CHAMPION`}
                name={p1Driver.name}
                subtitle={p1Driver.team}
                points={p1Driver.points}
                wins={p1Driver.wins}
                leadMargin={p2Driver ? p1Driver.points - p2Driver.points : p1Driver.points}
                teamName={p1Driver.team}
                teamLogoKey={p1Driver.team_logo_svg}
                isClinched={Boolean(p1Driver.is_champion)}
                driverNumber={p1Driver.driver_number}
              />
            )}
            {p1Constructor && (
              <LeaderSpotlight
                title="CONSTRUCTORS' LEADER"
                championBadge={`${hub.season} CONSTRUCTORS' CHAMPION`}
                name={p1Constructor.team_name}
                subtitle={`${hub.season} CONSTRUCTORS' CHAMPIONSHIP`}
                points={p1Constructor.points}
                wins={p1Constructor.wins}
                leadMargin={
                  p2Constructor
                    ? p1Constructor.points - p2Constructor.points
                    : p1Constructor.points
                }
                teamName={p1Constructor.team_name}
                teamLogoKey={p1Constructor.team_logo_svg}
                isClinched={Boolean(p1Constructor.is_champion)}
              />
            )}
          </div>
        )}

        {tab === 'drivers' && (
          <DriversTable
            drivers={hub.drivers}
            maxRemaining={hub.max_driver_points_remaining}
            season={hub.season}
            favoriteDriver={favoriteDriver}
            favoriteTeam={favoriteTeam}
          />
        )}
        {tab === 'constructors' && (
          <ConstructorsTable
            constructors={hub.constructors}
            maxRemaining={hub.max_constructor_points_remaining}
            season={hub.season}
            favoriteTeam={favoriteTeam}
          />
        )}
        {tab === 'split' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <div className="xl:col-span-7">
              <DriversTable
                drivers={hub.drivers}
                maxRemaining={hub.max_driver_points_remaining}
                season={hub.season}
                favoriteDriver={favoriteDriver}
                favoriteTeam={favoriteTeam}
              />
            </div>
            <div className="xl:col-span-5">
              <ConstructorsTable
                constructors={hub.constructors}
                maxRemaining={hub.max_constructor_points_remaining}
                season={hub.season}
                favoriteTeam={favoriteTeam}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
