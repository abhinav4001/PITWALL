import React, { useEffect, useRef, useState } from 'react'
import { api, formatClock, isUnavailable } from '../lib/api'
import { BracketPanel } from './ui/BracketPanel'
import { Badge } from './ui/Primitives'

interface ChatEntry {
  id: string
  role: 'user' | 'engineer'
  text: string
  isError?: boolean
  keyNumbers?: Record<string, number>
  nSims?: number
  strategyId?: string
}

const QUICK_PROMPTS = [
  'What is the optimal pit window?',
  'Compare 1-stop vs 2-stop',
  'Should we undercut now?',
  'How is tyre degradation looking?',
] as const

function cleanMessageText(raw: string): string {
  return raw
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .trim()
}

function formatStatValue(key: string, value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (key === 'p_beat_rival') return `${(value * 100).toFixed(0)}%`
  if (key.endsWith('_s')) return formatClock(value)
  return value.toFixed(2)
}

function formatStatLabel(key: string): string {
  switch (key) {
    case 'expected_total_s':
      return 'EXP'
    case 'p10_s':
      return 'P10'
    case 'p50_s':
      return 'P50'
    case 'p90_s':
      return 'P90'
    case 'p_beat_rival':
      return 'BEAT RIVAL'
    default:
      return key.toUpperCase()
  }
}

export function StrategyChatPanel({
  sessionKey,
  driverNumber,
  driverCode,
  elapsedS,
}: {
  sessionKey: number | null
  driverNumber: number | null
  driverCode?: string
  elapsedS: number
}) {
  const [messages, setMessages] = useState<ChatEntry[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const el = listRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }, [messages, sending])

  const sendQuery = async (raw: string) => {
    const query = raw.trim()
    if (!query || sending) return

    const userEntry: ChatEntry = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: query,
    }
    const history = messages.slice(-8).map(({ role, text }) => ({ role, text }))
    setMessages((prev) => [...prev, userEntry])
    setInput('')
    setSending(true)

    const res = await api.chat(query, driverNumber ?? undefined, sessionKey, elapsedS, history)
    if (!mountedRef.current) return

    if (isUnavailable(res) || res.available === false) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'engineer',
          text: res.message ?? `Strategy engineer unavailable (${res.reason ?? 'unavailable'}).`,
          isError: true,
        },
      ])
      setSending(false)
      return
    }

    setMessages((prev) => [
      ...prev,
      {
        id: `e-${Date.now()}`,
        role: 'engineer',
        text: res.message ?? 'Simulation complete.',
        keyNumbers: res.key_numbers,
        nSims: res.n_sims,
        strategyId: res.strategy?.strategy_id,
      },
    ])
    setSending(false)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    void sendQuery(input)
  }

  return (
    <BracketPanel variant="dark" className="border border-[var(--border-on-dark)] p-4 sm:p-5 flex flex-col h-full min-h-[380px] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
            RACE ENGINEER CHAT
          </h2>
          <p className="text-[11px] uppercase tracking-[0.1em] text-[var(--foreground-on-dark-muted)]">
            {driverCode ? `${driverCode} (#${driverNumber})` : driverNumber != null ? `DRIVER #${driverNumber}` : 'FIELD CONTEXT'} · SIMULATION-BACKED
          </p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => setMessages([])}
            disabled={sending}
            className="h-7 px-2.5 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--foreground-on-dark-muted)] hover:text-[var(--foreground-on-dark)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-50"
          >
            CLEAR
          </button>
        )}
      </div>

      {/* Quick-prompt chips */}
      <div className="flex flex-wrap gap-1.5 shrink-0">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={sending}
            onClick={() => void sendQuery(prompt)}
            className="px-2.5 py-1 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-[11px] text-[var(--foreground-on-dark-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer transition-colors disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Chat history */}
      <div
        ref={listRef}
        data-lenis-prevent
        className="border border-[var(--border-on-dark)] bg-[var(--surface-dark)] p-3 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-3"
      >
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center px-4">
            <p className="text-xs text-[var(--foreground-on-dark-muted)] max-w-sm">
              Ask the Race Engineer about pit windows, 1-stop vs 2-stop pace, undercuts, or tyre
              degradation. Every number comes directly from the simulation engine.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[90%] px-3 py-2 text-xs leading-relaxed border ${
                  msg.role === 'user'
                    ? 'border-[var(--accent)]/50 bg-[var(--accent)]/15 text-[var(--foreground-on-dark)]'
                    : msg.isError
                      ? 'border-amber-400/50 bg-amber-500/10 text-amber-200'
                      : 'border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-[var(--foreground-on-dark)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1 text-[10px] uppercase tracking-[0.12em]">
                  <span className={msg.role === 'user' ? 'text-[var(--accent)]' : 'text-[var(--foreground-on-dark-muted)]'}>
                    {msg.role === 'user' ? 'PIT WALL' : 'RACE ENGINEER'}
                  </span>
                  {msg.nSims != null && (
                    <Badge variant="accent">{msg.nSims.toLocaleString()} SIMS</Badge>
                  )}
                </div>

                <p className="whitespace-pre-line">{cleanMessageText(msg.text)}</p>

                {msg.keyNumbers && Object.keys(msg.keyNumbers).length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2 pt-2 border-t border-[var(--border-on-dark)]">
                    {Object.entries(msg.keyNumbers).map(([k, v]) => (
                      <span
                        key={`${msg.id}-${k}`}
                        className="px-2 py-0.5 border border-[var(--border-on-dark)] bg-[var(--surface-dark)] text-[10px] tabular-nums"
                      >
                        <span className="text-[var(--foreground-on-dark-muted)] mr-1">{formatStatLabel(k)}</span>
                        <span className="text-[var(--accent)] font-semibold">{formatStatValue(k, v)}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        {sending && (
          <div className="text-[11px] uppercase tracking-[0.12em] text-[var(--accent)] animate-pulse">
            RUNNING MONTE CARLO SIMULATION...
          </div>
        )}
      </div>

      {/* Input form */}
      <form onSubmit={handleSubmit} className="flex gap-2 shrink-0">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
          placeholder="Ask Race Engineer (e.g. Compare 1-stop vs 2-stop)..."
          aria-label="Ask Race Engineer"
          className="flex-1 h-9 px-3 border border-[var(--border-on-dark)] bg-[var(--surface-dark-raised)] text-xs text-[var(--foreground-on-dark)] placeholder:text-[var(--foreground-on-dark-faint)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="h-9 px-4 border border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-hover-text)] text-xs font-bold uppercase tracking-[0.12em] cursor-pointer hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {sending ? '...' : 'SEND'}
        </button>
      </form>
    </BracketPanel>
  )
}
