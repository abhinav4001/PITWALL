import React, { useCallback, useEffect, useState } from 'react'
import { AuthPage } from './components/AuthPage'
import { ChampionshipHub } from './components/ChampionshipHub'
import { CommsHub } from './components/CommsHub'
import { Masthead, type AppView } from './components/Masthead'
import { NextRaceHome } from './components/NextRaceHome'
import { PitWallWorkspace } from './components/PitWallWorkspace'
import { ProfilePage } from './components/ProfilePage'
import { TelemetryHub } from './components/TelemetryHub'
import { AuthProvider } from './lib/auth'
import { useLenis } from './lib/useLenis'

const PATH_TO_VIEW: Record<string, AppView> = {
  '/': 'home',
  '/championship': 'championship',
  '/telemetry': 'telemetry',
  '/comms': 'comms',
  '/pitwall': 'pitwall',
  '/login': 'login',
  '/signup': 'signup',
  '/profile': 'profile',
}

const VIEW_TO_PATH: Record<AppView, string> = {
  home: '/',
  championship: '/championship',
  telemetry: '/telemetry',
  comms: '/comms',
  pitwall: '/pitwall',
  login: '/login',
  signup: '/signup',
  profile: '/profile',
}

function viewFromLocation(): AppView {
  if (typeof window === 'undefined') return 'home'
  const clean = window.location.pathname.replace(/\/+$/, '') || '/'
  return PATH_TO_VIEW[clean] ?? 'home'
}

function PitWallShell() {
  const [view, setView] = useState<AppView>(viewFromLocation)
  useLenis()

  useEffect(() => {
    const onPopState = () => setView(viewFromLocation())
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const navigate = useCallback((next: AppView) => {
    setView(next)
    const targetPath = VIEW_TO_PATH[next]
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath)
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  if (view === 'login' || view === 'signup') {
    return (
      <AuthPage
        initialMode={view === 'signup' ? 'signup' : 'signin'}
        onNavigate={navigate}
      />
    )
  }

  const mastheadTone = view === 'home' || view === 'championship' ? 'light' : 'dark'
  const shellSurface =
    view === 'home'
      ? 'bg-[var(--background)] text-[var(--foreground)]'
      : 'bg-[var(--surface-black)] text-[var(--foreground-on-dark)]'

  return (
    <div
      className={`min-h-screen font-sans selection:bg-[var(--accent)] selection:text-[var(--accent-hover-text)] antialiased ${shellSurface}`}
    >
      <Masthead view={view} onNavigate={navigate} tone={mastheadTone} />

      {view === 'home' && <NextRaceHome onNavigate={navigate} />}

      {view === 'championship' && <ChampionshipHub />}

      {view === 'telemetry' && <TelemetryHub />}

      {view === 'comms' && <CommsHub />}

      {view === 'pitwall' && <PitWallWorkspace />}

      {view === 'profile' && <ProfilePage onNavigate={navigate} />}
    </div>
  )
}

export default function PitWallApp() {
  return (
    <AuthProvider>
      <PitWallShell />
    </AuthProvider>
  )
}
