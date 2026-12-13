import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  api,
  formatClock,
  formatGap,
  formatLapTime,
  isUnavailable,
  teamColour,
  type CircuitOutline,
  type DriverPosition,
  type ReplaySession,
} from '../lib/api'
import { useAuth } from '../lib/auth'
import { ReplayTrackMap } from './ReplayTrackMap'
import { StrategyChatPanel } from './StrategyChatPanel'
import { StrategySimulatorPanel } from './StrategySimulatorPanel'
import { BracketPanel } from './ui/BracketPanel'
import { Badge, EmptyState, ErrorState, Skeleton } from './ui/Primitives'

type FlagState = 'GREEN' | 'YELLOW' | 'VSC' | 'SAFETY_CAR' | 'RED'

const SPEED_OPTIONS = [1, 2, 5, 10, 20] as const

const FLAG_STYLE: Record<FlagState, { label: string; badge: string }> = {
  GREEN: {
    label: 'GREEN',
    badge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  YELLOW: {
    label: 'YELLOW',
    badge: 'border-amber-400/50 bg-amber-400/15 text-amber-300',
  },
  VSC: {
    label: 'VSC',
    badge: 'border-amber-400/60 bg-amber-400/20 text-amber-200',
  },
  SAFETY_CAR: {
    label: 'SAFETY CAR',
    badge: 'border-amber-400/70 bg-amber-500/25 text-amber-200',
  },
  RED: {
    label: 'RED FLAG',
    badge: 'border-red-500/70 bg-red-500/25 text-red-200',
  },
}

const COMPOUND_BADGE: Record<string, { short: string; cls: string }> = {
  SOFT: { short: 'S', cls: 'border-red-500/60 bg-red-500/20 text-red-300' },
  MEDIUM: { short: 'M', cls: 'border-amber-400/60 bg-amber-400/20 text-amber-200' },
  HARD: { short: 'H', cls: 'border-zinc-400/60 bg-zinc-200/15 text-zinc-100' },
  INTERMEDIATE: { short: 'I', cls: 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300' },
  WET: { short: 'W', cls: 'border-sky-400/60 bg-sky-500/20 text-sky-300' },
}

function matchesFavDriver(fav: string | null | undefined, code: string, name: string): boolean {
  const f = fav?.trim().toLowerCase()
  if (!f) return false
  const c = code.trim().toLowerCase()
  const n = name.trim().toLowerCase()
  if (f === c || f === n) return true
  const last = f.split(/\s+/).pop() ?? ''
  return last.length >= 3 && n.includes(last)
}

function normalizeFlag(raw: string | undefined): FlagState {
  if (raw === 'YELLOW' || raw === 'VSC' || raw === 'SAFETY_CAR' || raw === 'RED') return raw
  return 'GREEN'
}

export function PitWallWorkspace() {
  const { user, profile } = useAuth()
  const favoriteDriver = user ? profile?.favorite_driver : null

  const [sessions, setSessions] = useState<ReplaySession[]>([])
  const [years, setYears] = useState<number[]>([])
  const [selectedYear, setSelectedYear] = useState<number | null>(null)
  const [activeSessionKey, setActiveSessionKey] = useState<number | null>(null)

  const [loadingInit, setLoadingInit] = useState(true)
  const [switchingSession, setSwitchingSession] = useState(false)
  const [switchingLabel, setSwitchingLabel] = useState<string | null>(null)
  const [failedSessionKey, setFailedSessionKey] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)

  const [isPlaying, setIsPlaying] = useState(false)
  const [speed, setSpeed] = useState<number>(1)
  const [elapsedS, setElapsedS] = useState<number>(0)
  const [durationS, setDurationS] = useState<number>(0)
  const activeSessionKeyRef = useRef<number | null>(null)
  const durationRef = useRef(0)
  const speedRef = useRef(1)
  activeSessionKeyRef.current = activeSessionKey
  durationRef.current = durationS
  speedRef.current = speed

  const computeLocalElapsed = useCallback(() => {
    const { baseElapsed, syncedAtMs, duration } = clockSyncRef.current
    const dtSec = Math.max(0, (performance.now() - syncedAtMs) / 1000)
    const cap = duration > 0 ? duration : Number.MAX_SAFE_INTEGER
    return Math.min(cap, baseElapsed + dtSec * speedRef.current)
  }, [])
  const [currentLap, setCurrentLap] = useState<number | null>(null)
  const [totalLaps, setTotalLaps] = useState<number | null>(null)
  const [flagState, setFlagState] = useState<FlagState>('GREEN')
  const [timingRows, setTimingRows] = useState<DriverPosition[]>([])
  const [positionDrivers, setPositionDrivers] = useState<DriverPosition[]>([])
  const [positionsAvailable, setPositionsAvailable] = useState<boolean>(true)
  const [outline, setOutline] = useState<CircuitOutline | null>(null)
  const [loadingOutline, setLoadingOutline] = useState<boolean>(true)
  const [selectedDriverNum, setSelectedDriverNum] = useState<number | null>(null)

  const pollInFlightRef = useRef(false)
  const pollAbortRef = useRef<AbortController | null>(null)
  const selectAbortRef = useRef<AbortController | null>(null)
  const sessionSwitchIdRef = useRef(0)
  const clockSyncRef = useRef<{ baseElapsed: number; syncedAtMs: number; duration: number }>({
    baseElapsed: 0,
    syncedAtMs: 0,
    duration: 0,
  })
  const clockTextRef = useRef<HTMLSpanElement | null>(null)
  const scrubberRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    return () => {
      selectAbortRef.current?.abort()
      pollAbortRef.current?.abort()
    }
  }, [])

  const applyFrameState = useCallback(
    (frameRes: Awaited<ReturnType<typeof api.frame>>, syncClock = false) => {
      if (isUnavailable(frameRes)) {
        setPositionsAvailable(false)
        return
      }
      if (
        activeSessionKeyRef.current !== null &&
        frameRes.session_key !== undefined &&
        frameRes.session_key !== activeSessionKeyRef.current
      ) {
        return
      }
      if (syncClock) {
        const nextElapsed = Number(frameRes.elapsed_s ?? 0)
        if (Number.isFinite(nextElapsed)) {
          setElapsedS(nextElapsed)
          clockSyncRef.current = {
            baseElapsed: nextElapsed,
            syncedAtMs: performance.now(),
            duration: durationRef.current,
          }
        }
      }
      const rows = frameRes.drivers ?? []
      setTimingRows(rows)
      setPositionDrivers(rows)
      setCurrentLap(frameRes.lap ?? null)
      setTotalLaps(frameRes.total_laps ?? null)
      setFlagState(normalizeFlag(frameRes.flag_state))
      const posAvail = (frameRes as { positions_available?: boolean }).positions_available
      setPositionsAvailable(posAvail !== false)
      setSelectedDriverNum((prev) => {
        if (prev !== null && rows.some((d) => d.driver_number === prev)) return prev
        return rows[0]?.driver_number ?? null
      })
    },
    [],
  )

  const syncFrameAndControl = useCallback(
    async (at?: number, sessionKeyOverride?: number | null) => {
      const sk = sessionKeyOverride !== undefined ? sessionKeyOverride : activeSessionKeyRef.current
      const switchIdAtStart = sessionSwitchIdRef.current
      pollAbortRef.current?.abort()
      const pollController = new AbortController()
      pollAbortRef.current = pollController

      if (at === undefined && isPlaying) {
        const localAt = computeLocalElapsed()
        setElapsedS(localAt)
        const frameRes = await api.frame(localAt, {
          sessionKey: sk,
          signal: pollController.signal,
        })
        if (pollController.signal.aborted || sessionSwitchIdRef.current !== switchIdAtStart) return
        applyFrameState(frameRes, false)
        if (!isUnavailable(frameRes) && durationRef.current > 0 && localAt >= durationRef.current) {
          setIsPlaying(false)
        }
        return
      }

      const targetAt = at ?? elapsedS
      clockSyncRef.current = {
        baseElapsed: targetAt,
        syncedAtMs: performance.now(),
        duration: durationRef.current,
      }
      const [ctrlRes, frameRes] = await Promise.all([
        api.replayControl('status', speedRef.current, targetAt, {
          sessionKey: sk,
          signal: pollController.signal,
        }),
        api.frame(targetAt, { sessionKey: sk, signal: pollController.signal }),
      ])
      if (pollController.signal.aborted || sessionSwitchIdRef.current !== switchIdAtStart) return

      if (!isUnavailable(ctrlRes)) {
        const nextElapsed = Number(ctrlRes.elapsed_s ?? targetAt)
        const nextDuration = Number(ctrlRes.duration_s ?? durationRef.current)
        if (Number.isFinite(nextDuration) && nextDuration > 0) setDurationS(nextDuration)
        if (Number.isFinite(nextElapsed)) {
          setElapsedS(nextElapsed)
          clockSyncRef.current = {
            baseElapsed: nextElapsed,
            syncedAtMs: performance.now(),
            duration: Number.isFinite(nextDuration) ? nextDuration : durationRef.current,
          }
        }
        if (ctrlRes.finished === true) setIsPlaying(false)
      }

      applyFrameState(frameRes, true)
    },
    [applyFrameState, computeLocalElapsed, elapsedS, isPlaying],
  )

  // Initial load of replay session catalog + active replay status
  useEffect(() => {
    let cancelled = false
    const run = async () => {
      setLoadingInit(true)
      setError(null)
      const catalog = await api.replaySessions()
      if (cancelled) return
      if (isUnavailable(catalog)) {
        setError(catalog.reason)
        setLoadingInit(false)
        return
      }
      const loadedSessions = catalog.sessions ?? []
      const sortedYears = [...(catalog.years ?? Array.from(new Set(loadedSessions.map((s) => s.year))))].sort(
        (a, b) => b - a,
      )
      setSessions(loadedSessions)
      setYears(sortedYears)
      const activeKey = catalog.active_session_key ?? loadedSessions[0]?.session_key ?? null
      setActiveSessionKey(activeKey)
      activeSessionKeyRef.current = activeKey
      const activeObj = loadedSessions.find((s) => s.session_key === activeKey)
      setSelectedYear(activeObj?.year ?? sortedYears[0] ?? null)

      const [ctrlRes, timingRes, frameRes, outlineRes] = await Promise.all([
        api.replayControl('status', 1, undefined, { sessionKey: activeKey }),
        api.timing(undefined, { sessionKey: activeKey }),
        api.frame(undefined, { sessionKey: activeKey }),
        api.currentOutline({ sessionKey: activeKey }),
      ])
      if (cancelled) return

      if (!isUnavailable(outlineRes)) {
        setOutline(outlineRes)
      } else {
        setOutline(null)
      }
      setLoadingOutline(false)

      if (!isUnavailable(ctrlRes)) {
        const nextElapsed = Number(ctrlRes.elapsed_s ?? 0)
        const nextDuration = Number(ctrlRes.duration_s ?? 0)
        setSpeed(1)
        setIsPlaying(false)
        if (Number.isFinite(nextElapsed)) setElapsedS(nextElapsed)
        if (Number.isFinite(nextDuration)) setDurationS(nextDuration)
        clockSyncRef.current = {
          baseElapsed: Number.isFinite(nextElapsed) ? nextElapsed : 0,
          syncedAtMs: performance.now(),
          duration: Number.isFinite(nextDuration) ? nextDuration : 0,
        }
      }

      if (!isUnavailable(timingRes)) {
        const rows = timingRes.timing ?? timingRes.drivers ?? []
        setTimingRows(rows)
        setCurrentLap(timingRes.lap ?? null)
        setTotalLaps(timingRes.total_laps ?? null)
        setFlagState(normalizeFlag(timingRes.flag_state))
        if (rows[0]) setSelectedDriverNum(rows[0].driver_number)
      }

      if (!isUnavailable(frameRes)) {
        const posAvail = (frameRes as { positions_available?: boolean }).positions_available
        setPositionsAvailable(posAvail !== false)
        setPositionDrivers(frameRes.drivers ?? [])
      } else {
        setPositionsAvailable(false)
      }

      setLoadingInit(false)
    }
    run()
    return () => {
      cancelled = true
    }
  }, [retryNonce])

  // Guarded sequential polling while playing (never stacks overlapping requests)
  useEffect(() => {
    if (!isPlaying || switchingSession) return
    let cancelled = false
    let timerId: number | null = null

    const tick = async () => {
      if (cancelled || pollInFlightRef.current) return
      pollInFlightRef.current = true
      try {
        await syncFrameAndControl()
      } finally {
        pollInFlightRef.current = false
        if (!cancelled) {
          timerId = window.setTimeout(tick, 280)
        }
      }
    }

    timerId = window.setTimeout(tick, 280)
    return () => {
      cancelled = true
      if (timerId !== null) window.clearTimeout(timerId)
    }
  }, [isPlaying, switchingSession, syncFrameAndControl])

  // Smooth 60fps display clock & scrubber glide between polls (zero React re-renders)
  useEffect(() => {
    if (!isPlaying || switchingSession) return
    let rafId = 0
    const step = (now: number) => {
      const { baseElapsed, syncedAtMs, duration } = clockSyncRef.current
      const dtSec = Math.max(0, (now - syncedAtMs) / 1000)
      const projected = Math.min(
        Math.max(1, duration),
        baseElapsed + dtSec * speed,
      )
      if (clockTextRef.current) {
        clockTextRef.current.textContent = `${formatClock(projected)} / ${formatClock(duration)}`
      }
      if (scrubberRef.current) {
        scrubberRef.current.value = String(Math.floor(projected))
      }
      rafId = window.requestAnimationFrame(step)
    }
    rafId = window.requestAnimationFrame(step)
    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [isPlaying, switchingSession, speed])

  const filteredSessions = useMemo(() => {
    const list = selectedYear === null ? sessions : sessions.filter((s) => s.year === selectedYear)
    return [...list].sort(
      (a, b) => (b.date || '').localeCompare(a.date || '') || b.session_key - a.session_key,
    )
  }, [sessions, selectedYear])

  const activeSession = useMemo(
    () => sessions.find((s) => s.session_key === activeSessionKey) ?? null,
    [sessions, activeSessionKey],
  )

  const sortedTiming = useMemo(() => {
    return [...timingRows].sort((a, b) => {
      const pa = a.position ?? 999
      const pb = b.position ?? 999
      if (pa !== pb) return pa - pb
      return a.driver_number - b.driver_number
    })
  }, [timingRows])

  const handleSelectSession = async (nextKey: number, forceRetry = false) => {
    if (!nextKey || (!forceRetry && nextKey === activeSessionKey && !failedSessionKey)) return
    selectAbortRef.current?.abort()
    pollAbortRef.current?.abort()
    const controller = new AbortController()
    selectAbortRef.current = controller
    const switchId = ++sessionSwitchIdRef.current

    const targetMeta = sessions.find((s) => s.session_key === nextKey)
    const yearTag = targetMeta?.year ? `${targetMeta.year} ` : ''
    setSwitchingSession(true)
    setSwitchingLabel(`Loading ${yearTag}session data...`)
    setIsPlaying(false)
    setPositionDrivers([])
    setTimingRows([])
    setError(null)
    setFailedSessionKey(null)

    try {
      const res = await api.selectReplay(nextKey, {
        signal: controller.signal,
        timeoutMs: 30_000,
      })
      if (sessionSwitchIdRef.current !== switchId) return
      if (isUnavailable(res) || !res.switched) {
        const reason = isUnavailable(res) ? res.reason : 'replay_switch_failed'
        if (reason === 'request_aborted') return
        setFailedSessionKey(nextKey)
        setError(
          reason === 'request_timeout'
            ? `Timed out loading ${yearTag}session. Retry or select another race.`
            : `Failed to load ${yearTag}session (${reason}).`,
        )
        return
      }

      setActiveSessionKey(nextKey)
      activeSessionKeyRef.current = nextKey
      setSessions((prev) =>
        prev.map((s) => ({
          ...s,
          active: s.session_key === nextKey,
          cached: s.session_key === nextKey ? true : s.cached,
        })),
      )

      const initialAt =
        typeof res.first_active_elapsed_s === 'number' && Number.isFinite(res.first_active_elapsed_s)
          ? res.first_active_elapsed_s
          : undefined

      const [outlineRes, ctrlRes, frameRes] = await Promise.all([
        api.currentOutline({ signal: controller.signal, sessionKey: nextKey }),
        api.replayControl('status', speedRef.current, initialAt, {
          signal: controller.signal,
          sessionKey: nextKey,
        }),
        api.frame(initialAt, { signal: controller.signal, sessionKey: nextKey }),
      ])
      if (sessionSwitchIdRef.current !== switchId) return

      if (!isUnavailable(outlineRes)) {
        setOutline(outlineRes)
      } else {
        setOutline(null)
      }
      setLoadingOutline(false)

      if (!isUnavailable(ctrlRes)) {
        const nextElapsed = Number(ctrlRes.elapsed_s ?? 0)
        const nextDuration = Number(ctrlRes.duration_s ?? 0)
        const nextSpeed = Number(ctrlRes.speed ?? 1)
        if (Number.isFinite(nextDuration)) setDurationS(nextDuration)
        if (Number.isFinite(nextElapsed)) {
          setElapsedS(nextElapsed)
          clockSyncRef.current = {
            baseElapsed: nextElapsed,
            syncedAtMs: performance.now(),
            duration: Number.isFinite(nextDuration) ? nextDuration : durationS,
          }
        }
        if (Number.isFinite(nextSpeed) && nextSpeed > 0) setSpeed(nextSpeed)
        setIsPlaying(false)
      }

      applyFrameState(frameRes, true)
    } finally {
      if (sessionSwitchIdRef.current === switchId) {
        setSwitchingSession(false)
        setSwitchingLabel(null)
      }
    }
  }

  const handleTogglePlay = () => {
    if (isPlaying) {
      const pausedAt = computeLocalElapsed()
      setElapsedS(pausedAt)
      clockSyncRef.current = {
        baseElapsed: pausedAt,
        syncedAtMs: performance.now(),
        duration: durationRef.current,
      }
      setIsPlaying(false)
    } else {
      clockSyncRef.current = {
        baseElapsed: elapsedS,
        syncedAtMs: performance.now(),
        duration: durationRef.current,
      }
      setIsPlaying(true)
    }
  }

  const handleChangeSpeed = (nextSpeed: number) => {
    const currentAt = isPlaying ? computeLocalElapsed() : elapsedS
    setElapsedS(currentAt)
    clockSyncRef.current = {
      baseElapsed: currentAt,
      syncedAtMs: performance.now(),
      duration: durationRef.current,
    }
    setSpeed(nextSpeed)
  }

  const handleScrub = async (nextAt: number) => {
    setElapsedS(nextAt)
    clockSyncRef.current = {
      baseElapsed: nextAt,
      syncedAtMs: performance.now(),
      duration: durationRef.current,
    }
    await syncFrameAndControl(nextAt)
  }

  const handleReset = async () => {
    setIsPlaying(false)
    setElapsedS(0)
    clockSyncRef.current = {
      baseElapsed: 0,
      syncedAtMs: performance.now(),
      duration: durationRef.current,
    }
    await syncFrameAndControl(0)
  }

  if (loadingInit) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <Skeleton className="h-28" />
        <Skeleton className="h-[520px]" />
      </div>
    )
  }

  if (error && timingRows.length === 0 && sessions.length === 0) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12">
        <ErrorState
          title="Could not load Pit-Wall workspace"
          reason={error}
          onRetry={() => setRetryNonce((n) => n + 1)}
        />
      </div>
    )
  }

  const flagMeta = FLAG_STYLE[flagState]

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 animate-fadeIn bg-[var(--surface-black)] text-[var(--foreground-on-dark)]">
      {/* Top Replay Session Control Bar */}
      <BracketPanel variant="dark" className="p-5 border border-[var(--border-on-dark)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-[var(--accent)] mb-1">
              <span className="w-2 h-2 bg-[var(--accent-badge)]" aria-hidden="true" />
              <span>PIT-WALL REPLAY &amp; STRATEGY WORKSPACE</span>
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
              {activeSession ? `${activeSession.meeting_name} (${activeSession.year})` : 'RACE CONTROL & TIMING'}
              <span className="text-[var(--accent)]">.</span>
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {switchingSession && switchingLabel && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--accent-badge)]">
                <span className="h-2 w-2 rounded-full bg-[var(--accent-badge)] animate-pulse" />
                {switchingLabel}
              </span>
            )}
            <select
              aria-label="Filter replay year"
              value={selectedYear ?? ''}
              onChange={(e) => {
                const nextYear = Number(e.target.value)
                setSelectedYear(nextYear)
                const yearRaces = sessions
                  .filter((s) => s.year === nextYear)
                  .sort(
                    (a, b) =>
                      (b.date || '').localeCompare(a.date || '') || b.session_key - a.session_key,
                  )
                if (yearRaces[0] && yearRaces[0].session_key !== activeSessionKey) {
                  void handleSelectSession(yearRaces[0].session_key)
                }
              }}
              className="h-9 px-2.5 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs font-medium uppercase tracking-[0.08em] text-[var(--foreground-on-dark)] focus:border-[var(--accent)] focus:outline-none"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <select
              aria-label="Select Grand Prix replay session"
              value={
                filteredSessions.some((s) => s.session_key === activeSessionKey)
                  ? (activeSessionKey ?? '')
                  : (filteredSessions[0]?.session_key ?? '')
              }
              onChange={(e) => handleSelectSession(Number(e.target.value))}
              disabled={filteredSessions.length === 0}
              className="h-9 px-3 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs font-medium uppercase tracking-[0.06em] text-[var(--foreground-on-dark)] max-w-[300px] focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
            >
              {filteredSessions.map((s) => (
                <option key={s.session_key} value={s.session_key}>
                  {s.meeting_name} ({s.circuit}){s.cached ? ' ●' : ' (DOWNLOAD ~30s)'}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <div className="border-l-2 border-amber-400 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 flex items-center justify-between gap-3">
            <span>Replay notice: {error}</span>
            <div className="flex items-center gap-3 shrink-0">
              {failedSessionKey !== null && (
                <button
                  type="button"
                  onClick={() => handleSelectSession(failedSessionKey, true)}
                  className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)] hover:text-[var(--foreground-on-dark)] cursor-pointer"
                >
                  RETRY
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setError(null)
                  setFailedSessionKey(null)
                }}
                className="text-[10px] uppercase tracking-[0.12em] text-amber-300 hover:text-[var(--foreground-on-dark)] cursor-pointer"
              >
                DISMISS
              </button>
            </div>
          </div>
        )}

        {/* Playback Controls + Scrubber */}
        <div className="pt-3 border-t border-[var(--border-on-dark)] flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleTogglePlay}
            disabled={switchingSession || timingRows.length === 0}
            className={`h-9 px-4 border text-xs font-semibold uppercase tracking-[0.12em] cursor-pointer transition-colors disabled:opacity-50 ${
              isPlaying
                ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-hover-text)]'
                : 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)] hover:bg-[var(--accent)]/25'
            }`}
          >
            {switchingSession ? 'LOADING...' : isPlaying ? 'PAUSE' : 'PLAY'}
          </button>

          <button
            type="button"
            onClick={handleReset}
            disabled={switchingSession || timingRows.length === 0}
            className="h-9 px-3 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs font-medium uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)] hover:text-[var(--foreground-on-dark)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-50"
          >
            RESET
          </button>

          <div className="inline-flex items-center border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)]">
            {SPEED_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => handleChangeSpeed(opt)}
                disabled={switchingSession}
                className={`h-9 px-2.5 text-xs font-medium tabular-nums cursor-pointer transition-colors ${
                  speed === opt
                    ? 'bg-[var(--accent)] text-[var(--accent-hover-text)] font-bold'
                    : 'text-[var(--foreground-on-dark-muted)] hover:text-[var(--foreground-on-dark)]'
                }`}
              >
                {opt}x
              </button>
            ))}
          </div>

          <div className="flex-1 min-w-[200px] flex items-center gap-3">
            <input
              ref={scrubberRef}
              type="range"
              aria-label="Replay timeline scrubber"
              min={0}
              max={Math.max(1, Math.floor(durationS))}
              step={1}
              value={Math.min(Math.floor(elapsedS), Math.max(1, Math.floor(durationS)))}
              onChange={(e) => handleScrub(Number(e.target.value))}
              disabled={switchingSession || durationS <= 0}
              className="w-full accent-[var(--accent)] cursor-pointer"
            />
            <span
              ref={clockTextRef}
              className="text-xs font-medium text-[var(--foreground-on-dark)] tabular-nums shrink-0"
            >
              {formatClock(elapsedS)} / {formatClock(durationS)}
            </span>
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            <span className="px-2.5 py-1 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs font-medium uppercase tracking-[0.1em] text-[var(--foreground-on-dark)] tabular-nums">
              LAP {currentLap ?? '—'} / {totalLaps ?? '—'}
            </span>
            <span
              className={`px-2.5 py-1 border text-[11px] font-semibold uppercase tracking-[0.12em] ${flagMeta.badge}`}
            >
              {flagMeta.label}
            </span>
          </div>
        </div>
      </BracketPanel>

      {/* Live Tracking Map + Docked AI Race Engineer Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8">
          <ReplayTrackMap
            outline={outline}
            loadingOutline={loadingOutline}
            drivers={positionDrivers.length > 0 ? positionDrivers : timingRows}
            positionsAvailable={positionsAvailable}
            selectedDriverNum={selectedDriverNum}
            isPlaying={isPlaying}
            onSelectDriver={setSelectedDriverNum}
          />
        </div>
        <div className="lg:col-span-4 h-[420px] lg:h-[520px]">
          <StrategyChatPanel
            sessionKey={activeSessionKey}
            driverNumber={selectedDriverNum}
            driverCode={
              sortedTiming.find((d) => d.driver_number === selectedDriverNum)?.code
            }
            elapsedS={elapsedS}
          />
        </div>
      </div>

      {/* Main Pit-Wall Grid: Live Timing Tower + Strategy Simulator */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <BracketPanel
          variant="dark"
          className="xl:col-span-5 border border-[var(--border-on-dark)] overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[var(--border-on-dark)] flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
                LIVE TIMING TOWER
              </h2>
              <p className="text-[11px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)]">
                CLICK A DRIVER TO INSPECT TELEMETRY &amp; STRATEGY
              </p>
            </div>
            <Badge variant="accent">{sortedTiming.length} CARS</Badge>
          </div>

          {sortedTiming.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No timing data available"
                description="Select a cached replay session above or retry loading the replay."
              />
            </div>
          ) : (
            <div data-lenis-prevent className="overflow-auto overscroll-contain max-h-[600px]">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[var(--surface-dark)] border-b border-[var(--border-on-dark)] text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--foreground-on-dark-muted)]">
                  <tr>
                    <th className="py-2.5 pl-3 pr-1.5">POS</th>
                    <th className="py-2.5 px-2">DRIVER</th>
                    <th className="py-2.5 px-1.5 text-center">TYRE</th>
                    <th className="py-2.5 px-1.5 text-right">INT</th>
                    <th className="py-2.5 px-1.5 text-right hidden sm:table-cell">GAP</th>
                    <th className="py-2.5 pl-1.5 pr-3 text-right">LAST</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-on-dark)] text-xs">
                  {sortedTiming.map((drv) => {
                    const isSelected = drv.driver_number === selectedDriverNum
                    const isFav = matchesFavDriver(favoriteDriver, drv.code, drv.name)
                    const comp = drv.compound ? COMPOUND_BADGE[drv.compound.toUpperCase()] : null
                    return (
                      <tr
                        key={drv.driver_number}
                        onClick={() => setSelectedDriverNum(drv.driver_number)}
                        className={`cursor-pointer transition-colors hover:bg-[var(--surface-dark-raised)]/70 ${
                          isSelected
                            ? 'bg-[var(--accent)]/15'
                            : isFav
                              ? 'bg-[var(--accent)]/[0.06]'
                              : ''
                        }`}
                      >
                        <td className="py-2 pl-3 pr-1.5 font-display text-sm font-bold text-[var(--foreground-on-dark)] tabular-nums">
                          {drv.position != null ? String(drv.position).padStart(2, '0') : '—'}
                        </td>
                        <td className="py-2 px-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-1 h-4 shrink-0"
                              style={{ backgroundColor: teamColour(drv.team_colour) }}
                              aria-hidden="true"
                            />
                            <span
                              className={`font-semibold ${
                                isSelected ? 'text-[var(--accent)]' : 'text-[var(--foreground-on-dark)]'
                              }`}
                            >
                              {drv.code}
                            </span>
                            {isFav && (
                              <span className="px-1 py-0.5 border border-[var(--accent)]/60 bg-[var(--accent)]/15 text-[9px] font-semibold text-[var(--accent)]">
                                FAV
                              </span>
                            )}
                            {drv.lap != null && (
                              <span className="text-[10px] text-[var(--foreground-on-dark-muted)] tabular-nums">
                                L{drv.lap}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-1.5 text-center tabular-nums">
                          {comp ? (
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 border text-[10px] font-bold ${comp.cls}`}
                            >
                              <span>{comp.short}</span>
                              {drv.tyre_age != null && (
                                <span className="font-normal opacity-85">{drv.tyre_age}</span>
                              )}
                            </span>
                          ) : (
                            <span className="text-[var(--foreground-on-dark-muted)]">—</span>
                          )}
                        </td>
                        <td className="py-2 px-1.5 text-right text-[var(--foreground-on-dark-muted)] tabular-nums">
                          {drv.position === 1 ? '—' : formatGap(drv.interval)}
                        </td>
                        <td className="py-2 px-1.5 text-right text-[var(--foreground-on-dark-muted)] tabular-nums hidden sm:table-cell">
                          {formatGap(drv.gap_to_leader)}
                        </td>
                        <td className="py-2 pl-1.5 pr-3 text-right font-medium text-[var(--foreground-on-dark)] tabular-nums">
                          {formatLapTime(drv.last_lap_s)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </BracketPanel>

        <div className="xl:col-span-7 space-y-6">
          <StrategySimulatorPanel
            driverNumber={selectedDriverNum}
            driverCode={
              sortedTiming.find((d) => d.driver_number === selectedDriverNum)?.code
            }
            elapsedS={elapsedS}
            sessionKey={activeSessionKey}
          />
        </div>
      </div>
    </div>
  )
}
