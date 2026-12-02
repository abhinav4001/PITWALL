import React, { useEffect, useState } from 'react'
import {
  api,
  formatClock,
  formatLapTime,
  isUnavailable,
  type StrategyReport,
} from '../lib/api'
import { BracketPanel } from './ui/BracketPanel'
import { Badge, EmptyState, ErrorState, Skeleton } from './ui/Primitives'

export function StrategySimulatorPanel({
  driverNumber,
  driverCode,
  elapsedS,
  sessionKey,
}: {
  driverNumber: number | null
  driverCode?: string
  elapsedS: number
  sessionKey: number | null
}) {
  const [report, setReport] = useState<StrategyReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [recalcNonce, setRecalcNonce] = useState(0)

  // Debounced elapsedS for automatic recalculation on driver/session change or manual trigger
  const [debouncedAt, setDebouncedAt] = useState<number>(elapsedS)

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedAt(elapsedS)
    }, 350)
    return () => window.clearTimeout(id)
  }, [elapsedS])

  useEffect(() => {
    if (driverNumber == null) {
      setReport(null)
      setError(null)
      return
    }
    let cancelled = false
    const run = async () => {
      setLoading(true)
      setError(null)
      const res = await api.strategies(driverNumber, debouncedAt)
      if (cancelled) return
      if (isUnavailable(res) || res.available === false) {
        setReport(null)
        setError(res.reason ?? 'strategy_unavailable')
        setLoading(false)
        return
      }
      setReport(res)
      setLoading(false)
    }
    run()
    return () => {
      cancelled = true
    }
  }, [driverNumber, sessionKey, debouncedAt, recalcNonce])

  const handleRecalculate = () => {
    setDebouncedAt(elapsedS)
    setRecalcNonce((n) => n + 1)
  }

  return (
    <BracketPanel variant="dark" className="border border-[#2a2d36] p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xl font-bold uppercase tracking-tight text-white">
            MONTE CARLO STRATEGY SIMULATOR
          </h2>
          <p className="text-[11px] uppercase tracking-[0.1em] text-[#b6c1c8]">
            {driverCode ? `${driverCode} (#${driverNumber})` : driverNumber != null ? `DRIVER #${driverNumber}` : 'NO DRIVER SELECTED'}
          </p>
        </div>
        <button
          type="button"
          onClick={handleRecalculate}
          disabled={loading || driverNumber == null}
          className="h-8 px-3 border border-[#02d2e3]/60 bg-[#02d2e3]/10 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#02d2e3] hover:bg-[#02d2e3]/20 cursor-pointer disabled:opacity-50"
        >
          {loading ? 'SIMULATING...' : 'RECALCULATE STRATEGY'}
        </button>
      </div>

      {driverNumber == null ? (
        <EmptyState
          title="No driver selected"
          description="Select a driver from the Timing Tower or Track Map to run pit-wall strategy simulations."
        />
      ) : loading && !report ? (
        <Skeleton className="h-56" />
      ) : error && !report ? (
        <ErrorState
          title="Strategy engine unavailable"
          reason={error}
          onRetry={handleRecalculate}
        />
      ) : !report ? (
        <EmptyState
          title="No strategy projection yet"
          description="Click Recalculate Strategy to evaluate pit windows for the selected driver."
        />
      ) : (
        <div className="space-y-4">
          {/* Primary Recommendation Banner */}
          <div className="border border-[#02d2e3]/50 bg-[#02d2e3]/10 p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#02d2e3]">
                PIT-WALL CALL
              </span>
              <div className="flex flex-wrap items-center gap-2 text-[10px] uppercase tracking-[0.1em] tabular-nums">
                {report.optimal_pit_lap != null && (
                  <Badge variant="accent">BOX LAP {report.optimal_pit_lap}</Badge>
                )}
                {report.optimal_window && report.optimal_window.length >= 2 && (
                  <Badge variant="neutral">
                    WINDOW L{report.optimal_window[0]}–L{report.optimal_window[1]}
                  </Badge>
                )}
              </div>
            </div>
            <p className="font-display text-xl font-bold uppercase text-white">
              {report.recommendation ?? 'HOLD TRACK POSITION'}
            </p>
            {report.recommendation_reason && (
              <p className="text-xs text-[#d6dee4] leading-relaxed">
                {report.recommendation_reason}
              </p>
            )}
          </div>

          {/* Tyre & Pace Telemetry Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="border border-[#2a2d36] bg-[#1b1d24] p-3 space-y-1.5">
              <div className="text-[10px] uppercase tracking-[0.12em] text-[#b6c1c8]">
                TYRE STATE
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-display text-lg font-bold uppercase text-white">
                  {report.tyre?.compound ?? '—'} · {report.tyre?.age_laps ?? '—'}L
                </span>
                <span className="text-xs text-[#02d2e3] tabular-nums">
                  {report.tyre?.degradation_s != null
                    ? `+${report.tyre.degradation_s.toFixed(2)}s deg`
                    : '—'}
                </span>
              </div>
              <div className="text-[11px] text-[#b6c1c8] tabular-nums">
                {report.tyre?.projected_cliff_lap != null
                  ? `Projected cliff: Lap ${report.tyre.projected_cliff_lap}`
                  : 'No cliff inside race distance'}
              </div>
            </div>

            <div className="border border-[#2a2d36] bg-[#1b1d24] p-3 space-y-1.5">
              <div className="text-[10px] uppercase tracking-[0.12em] text-[#b6c1c8]">
                RIVAL PACE DELTA
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-display text-lg font-bold uppercase text-white">
                  VS {report.pace?.rival_code ?? 'FIELD'}
                </span>
                <span className="text-xs text-[#02d2e3] tabular-nums">
                  {report.pace?.pace_delta_s_per_lap != null
                    ? `${report.pace.pace_delta_s_per_lap >= 0 ? '+' : ''}${report.pace.pace_delta_s_per_lap.toFixed(3)} s/lap`
                    : '—'}
                </span>
              </div>
              <div className="text-[11px] text-[#b6c1c8] tabular-nums">
                Gap: {report.pace?.gap_to_rival_s != null ? `${report.pace.gap_to_rival_s.toFixed(3)}s` : '—'}
              </div>
            </div>
          </div>

          {/* Strategy Options Comparison Table */}
          {report.options && report.options.length > 0 && (
            <div className="border border-[#2a2d36] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="bg-[#1b1d24] border-b border-[#2a2d36] text-[10px] uppercase tracking-[0.12em] text-[#b6c1c8]">
                  <tr>
                    <th className="py-2 px-3">STRATEGY</th>
                    <th className="py-2 px-2 text-center">PIT LAP</th>
                    <th className="py-2 px-2 text-right">EXP. TIME</th>
                    <th className="py-2 px-2 text-right">DELTA</th>
                    <th className="py-2 px-2 text-right">POS</th>
                    <th className="py-2 px-3 text-right">WIN %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2a2d36]">
                  {report.options.map((opt, idx) => (
                    <tr key={opt.strategy_id || `opt-${idx}`} className={idx === 0 ? 'bg-[#02d2e3]/[0.07]' : ''}>
                      <td className="py-2 px-3 font-medium text-white">
                        {opt.label}
                        {opt.compound ? ` (${opt.compound})` : ''}
                      </td>
                      <td className="py-2 px-2 text-center text-[#b6c1c8]">
                        {opt.pit_lap != null ? `L${opt.pit_lap}` : 'STAY'}
                      </td>
                      <td className="py-2 px-2 text-right text-white">
                        {formatClock(opt.expected_total_s)}
                      </td>
                      <td className="py-2 px-2 text-right text-[#02d2e3]">
                        {opt.delta_vs_current_s >= 0 ? '+' : ''}
                        {opt.delta_vs_current_s.toFixed(2)}s
                      </td>
                      <td className="py-2 px-2 text-right text-white">
                        {opt.position_after != null ? `P${opt.position_after}` : '—'}
                      </td>
                      <td className="py-2 px-3 text-right text-[#b6c1c8]">
                        {opt.p_beat_rival != null ? `${(opt.p_beat_rival * 100).toFixed(0)}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pit-Wall Alerts & Messages */}
          {((report.alerts && report.alerts.length > 0) ||
            (report.messages && report.messages.length > 0)) && (
            <div className="space-y-2 border-t border-[#2a2d36] pt-3">
              <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#b6c1c8]">
                PIT-WALL ALERTS &amp; NOTICES
              </div>
              <div className="space-y-1.5">
                {(report.alerts ?? []).map((al, idx) => (
                  <div
                    key={`al-${al.type}-${al.lap ?? idx}`}
                    className="border-l-2 border-[#02d2e3] bg-[#1b1d24] px-3 py-1.5 text-xs text-white flex items-center justify-between gap-2"
                  >
                    <span className="font-medium uppercase tracking-[0.06em]">{al.type}</span>
                    <span className="text-[11px] text-[#b6c1c8] tabular-nums">
                      {al.lap != null ? `Lap ${al.lap}` : formatLapTime(null)}
                    </span>
                  </div>
                ))}
                {(report.messages ?? []).map((msg, idx) => (
                  <div
                    key={`msg-${idx}-${msg.date ?? ''}`}
                    className="border-l-2 border-amber-400 bg-[#1b1d24] px-3 py-1.5 text-xs text-[#d6dee4]"
                  >
                    {msg.lap_number != null && (
                      <span className="text-[#02d2e3] font-semibold mr-2 tabular-nums">
                        L{msg.lap_number}
                      </span>
                    )}
                    <span>{msg.message}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </BracketPanel>
  )
}
