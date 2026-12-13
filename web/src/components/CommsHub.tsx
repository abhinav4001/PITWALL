import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  api,
  isUnavailable,
  teamColour,
  type CommsRaceControlItem,
  type CommsRadioClip,
  type SessionCommsResponse,
  type TelemetryWeekend,
} from '../lib/api'
import { useAuth } from '../lib/auth'
import { BracketPanel } from './ui/BracketPanel'
import { Badge, EmptyState, ErrorState, Skeleton, TabBar } from './ui/Primitives'

type RcFilter = 'all' | 'flags_sc' | 'investigations' | 'track_limits'

const FLAG_BANNER_STYLE: Record<
  string,
  { label: string; bg: string; border: string; text: string }
> = {
  GREEN: {
    label: 'GREEN FLAG',
    bg: 'bg-emerald-500/10',
    border: 'border-emerald-500/35',
    text: 'text-emerald-400 light:text-emerald-700',
  },
  YELLOW: {
    label: 'YELLOW FLAG',
    bg: 'bg-amber-500/12',
    border: 'border-amber-500/40',
    text: 'text-amber-300 light:text-amber-800',
  },
  DOUBLE_YELLOW: {
    label: 'DOUBLE YELLOW',
    bg: 'bg-amber-500/18',
    border: 'border-amber-500/50',
    text: 'text-amber-300 light:text-amber-800',
  },
  VSC: {
    label: 'VIRTUAL SAFETY CAR',
    bg: 'bg-orange-500/15',
    border: 'border-orange-500/45',
    text: 'text-orange-300 light:text-orange-800',
  },
  SAFETY_CAR: {
    label: 'SAFETY CAR',
    bg: 'bg-amber-500/20',
    border: 'border-amber-500/60',
    text: 'text-amber-200 light:text-amber-900',
  },
  RED: {
    label: 'RED FLAG',
    bg: 'bg-red-600/20',
    border: 'border-red-500/60',
    text: 'text-red-300 light:text-red-800',
  },
  CHECKERED: {
    label: 'CHECKERED FLAG',
    bg: 'bg-[var(--pw-surface-2)]',
    border: 'border-[var(--pw-border-strong)]',
    text: 'text-[var(--pw-text-strong)]',
  },
}

function eventBadge(item: CommsRaceControlItem): { label: string; className: string } {
  switch (item.event_type) {
    case 'GREEN':
      return { label: 'GREEN', className: 'bg-emerald-500/15 text-emerald-400 light:text-emerald-700 border-emerald-500/30' }
    case 'YELLOW':
      return {
        label: item.sector ? `YELLOW S${item.sector}` : 'YELLOW',
        className: 'bg-amber-500/15 text-amber-300 light:text-amber-800 border-amber-500/35',
      }
    case 'DOUBLE_YELLOW':
      return {
        label: item.sector ? `2x YELLOW S${item.sector}` : '2x YELLOW',
        className: 'bg-amber-500/25 text-amber-200 light:text-amber-900 border-amber-500/50',
      }
    case 'RED':
      return { label: 'RED FLAG', className: 'bg-red-600/20 text-red-300 light:text-red-800 border-red-500/45' }
    case 'SAFETY_CAR':
      return { label: 'SAFETY CAR', className: 'bg-amber-500/20 text-amber-300 light:text-amber-800 border-amber-500/45' }
    case 'VSC':
      return { label: 'VSC', className: 'bg-orange-500/20 text-orange-300 light:text-orange-800 border-orange-500/45' }
    case 'BLUE':
      return { label: 'BLUE FLAG', className: 'bg-sky-500/15 text-sky-300 light:text-sky-800 border-sky-500/35' }
    case 'CHECKERED':
      return { label: 'CHECKERED', className: 'bg-slate-500/20 text-[var(--pw-text-strong)] border-[var(--pw-border-strong)]' }
    case 'PENALTY':
      return { label: 'PENALTY / B&W', className: 'bg-red-500/15 text-red-300 light:text-red-800 border-red-500/35' }
    case 'INVESTIGATION':
      return { label: 'STEWARDS', className: 'bg-purple-500/15 text-purple-300 light:text-purple-800 border-purple-500/35' }
    case 'TRACK_LIMITS':
      return { label: 'TRACK LIMITS', className: 'bg-zinc-500/15 text-[var(--pw-text-muted)] border-[var(--pw-border)]' }
    default:
      return { label: 'INFO', className: 'bg-[var(--pw-surface-2)] text-[var(--pw-text-muted)] border-[var(--pw-border)]' }
  }
}

