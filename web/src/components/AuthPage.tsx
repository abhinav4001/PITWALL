import React, { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import { BrandLogo } from './BrandLogo'
import type { AppView } from './Masthead'
import { BracketPanel } from './ui/BracketPanel'
import { ChamferButton } from './ui/ChamferButton'
import { ContourBackdrop } from './ui/ContourBackdrop'

export type AuthMode = 'signin' | 'signup' | 'forgot' | 'recovery'

function GoogleGIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  )
}

export function AuthPage({
  initialMode = 'signin',
  onNavigate,
}: {
  initialMode?: AuthMode
  onNavigate: (view: AppView) => void
}) {
  const {
    user,
    passwordRecovery,
    supabaseConfigured,
    signInWithPassword,
    signUpWithPassword,
    signInWithGoogle,
    resetPasswordForEmail,
    updatePassword,
  } = useAuth()

  const [mode, setMode] = useState<AuthMode>(passwordRecovery ? 'recovery' : initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (passwordRecovery) {
      setMode('recovery')
      return
    }
    setMode(initialMode)
    setError(null)
    setNotice(null)
  }, [initialMode, passwordRecovery])

  useEffect(() => {
    if (user && !passwordRecovery && mode !== 'recovery') {
      onNavigate('home')
    }
  }, [user, passwordRecovery, mode, onNavigate])

  const switchMode = (next: AuthMode) => {
    setMode(next)
    setError(null)
    setNotice(null)
    if (next === 'signin') onNavigate('login')
    if (next === 'signup') onNavigate('signup')
  }

  const validate = (): string | null => {
    if (mode === 'recovery') {
      if (password.length < 6) {
        return 'Password must be at least 6 characters.'
      }
      return null
    }
    const trimmed = email.trim()
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      return 'Enter a valid email address.'
    }
    if (mode !== 'forgot' && password.length < 6) {
      return 'Password must be at least 6 characters.'
    }
    return null
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setNotice(null)

    const validationError = validate()
    if (validationError) {
      setError(validationError)
      return
    }

    setSubmitting(true)
    try {
      if (mode === 'recovery') {
        const res = await updatePassword(password)
        if (res.error) {
          setError(res.error)
        } else {
          setPassword('')
          setNotice('Password updated. Redirecting to PitWall...')
          onNavigate('home')
        }
      } else if (mode === 'signin') {
        const res = await signInWithPassword(email.trim(), password)
        if (res.error) setError(res.error)
        else onNavigate('home')
      } else if (mode === 'signup') {
        const res = await signUpWithPassword(email.trim(), password, displayName.trim() || undefined)
        if (res.error) {
          setError(res.error)
        } else if (res.needsEmailConfirmation) {
          setNotice('Account created. Check your inbox to confirm your email before signing in.')
        } else {
          onNavigate('home')
        }
      } else {
        const res = await resetPasswordForEmail(email.trim())
        if (res.error) {
          setError(res.error)
        } else {
          setNotice('Password reset link sent. Check your email inbox.')
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication request failed.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleGoogle = async () => {
    setError(null)
    setNotice(null)
    setGoogleLoading(true)
    try {
      const res = await signInWithGoogle()
      if (res.error) {
        setError(res.error)
        setGoogleLoading(false)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.')
      setGoogleLoading(false)
    }
  }

  const headline =
    mode === 'recovery'
      ? 'SET NEW PASSWORD'
      : mode === 'signin'
        ? "LET'S GET YOU SIGNED IN"
        : mode === 'signup'
          ? 'CREATE YOUR PITWALL ACCOUNT'
          : 'RESET PASSWORD'

  return (
    <div className="relative min-h-screen bg-[var(--background)] text-[var(--foreground)] flex flex-col overflow-hidden">
      <ContourBackdrop tone="light" />

      {/* Top Bar */}
      <header className="relative z-10 max-w-7xl w-full mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          aria-label="Back to PitWall Home"
          className="flex items-center cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-sm py-1"
        >
          <BrandLogo tone="light" className="h-6 sm:h-7 w-auto" />
        </button>

        <div className="flex items-center gap-2 text-xs uppercase tracking-[0.12em]">
          {mode === 'signin' ? (
            <>
              <span className="hidden sm:inline text-[var(--foreground-mid)]">NO ACCOUNT YET?</span>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className="font-semibold text-[var(--foreground)] border-b-2 border-[var(--accent)] hover:text-[var(--accent-text-on-light)] transition-colors cursor-pointer py-0.5"
              >
                SIGN UP
              </button>
            </>
          ) : (
            <>
              <span className="hidden sm:inline text-[var(--foreground-mid)]">
                ALREADY HAVE AN ACCOUNT?
              </span>
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="font-semibold text-[var(--foreground)] border-b-2 border-[var(--accent)] hover:text-[var(--accent-text-on-light)] transition-colors cursor-pointer py-0.5"
              >
                SIGN IN
              </button>
            </>
          )}
        </div>
      </header>

      {/* Centered Auth Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-10">
        <div className="relative w-full max-w-[440px]">
          {/* Angled Dark + Accent Chamfered Plate */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-3 -right-3 w-full h-full bg-[var(--surface-black)]"
            style={{
              clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 22px), calc(100% - 22px) 100%, 0 100%)',
            }}
          >
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-[var(--accent)]" />
          </div>

          <BracketPanel
            variant="light"
            bracketColor="var(--accent)"
            className="relative bg-[var(--surface-card)] border border-[var(--border-muted)] p-7 sm:p-9"
          >
            <div className="mb-6">
              <div className="text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--accent-text-on-light)] mb-2">
                PITWALL // PADDOCK ACCESS
              </div>
              <h1 className="font-display text-3xl sm:text-4xl font-bold uppercase tracking-tight leading-none text-[var(--foreground)]">
                {headline}
              </h1>
            </div>

            {!supabaseConfigured && (
              <div
                role="status"
                className="mb-5 border border-[var(--accent)] bg-[var(--background)] px-3.5 py-2.5 text-xs text-[var(--foreground)]"
              >
                Supabase credentials are missing. Configure{' '}
                <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
                <code className="font-mono">VITE_SUPABASE_PUBLISHABLE_KEY</code> in{' '}
                <code className="font-mono">web/.env.local</code>.
              </div>
            )}

            {mode !== 'forgot' && mode !== 'recovery' && (
              <>
                <button
                  type="button"
                  onClick={handleGoogle}
                  disabled={googleLoading || !supabaseConfigured}
                  className="w-full h-11 px-4 border border-[var(--border-muted)] bg-[var(--surface-card)] hover:border-[var(--foreground)] hover:bg-[var(--background)] text-[var(--foreground)] text-xs font-medium uppercase tracking-[0.12em] flex items-center justify-center gap-3 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {googleLoading ? (
                    <span className="w-4 h-4 border-2 border-[var(--foreground)] border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <GoogleGIcon />
                  )}
                  <span>{googleLoading ? 'REDIRECTING TO GOOGLE...' : 'SIGN IN WITH GOOGLE'}</span>
                </button>

                <div className="my-6 flex items-center gap-3">
                  <div className="flex-1 h-px bg-[var(--border-muted)]" />
                  <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--foreground-soft)]">
                    OR
                  </span>
                  <div className="flex-1 h-px bg-[var(--border-muted)]" />
                </div>
              </>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label
                    htmlFor="auth-display-name"
                    className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--foreground-subtle)] mb-1.5"
                  >
                    DISPLAY NAME
                  </label>
                  <input
                    id="auth-display-name"
                    type="text"
                    autoComplete="name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Alex Vowles"
                    className="w-full h-11 px-3.5 bg-[var(--background)] border border-[var(--border-muted)] text-sm text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:outline-none focus:border-[var(--accent)] focus:ring-1 focus:ring-[var(--accent)] transition-colors"
                  />
                </div>
              )}

              {mode !== 'recovery' && (
                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--foreground-subtle)] mb-1.5"
                  >
                    EMAIL <span className="text-[var(--accent-text-on-light)]">*</span>
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="driver@pitwall.app"
                    className="w-full h-11 px-3.5 bg-[var(--background)] border border-[var(--border-muted)] text-sm text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:outline-none focus:border-[var(--accent)] focus:ring-1 focus:ring-[var(--accent)] transition-colors"
                  />
                </div>
              )}

              {mode !== 'forgot' && mode !== 'recovery' && (
                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--foreground-subtle)] mb-1.5"
                  >
                    PASSWORD <span className="text-[var(--accent-text-on-light)]">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-11 pl-3.5 pr-16 bg-[var(--background)] border border-[var(--border-muted)] text-sm text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] focus:outline-none focus:border-[var(--accent)] focus:ring-1 focus:ring-[var(--accent)] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--foreground-mid)] hover:text-[var(--foreground)] cursor-pointer"
                    >
                      {showPassword ? 'HIDE' : 'SHOW'}
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="border-l-2 border-[#CC1E4A] bg-[#182957] px-3 py-2 text-xs text-[#F4F7FC]"
                >
                  {error}
                </div>
              )}

              {notice && (
                <div
                  role="status"
                  className="border-l-2 border-[var(--accent)] bg-[var(--surface-muted)] px-3 py-2 text-xs text-[var(--foreground)]"
                >
                  {notice}
                </div>
              )}

              <div className="pt-1">
                <ChamferButton
                  type="submit"
                  size="lg"
                  tone="cta"
                  disabled={submitting || !supabaseConfigured}
                  className="w-full justify-center"
                >
                  {submitting
                    ? 'PROCESSING...'
                    : mode === 'recovery'
                      ? 'UPDATE PASSWORD'
                      : mode === 'signin'
                        ? 'SIGN IN'
                        : mode === 'signup'
                          ? 'CREATE ACCOUNT'
                          : 'SEND RESET LINK'}
                </ChamferButton>
              </div>
            </form>

            <div className="mt-6 pt-5 border-t border-[var(--border-muted)] flex items-center justify-between text-[11px] uppercase tracking-[0.12em]">
              {mode === 'forgot' ? (
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="text-[var(--foreground)] hover:text-[var(--accent-text-on-light)] font-medium cursor-pointer"
                >
                  ← BACK TO SIGN IN
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  className="text-[var(--foreground-mid)] hover:text-[var(--foreground)] font-medium cursor-pointer"
                >
                  FORGOT YOUR PASSWORD?
                </button>
              )}

              <button
                type="button"
                onClick={() => onNavigate('home')}
                className="text-[var(--foreground-mid)] hover:text-[var(--foreground)] cursor-pointer"
              >
                CONTINUE AS GUEST
              </button>
            </div>
          </BracketPanel>
        </div>
      </main>
    </div>
  )
}
