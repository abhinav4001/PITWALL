import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'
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
  supabaseConfigured: boolean
  signInWithPassword: (email: string, password: string) => Promise<AuthResult>
  signUpWithPassword: (
    email: string,
    password: string,
    displayName?: string,
  ) => Promise<AuthResult & { needsEmailConfirmation?: boolean }>
  signInWithGoogle: () => Promise<AuthResult>
  resetPasswordForEmail: (email: string) => Promise<AuthResult>
  updateProfile: (patch: {
    display_name?: string | null
    favorite_driver?: string | null
    favorite_team?: string | null
  }) => Promise<AuthResult>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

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

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }

    let active = true

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!active) return
        const nextSession = data.session ?? null
        setSession(nextSession)
        setUser(nextSession?.user ?? null)
        if (nextSession?.user) {
          const prof = await fetchOrInitProfile(nextSession.user)
          if (active) setProfile(prof)
        } else {
          setProfile(null)
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    const { data: sub } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      if (!active) return
      setSession(nextSession)
      setUser(nextSession?.user ?? null)
      if (nextSession?.user) {
        const prof = await fetchOrInitProfile(nextSession.user)
        if (active) setProfile(prof)
      } else {
        setProfile(null)
      }
      setLoading(false)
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
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return { error: error?.message ?? null }
  }, [])

  const signUpWithPassword = useCallback(
    async (email: string, password: string, displayName?: string) => {
      if (!supabase) {
        return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.' }
      }
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: displayName ? { full_name: displayName } : undefined,
          emailRedirectTo: `${window.location.origin}/login`,
        },
      })
      if (error) return { error: error.message }
      const needsEmailConfirmation = !data.session
      return { error: null, needsEmailConfirmation }
    },
    [],
  )

  const signInWithGoogle = useCallback(async () => {
    if (!supabase) {
      return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.' }
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
      },
    })
    return { error: error?.message ?? null }
  }, [])

  const resetPasswordForEmail = useCallback(async (email: string) => {
    if (!supabase) {
      return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.' }
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/login`,
    })
    return { error: error?.message ?? null }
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
    },
    [user],
  )

  const signOut = useCallback(async () => {
    if (!supabase) return
    await supabase.auth.signOut()
    setSession(null)
    setUser(null)
    setProfile(null)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        loading,
        supabaseConfigured,
        signInWithPassword,
        signUpWithPassword,
        signInWithGoogle,
        resetPasswordForEmail,
        updateProfile,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return ctx
}