function formatLocalTime(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return '—'
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d)
}

function formatAudioSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

function RadioClipCard({
  clip,
  isActive,
  isPlaying,
  isLoading,
  currentTime,
  duration,
  playbackRate,
  hasError,
  onTogglePlay,
  onSeek,
  onCycleRate,
}: {
  clip: CommsRadioClip
  isActive: boolean
  isPlaying: boolean
  isLoading: boolean
  currentTime: number
  duration: number
  playbackRate: number
  hasError: boolean
  onTogglePlay: () => void
  onSeek: (time: number) => void
  onCycleRate: () => void
}) {
  const [imgFailed, setImgFailed] = useState(false)
  const color = teamColour(clip.team_colour)
  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0
  const canSeek = isActive && duration > 0
  const statusLabel = isLoading
    ? 'LOADING'
    : isPlaying
      ? 'PLAYING'
      : isActive && currentTime > 0
        ? 'PAUSED'
        : null

  return (
    <div className="border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)]/70 p-3.5 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-1 h-8 shrink-0"
            style={{ backgroundColor: color }}
            aria-hidden="true"
          />
          {clip.headshot_url && !imgFailed ? (
            <img
              src={clip.headshot_url}
              alt={clip.code}
              onError={() => setImgFailed(true)}
              className="w-8 h-8 object-cover bg-[var(--surface-dark)] border border-[var(--border-on-dark)] shrink-0"
            />
          ) : (
            <span
              className="w-8 h-8 flex items-center justify-center text-[11px] font-bold bg-[var(--surface-dark)] border border-[var(--border-on-dark)] text-[var(--foreground-on-dark)] shrink-0"
            >
              {clip.code}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--foreground-on-dark)]">
                {clip.code}
              </span>
              <span className="text-xs text-[var(--foreground-on-dark-muted)] truncate">
                {clip.full_name}
              </span>
            </div>
            <p className="text-[11px] uppercase tracking-[0.06em] text-[var(--foreground-on-dark-faint)] truncate">
              {clip.team_name || 'Pit Wall Radio'}
            </p>
          </div>
        </div>

        <span className="text-[11px] text-[var(--foreground-on-dark-muted)] tabular-nums shrink-0">
          {formatLocalTime(clip.date)}
        </span>
      </div>

      {/* Audio Player Controls */}
      {!clip.recording_url ? (
        <div className="flex items-center justify-between text-xs text-[var(--foreground-on-dark-faint)] bg-[var(--surface-dark)] px-3 py-2 border border-[var(--border-on-dark)]">
          <span>Audio recording unavailable</span>
        </div>
      ) : hasError ? (
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--foreground-on-dark-muted)] bg-[var(--surface-dark)] px-3 py-2 border border-[var(--border-on-dark)]">
          <span>Audio clip unavailable</span>
          <button
            type="button"
            onClick={onTogglePlay}
            className="text-[11px] uppercase tracking-[0.08em] text-[var(--accent)] hover:text-[var(--foreground-on-dark)] cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2.5 bg-[var(--surface-dark)] px-2.5 py-2 border border-[var(--border-on-dark)]">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-busy={isLoading}
            aria-label={
              isLoading
                ? `Loading ${clip.code} radio`
                : isPlaying
                  ? `Pause ${clip.code} radio`
                  : `Play ${clip.code} radio`
            }
            className="w-7 h-7 bg-[var(--accent)] text-[var(--accent-hover-text)] flex items-center justify-center shrink-0 cursor-pointer hover:brightness-110 active:scale-95 transition-transform"
          >
            {isLoading ? (
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 animate-spin" fill="none">
                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" strokeOpacity="0.25" />
                <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square" />
              </svg>
            ) : isPlaying ? (
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="currentColor">
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 ml-0.5" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
            )}
          </button>

          {/* Waveform Bars */}
          <div className="hidden sm:flex items-end gap-0.5 h-4 shrink-0" aria-hidden="true">
            {[40, 85, 55, 95, 65, 80, 45].map((h, idx) => (
              <span
                key={idx}
                className={`w-0.5 transition-all ${
                  isPlaying ? 'bg-[var(--accent)] animate-pulse' : 'bg-[var(--border-on-dark)]'
                }`}
                style={{ height: `${isPlaying ? h : Math.max(25, h * 0.6)}%` }}
              />
            ))}
          </div>

          <input
            type="range"
            min={0}
            max={canSeek ? duration : 100}
            step={0.1}
            value={canSeek ? currentTime : 0}
            disabled={!canSeek}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Audio progress"
            className={`flex-1 h-1.5 accent-[var(--accent)] ${canSeek ? 'cursor-pointer' : 'cursor-default opacity-60'}`}
            style={{
              background: `linear-gradient(to right, var(--accent) ${pct}%, var(--border-on-dark) ${pct}%)`,
            }}
          />

          {statusLabel && (
            <span
              className={`text-[10px] uppercase tracking-[0.08em] shrink-0 ${
                isLoading || isPlaying ? 'text-[var(--accent)]' : 'text-[var(--foreground-on-dark-muted)]'
              }`}
            >
              {statusLabel}
            </span>
          )}

          <span className="text-[11px] text-[var(--foreground-on-dark-muted)] tabular-nums shrink-0">
            {formatAudioSeconds(currentTime)} / {formatAudioSeconds(duration)}
          </span>

          <button
            type="button"
            onClick={onCycleRate}
            title="Cycle playback speed"
            className="px-1.5 py-0.5 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-[10px] font-medium text-[var(--foreground-on-dark)] cursor-pointer hover:border-[var(--accent)] tabular-nums shrink-0"
          >
            {playbackRate}x
          </button>
        </div>
      )}
    </div>
  )
}

