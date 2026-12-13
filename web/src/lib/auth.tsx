import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase, supabaseConfigured, type UserProfile } from './supabase'

interface AuthResult {
  error: string | null
}

interface AuthContextValue {
  user: User | null
  session: Session | null
  profile: UserProfile | null
  loading: boolean
  passwordRecovery: boolean
  supabaseConfigured: boolean
  signInWithPassword: (email: string, password: string) => Promise<AuthResult>
  signUpWithPassword: (
    email: string,
    password: string,
    displayName?: string,
  ) => Promise<AuthResult & { needsEmailConfirmation?: boolean }>
  signInWithGoogle: () => Promise<AuthResult>
  resetPasswordForEmail: (email: string) => Promise<AuthResult>
  updatePassword: (password: string) => Promise<AuthResult>
  updateProfile: (patch: {
    display_name?: string | null
    favorite_driver?: string | null
    favorite_team?: string | null
  }) => Promise<AuthResult>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function buildAuthRedirectUrl(subpath = ''): string {
  const base = (import.meta.env.BASE_URL ?? '/').replace(/\/+$/, '')
  const cleanSubpath = subpath ? `/${subpath.replace(/^\/+/, '')}` : ''
  return `${window.location.origin}${base}${cleanSubpath}`
}

const AUTH_FREE_ATTEMPTS = 3
const AUTH_BASE_BACKOFF_MS = 2000
const AUTH_MAX_BACKOFF_MS = 60_000

interface RateLimitEntry {
  failures: number
  blockedUntil: number
}

const authRateLimits = new Map<string, RateLimitEntry>()

function checkAuthRateLimit(action: string): string | null {
  const entry = authRateLimits.get(action)
  if (!entry) return null
  const remainingMs = entry.blockedUntil - Date.now()
  if (remainingMs > 0) {
    const seconds = Math.ceil(remainingMs / 1000)
    return `Too many attempts. Please wait ${seconds}s before trying again.`
  }
  return null
}

function recordAuthAttempt(action: string, succeeded: boolean): void {
  if (succeeded) {
    authRateLimits.delete(action)
    return
  }
  const prev = authRateLimits.get(action) ?? { failures: 0, blockedUntil: 0 }
  const failures = prev.failures + 1
  const backoffMs =
    failures > AUTH_FREE_ATTEMPTS
      ? Math.min(AUTH_MAX_BACKOFF_MS, AUTH_BASE_BACKOFF_MS * 2 ** (failures - AUTH_FREE_ATTEMPTS - 1))
      : 0
  authRateLimits.set(action, {
    failures,
    blockedUntil: backoffMs > 0 ? Date.now() + backoffMs : 0,
  })
}

async function fetchOrInitProfile(user: User): Promise<UserProfile | null> {
  if (!supabase) return null
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle()

    if (error) return null
    if (data) return data as UserProfile

    const fallbackName =
      (user.user_metadata?.full_name as string | undefined) ??
      (user.user_metadata?.name as string | undefined) ??
      user.email?.split('@')[0] ??
      null
    const fallbackAvatar =
      (user.user_metadata?.avatar_url as string | undefined) ??
      (user.user_metadata?.picture as string | undefined) ??
      null

    const { data: inserted } = await supabase
      .from('profiles')
      .upsert(
        {
          id: user.id,
          email: user.email ?? null,
          display_name: fallbackName,
          avatar_url: fallbackAvatar,
        },
        { onConflict: 'id' },
      )
      .select('*')
      .maybeSingle()

    return (inserted as UserProfile | null) ?? null
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [loading, setLoading] = useState<boolean>(supabaseConfigured)
  const [passwordRecovery, setPasswordRecovery] = useState<boolean>(false)
  const profileReqIdRef = useRef(0)

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }

    let active = true