function matchesFavDriver(fav: string | null | undefined, code: string, fullName: string): boolean {
  const f = fav?.trim().toLowerCase()
  if (!f) return false
  const c = code.trim().toLowerCase()
  const n = fullName.trim().toLowerCase()
  if (f === c || f === n) return true
  const last = f.split(/\s+/).pop() ?? ''
  return last.length >= 3 && n.includes(last)
}

export function CommsHub() {
  const { user, profile } = useAuth()
  const favoriteDriver = user ? profile?.favorite_driver : null
  const [year, setYear] = useState<number>(2026)
  const [years, setYears] = useState<number[]>([2026, 2025, 2024, 2023])
  const [weekends, setWeekends] = useState<TelemetryWeekend[]>([])
  const [selectedMeetingKey, setSelectedMeetingKey] = useState<number | null>(null)
  const [selectedSessionKey, setSelectedSessionKey] = useState<number | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)

  const [comms, setComms] = useState<SessionCommsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [driverFilter, setDriverFilter] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc')
  const [rcFilter, setRcFilter] = useState<RcFilter>('all')

  // Single active audio playback state
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const activeClipIdRef = useRef<string | null>(null)
  const playRequestIdRef = useRef(0)
  const playbackRateRef = useRef(1)
  const [activeClipId, setActiveClipId] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isLoadingAudio, setIsLoadingAudio] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackRate, setPlaybackRate] = useState<number>(1)
  const [failedClipIds, setFailedClipIds] = useState<Record<string, boolean>>({})

  const stopAudio = useCallback(() => {
    playRequestIdRef.current += 1
    activeClipIdRef.current = null
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    setActiveClipId(null)
    setIsPlaying(false)
    setIsLoadingAudio(false)
    setCurrentTime(0)
    setDuration(0)
  }, [])

  const loadWeekends = useCallback(async (targetYear: number) => {
    setLoading(true)
    setError(null)
    const res = await api.telemetryWeekends(targetYear)
    if (isUnavailable(res)) {
      setError(res.reason)
      setLoading(false)
      return
    }
    setYears(res.years)
    setWeekends(res.weekends)
    if (res.weekends.length > 0) {
      const firstWeekend = res.weekends[0]
      setSelectedMeetingKey(firstWeekend.meeting_key)
      const raceSess =
        firstWeekend.sessions.find((s) => s.session_type.toLowerCase() === 'race') ??
        firstWeekend.sessions[firstWeekend.sessions.length - 1]
      setSelectedSessionKey(raceSess ? raceSess.session_key : null)
    } else {
      setSelectedMeetingKey(null)
      setSelectedSessionKey(null)
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadWeekends(year)
  }, [year, loadWeekends])

  useEffect(() => {
    if (!selectedSessionKey) return
    let cancelled = false
    const run = async () => {
      setLoading(true)
      setError(null)
      stopAudio()
      setFailedClipIds({})
      const res = await api.telemetrySessionComms(selectedSessionKey)
      if (cancelled) return
      if (isUnavailable(res)) {
        setError(res.reason)
        setLoading(false)
        return
      }
      setComms(res)
      setLoading(false)
    }
    run()
    return () => {
      cancelled = true
    }
  }, [selectedSessionKey, retryNonce, stopAudio])

  useEffect(() => {
    return () => {
      stopAudio()
    }
  }, [stopAudio])

  const activeWeekend = useMemo(
    () => weekends.find((w) => w.meeting_key === selectedMeetingKey) ?? weekends[0] ?? null,
    [weekends, selectedMeetingKey],
  )

  const handleTogglePlay = (clip: CommsRadioClip) => {
    if (!clip.recording_url) return
    const audio = audioRef.current
    if (!audio) return

    const clearClipError = () => {
      setFailedClipIds((prev) => {
        if (!prev[clip.id]) return prev
        const next = { ...prev }
        delete next[clip.id]
        return next
      })
    }

    const startPlayback = (reqId: number) => {
      const playPromise = audio.play()
      if (playPromise !== undefined) {
        playPromise
          .then(() => {
            if (playRequestIdRef.current !== reqId) return
            audio.playbackRate = playbackRateRef.current
            setIsLoadingAudio(false)
            setIsPlaying(true)
          })
          .catch((err: unknown) => {
            if (playRequestIdRef.current !== reqId) return
            // Switching clips, pausing, or navigating away aborts the in-flight play() promise.
            if (err instanceof DOMException && err.name === 'AbortError') {
              setIsLoadingAudio(false)
              setIsPlaying(false)
              return
            }
            setIsLoadingAudio(false)
            setIsPlaying(false)
            setFailedClipIds((prev) => ({ ...prev, [clip.id]: true }))
          })
      }
    }

    if (activeClipId === clip.id && !failedClipIds[clip.id]) {
      if (isLoadingAudio) {
        playRequestIdRef.current += 1
        audio.pause()
        setIsLoadingAudio(false)
        setIsPlaying(false)
        return
      }
      if (isPlaying) {
        audio.pause()
        return
      }
      if (audio.ended) {
        audio.currentTime = 0
        setCurrentTime(0)
      }
      playRequestIdRef.current += 1
      const reqId = playRequestIdRef.current
      clearClipError()
      setIsLoadingAudio(true)
      audio.defaultPlaybackRate = playbackRateRef.current
      audio.playbackRate = playbackRateRef.current
      startPlayback(reqId)
      return
    }

    // Enforce single active playback when switching or retrying
    playRequestIdRef.current += 1
    const reqId = playRequestIdRef.current
    clearClipError()
    activeClipIdRef.current = clip.id
    setActiveClipId(clip.id)
    setIsPlaying(false)
    setIsLoadingAudio(true)
    setCurrentTime(0)
    setDuration(0)

    audio.pause()
    audio.src = clip.recording_url
    audio.defaultPlaybackRate = playbackRateRef.current
    audio.playbackRate = playbackRateRef.current
    audio.load()
    startPlayback(reqId)
  }

  const handleSeek = (clipId: string, time: number) => {
    if (activeClipId !== clipId || !audioRef.current) return
    const maxDur = Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : 0
    if (maxDur <= 0) return
    const clamped = Math.max(0, Math.min(time, maxDur))
    audioRef.current.currentTime = clamped
    setCurrentTime(clamped)
  }

  const handleCycleRate = () => {
    const next = playbackRate === 1 ? 1.25 : playbackRate === 1.25 ? 1.5 : 1
    playbackRateRef.current = next
    setPlaybackRate(next)
    if (audioRef.current) {
      audioRef.current.defaultPlaybackRate = next
      audioRef.current.playbackRate = next
    }
  }

  const favCommsDriver = useMemo(() => {
    if (!comms || !favoriteDriver) return null
    return comms.drivers.find((d) => matchesFavDriver(favoriteDriver, d.code, d.full_name)) ?? null
  }, [comms, favoriteDriver])

  const filteredRadio = useMemo(() => {
    if (!comms) return []
    const q = searchQuery.trim().toLowerCase()
    const list = comms.radio.filter((r) => {
      if (driverFilter !== 'all' && String(r.driver_number) !== driverFilter) return false
      if (
        q &&
        !r.code.toLowerCase().includes(q) &&
        !r.full_name.toLowerCase().includes(q) &&
        !r.team_name.toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
    return sortOrder === 'desc' ? [...list].reverse() : list
  }, [comms, driverFilter, searchQuery, sortOrder])

  const filteredRc = useMemo(() => {
    if (!comms) return []
    const list = comms.race_control.filter((item) => {
      if (rcFilter === 'all') return true
      return item.filter_group === rcFilter
    })
    return [...list].reverse()
  }, [comms, rcFilter])

  const bannerStyle =
    FLAG_BANNER_STYLE[comms?.flag_banner.status ?? 'GREEN'] ?? FLAG_BANNER_STYLE.GREEN

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 animate-fadeIn bg-[var(--surface-black)] text-[var(--foreground-on-dark)]">
      {/* Shared hidden audio element enforcing single active playback */}
      <audio
        ref={audioRef}
        preload="none"
        onLoadStart={() => {
          if (activeClipIdRef.current) setIsLoadingAudio(true)
        }}
        onLoadedMetadata={() => {
          const audio = audioRef.current
          if (!audio) return
          const d = Number.isFinite(audio.duration) ? audio.duration : 0
          setDuration(d)
          audio.playbackRate = playbackRateRef.current
        }}
        onDurationChange={() => {
          const audio = audioRef.current
          if (!audio) return
          const d = Number.isFinite(audio.duration) ? audio.duration : 0
          setDuration(d)
        }}
        onCanPlay={() => setIsLoadingAudio(false)}
        onWaiting={() => {
          if (activeClipIdRef.current) setIsLoadingAudio(true)
        }}
        onPlaying={() => {
          setIsLoadingAudio(false)
          setIsPlaying(true)
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => {
          setIsPlaying(false)
          setIsLoadingAudio(false)
        }}
        onTimeUpdate={() => {
          if (audioRef.current) {
            setCurrentTime(audioRef.current.currentTime || 0)
          }
        }}
        onEnded={() => {
          setIsPlaying(false)
          setIsLoadingAudio(false)
          setCurrentTime(0)
          if (audioRef.current) {
            audioRef.current.currentTime = 0
          }
        }}
        onError={() => {
          const audio = audioRef.current
          const clipId = activeClipIdRef.current
          if (!audio?.getAttribute('src') || !clipId) return
          setFailedClipIds((prev) => ({ ...prev, [clipId]: true }))
          setIsLoadingAudio(false)
          setIsPlaying(false)
        }}
      />

      {/* Header & Session Picker */}
      <BracketPanel variant="dark" className="p-5 sm:p-6 border border-[var(--border-on-dark)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-[var(--accent)] mb-1">
              <span className="w-2 h-2 bg-[var(--accent-badge)]" aria-hidden="true" />
              <span>FIA RACE CONTROL &amp; PIT-WALL AUDIO</span>
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
              TEAM RADIO &amp; RACE CONTROL<span className="text-[var(--accent)]">.</span>
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Season year"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="h-9 px-3 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs font-medium uppercase text-[var(--foreground-on-dark)] focus:border-[var(--accent)] focus:outline-none"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <select
              aria-label="Grand Prix weekend"
              value={activeWeekend?.meeting_key ?? ''}
              onChange={(e) => {
                const mk = Number(e.target.value)
                setSelectedMeetingKey(mk)
                const wk = weekends.find((w) => w.meeting_key === mk)
                if (wk && wk.sessions.length > 0) {
                  const pref =
                    wk.sessions.find((s) => s.session_type.toLowerCase() === 'race') ??
                    wk.sessions[wk.sessions.length - 1]
                  setSelectedSessionKey(pref.session_key)
                }
              }}
              className="h-9 px-3 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs font-medium uppercase tracking-[0.06em] text-[var(--foreground-on-dark)] max-w-[280px] focus:border-[var(--accent)] focus:outline-none"
            >
              {weekends.map((w) => (
                <option key={w.meeting_key} value={w.meeting_key}>
                  {w.meeting_name} ({w.circuit_short_name})
                </option>
              ))}
            </select>
          </div>
        </div>

        {activeWeekend && (
          <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-[var(--border-on-dark)]">
            {activeWeekend.sessions.map((sess) => {
              const active = sess.session_key === selectedSessionKey
              return (
                <button
                  key={sess.session_key}
                  type="button"
                  onClick={() => setSelectedSessionKey(sess.session_key)}
                  className={`px-3 py-1.5 text-xs font-medium uppercase tracking-[0.1em] transition-colors cursor-pointer border ${
                    active
                      ? 'bg-[var(--accent)] text-[var(--accent-hover-text)] border-[var(--accent)]'
                      : 'bg-[var(--surface-dark-raised)] text-[var(--foreground-on-dark-muted)] border-[var(--border-on-dark)] hover:text-[var(--foreground-on-dark)] hover:border-[var(--accent)]/60'
                  }`}
                >
                  {sess.session_name}
                </button>
              )
            })}
          </div>
        )}
      </BracketPanel>

      {loading ? (
        <Skeleton className="h-96" />
      ) : error || !comms ? (
        <ErrorState
          title="Could not load radio & race control"
          reason={error ?? 'comms_unavailable'}
          onRetry={() => setRetryNonce((n) => n + 1)}
        />
      ) : (
        <>
          {/* High-Visibility Session Flag Status Banner */}
          <div
            className={`border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${bannerStyle.bg} ${bannerStyle.border}`}
          >
            <div className="flex items-center gap-3">
              <span className={`text-xs font-bold uppercase tracking-[0.14em] ${bannerStyle.text}`}>
                {bannerStyle.label}
              </span>
              <span className="text-xs text-[var(--foreground-on-dark)]">
                {comms.flag_banner.message}
              </span>
            </div>
            <span className="text-[11px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)] tabular-nums">
              {comms.radio.length} RADIO CLIPS · {comms.race_control.length} NOTICES
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Team Radio Feed */}
            <BracketPanel variant="dark" className="lg:col-span-6 p-4 sm:p-5 border border-[var(--border-on-dark)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
                  TEAM RADIO
                </h2>
                <button
                  type="button"
                  onClick={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                  className="text-xs uppercase tracking-[0.1em] text-[var(--accent)] hover:text-[var(--foreground-on-dark)] cursor-pointer"
                >
                  SORT: {sortOrder === 'desc' ? 'NEWEST' : 'OLDEST'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Filter radio by driver"
                  value={driverFilter}
                  onChange={(e) => setDriverFilter(e.target.value)}
                  className="h-8 px-2.5 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs text-[var(--foreground-on-dark)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="all">All drivers</option>
                  {comms.drivers.map((d) => (
                    <option key={d.driver_number} value={String(d.driver_number)}>
                      #{d.driver_number} {d.code}
                    </option>
                  ))}
                </select>
                {favCommsDriver && (
                  <button
                    type="button"
                    onClick={() =>
                      setDriverFilter((prev) =>
                        prev === String(favCommsDriver.driver_number)
                          ? 'all'
                          : String(favCommsDriver.driver_number),
                      )
                    }
                    className={`h-8 px-2.5 border text-[10px] font-semibold uppercase tracking-[0.1em] cursor-pointer transition-colors shrink-0 ${
                      driverFilter === String(favCommsDriver.driver_number)
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-hover-text)]'
                        : 'border-[var(--accent)]/60 bg-[var(--accent)]/10 text-[var(--accent)] hover:bg-[var(--accent)]/20'
                    }`}
                  >
                    FAV · {favCommsDriver.code}
                  </button>
                )}
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search driver or team"
                  aria-label="Search team radio"
                  className="flex-1 min-w-[160px] h-8 px-3 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs text-[var(--foreground-on-dark)] placeholder:text-[var(--foreground-on-dark-faint)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              {filteredRadio.length === 0 ? (
                <EmptyState
                  title="No team radio clips"
                  description="F1 did not publish team radio for this session or filter selection."
                />
              ) : (
                <div
                  data-lenis-prevent
                  className="space-y-2.5 max-h-[600px] overflow-y-auto overscroll-contain pr-1"
                >
                  {filteredRadio.map((clip) => (
                    <RadioClipCard
                      key={clip.id}
                      clip={clip}
                      isActive={activeClipId === clip.id}
                      isPlaying={activeClipId === clip.id && isPlaying}
                      isLoading={activeClipId === clip.id && isLoadingAudio}
                      currentTime={activeClipId === clip.id ? currentTime : 0}
                      duration={activeClipId === clip.id ? duration : 0}
                      playbackRate={playbackRate}
                      hasError={Boolean(failedClipIds[clip.id])}
                      onTogglePlay={() => handleTogglePlay(clip)}
                      onSeek={(t) => handleSeek(clip.id, t)}
                      onCycleRate={handleCycleRate}
                    />
                  ))}
                </div>
              )}
            </BracketPanel>

            {/* Race Control Feed */}
            <BracketPanel variant="dark" className="lg:col-span-6 p-4 sm:p-5 border border-[var(--border-on-dark)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
                  RACE CONTROL
                </h2>
                <TabBar
                  active={rcFilter}
                  onChange={setRcFilter}
                  tabs={[
                    { id: 'all', label: 'All' },
                    { id: 'flags_sc', label: 'Flags & SC' },
                    { id: 'investigations', label: 'Stewards' },
                    { id: 'track_limits', label: 'Track Limits' },
                  ]}
                />
              </div>

              {filteredRc.length === 0 ? (
                <EmptyState
                  title="No race control messages"
                  description="No messages match the selected category for this session."
                />
              ) : (
                <div
                  data-lenis-prevent
                  className="divide-y divide-[var(--border-on-dark)] max-h-[600px] overflow-y-auto overscroll-contain pr-1"
                >
                  {filteredRc.map((item) => {
                    const badge = eventBadge(item)
                    return (
                      <div key={item.id} className="py-3 flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 border text-[10px] font-semibold uppercase tracking-[0.08em] ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            {item.lap_number ? (
                              <Badge variant="neutral">LAP {item.lap_number}</Badge>
                            ) : null}
                          </div>
                          <p className="text-xs text-white leading-relaxed">
                            {item.message}
                          </p>
                        </div>
                        <span className="text-[11px] text-[#b6c1c8] tabular-nums shrink-0">
                          {formatLocalTime(item.date)}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
            </BracketPanel>
          </div>
        </>
      )}
    </div>
  )
}