    const syncSession = async (nextSession: Session | null) => {
      const reqId = ++profileReqIdRef.current
      if (!active) return
      setSession(nextSession)
      setUser(nextSession?.user ?? null)
      if (nextSession?.user) {
        const prof = await fetchOrInitProfile(nextSession.user)
        if (active && reqId === profileReqIdRef.current) {
          setProfile(prof)
        }
      } else {
        setProfile(null)
      }
    }

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        await syncSession(data.session ?? null)
      })
      .catch(() => {
        if (active) {
          setSession(null)
          setUser(null)
          setProfile(null)
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    const { data: sub } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      if (!active) return
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true)
      } else if (event === 'SIGNED_OUT') {
        setPasswordRecovery(false)
      }
      await syncSession(nextSession)
      if (active) setLoading(false)
    })

    return () => {
      active = false
      sub.subscription.unsubscribe()
    }
  }, [])

  const signInWithPassword = useCallback(async (email: string, password: string) => {
    if (!supabase) {
      return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.' }
    }
    const limited = checkAuthRateLimit('signIn')
    if (limited) return { error: limited }
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      recordAuthAttempt('signIn', !error)
      return { error: error?.message ?? null }
    } catch (err) {
      recordAuthAttempt('signIn', false)
      return { error: err instanceof Error ? err.message : 'Unable to sign in.' }
    }
  }, [])

  const signUpWithPassword = useCallback(
    async (email: string, password: string, displayName?: string) => {
      if (!supabase) {
        return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.' }
      }
      const limited = checkAuthRateLimit('signUp')
      if (limited) return { error: limited }
      try {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: displayName ? { full_name: displayName } : undefined,
            emailRedirectTo: buildAuthRedirectUrl('login'),
          },
        })
        if (error) {
          recordAuthAttempt('signUp', false)
          return { error: error.message }
        }
        recordAuthAttempt('signUp', true)
        const needsEmailConfirmation = !data.session
        return { error: null, needsEmailConfirmation }
      } catch (err) {
        recordAuthAttempt('signUp', false)
        return { error: err instanceof Error ? err.message : 'Unable to sign up.' }
      }
    },
    [],
  )

  const signInWithGoogle = useCallback(async () => {
    if (!supabase) {
      return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.' }
    }
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: buildAuthRedirectUrl(),
        },
      })
      return { error: error?.message ?? null }
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Unable to start Google sign-in.' }
    }
  }, [])

  const resetPasswordForEmail = useCallback(async (email: string) => {
    if (!supabase) {
      return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.' }
    }
    const limited = checkAuthRateLimit('resetPassword')
    if (limited) return { error: limited }
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: buildAuthRedirectUrl('login'),
      })
      recordAuthAttempt('resetPassword', !error)
      return { error: error?.message ?? null }
    } catch (err) {
      recordAuthAttempt('resetPassword', false)
      return { error: err instanceof Error ? err.message : 'Unable to send reset email.' }
    }
  }, [])

  const updatePassword = useCallback(async (password: string) => {
    if (!supabase) {
      return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.' }
    }
    const limited = checkAuthRateLimit('updatePassword')
    if (limited) return { error: limited }
    try {
      const { error } = await supabase.auth.updateUser({ password })
      recordAuthAttempt('updatePassword', !error)
      if (!error) setPasswordRecovery(false)
      return { error: error?.message ?? null }
    } catch (err) {
      recordAuthAttempt('updatePassword', false)
      return { error: err instanceof Error ? err.message : 'Unable to update password.' }
    }
  }, [])

  const updateProfile = useCallback(
    async (patch: {
      display_name?: string | null
      favorite_driver?: string | null
      favorite_team?: string | null
    }) => {
      if (!supabase || !user) {
        return { error: 'You must be signed in to update your profile.' }
      }
      try {
        const { data, error } = await supabase
          .from('profiles')
          .upsert(
            {
              id: user.id,
              email: user.email ?? null,
              ...patch,
            },
            { onConflict: 'id' },
          )
          .select('*')
          .maybeSingle()

        if (error) return { error: error.message }
        if (data) setProfile(data as UserProfile)
        return { error: null }
      } catch (err) {
        return { error: err instanceof Error ? err.message : 'Unable to update profile.' }
      }
    },
    [user],
  )

  const signOut = useCallback(async () => {
    profileReqIdRef.current += 1
    setPasswordRecovery(false)
    if (!supabase) return
    try {
      await supabase.auth.signOut()
    } finally {
      setSession(null)
      setUser(null)
      setProfile(null)
    }
  }, [])

  const value = useMemo(
    () => ({
      user,
      session,
      profile,
      loading,
      passwordRecovery,
      supabaseConfigured,
      signInWithPassword,
      signUpWithPassword,
      signInWithGoogle,
      resetPasswordForEmail,
      updatePassword,
      updateProfile,
      signOut,
    }),
    [
      user,
      session,
      profile,
      loading,
      passwordRecovery,
      signInWithPassword,
      signUpWithPassword,
      signInWithGoogle,
      resetPasswordForEmail,
      updatePassword,
      updateProfile,
      signOut,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return ctx
}
