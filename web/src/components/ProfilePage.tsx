import React, { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import type { AppView } from './Masthead'
import { BracketPanel } from './ui/BracketPanel'
import { ChamferButton } from './ui/ChamferButton'

interface ConstructorGroup {
  constructor: string
  drivers: readonly string[]
}

const CONSTRUCTOR_DRIVERS: readonly ConstructorGroup[] = [
  { constructor: 'Mercedes', drivers: ['George Russell', 'Kimi Antonelli'] },
  { constructor: 'Ferrari', drivers: ['Charles Leclerc', 'Lewis Hamilton'] },
  { constructor: 'Red Bull Racing', drivers: ['Max Verstappen', 'Isack Hadjar'] },
  { constructor: 'McLaren', drivers: ['Lando Norris', 'Oscar Piastri'] },
  { constructor: 'Racing Bulls', drivers: ['Liam Lawson', 'Arvid Lindblad', 'Yuki Tsunoda'] },
  { constructor: 'Alpine', drivers: ['Pierre Gasly', 'Franco Colapinto'] },
  { constructor: 'Haas', drivers: ['Oliver Bearman', 'Esteban Ocon', 'Rafael Câmara'] },
  { constructor: 'Audi', drivers: ['Gabriel Bortoleto', 'Nico Hülkenberg'] },
  { constructor: 'Williams', drivers: ['Alexander Albon', 'Carlos Sainz'] },
  { constructor: 'Aston Martin', drivers: ['Fernando Alonso', 'Lance Stroll'] },
  { constructor: 'Cadillac', drivers: ['Sergio Pérez', 'Valtteri Bottas'] },
]

const TEAM_OPTIONS = CONSTRUCTOR_DRIVERS.map((group) => group.constructor)

const KNOWN_DRIVERS = new Set(CONSTRUCTOR_DRIVERS.flatMap((group) => group.drivers))
const KNOWN_TEAMS = new Set(TEAM_OPTIONS)
const DRIVER_TO_CONSTRUCTOR = new Map(
  CONSTRUCTOR_DRIVERS.flatMap((group) =>
    group.drivers.map((driver) => [driver, group.constructor] as const),
  ),
)

export function ProfilePage({ onNavigate }: { onNavigate: (view: AppView) => void }) {
  const { user, profile, loading, updateProfile, signOut } = useAuth()
  const [displayName, setDisplayName] = useState('')
  const [favoriteDriver, setFavoriteDriver] = useState('')
  const [favoriteTeam, setFavoriteTeam] = useState('')
  const [saving, setSaving] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    setDisplayName(
      profile?.display_name ??
        (user?.user_metadata?.full_name as string | undefined) ??
        user?.email?.split('@')[0] ??
        '',
    )
    setFavoriteDriver(profile?.favorite_driver ?? '')
    setFavoriteTeam(profile?.favorite_team ?? '')
  }, [profile, user])

  if (loading && !user) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16">
        <BracketPanel variant="dark" className="border border-[var(--border-on-dark)] p-8 text-center">
          <div className="text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--accent)] mb-2">
            PADDOCK PROFILE // LOADING
          </div>
          <p className="text-sm text-[var(--foreground-on-dark-muted)]">Loading your profile preferences...</p>
        </BracketPanel>
      </div>
    )
  }

  if (!loading && !user) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16">
        <BracketPanel variant="dark" className="border border-[var(--border-on-dark)] p-8 text-center">
          <h1 className="font-display text-3xl font-bold uppercase tracking-tight mb-3">
            SIGN IN TO MANAGE YOUR PROFILE
          </h1>
          <p className="text-sm text-[var(--foreground-on-dark-muted)] mb-6">
            Save your favorite driver and constructor across sessions.
          </p>
          <ChamferButton tone="cta" onClick={() => onNavigate('login')}>SIGN IN</ChamferButton>
        </BracketPanel>
      </div>
    )
  }

  const handleDriverChange = (nextDriver: string) => {
    setFavoriteDriver(nextDriver)
    if (!favoriteTeam.trim() && nextDriver) {
      const constructor = DRIVER_TO_CONSTRUCTOR.get(nextDriver)
      if (constructor) setFavoriteTeam(constructor)
    }
  }

  const hasCustomSavedDriver = Boolean(favoriteDriver && !KNOWN_DRIVERS.has(favoriteDriver))
  const hasCustomSavedTeam = Boolean(favoriteTeam && !KNOWN_TEAMS.has(favoriteTeam))

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setStatusMsg(null)
    setErrorMsg(null)
    try {
      const res = await updateProfile({
        display_name: displayName.trim() || null,
        favorite_driver: favoriteDriver.trim() || null,
        favorite_team: favoriteTeam.trim() || null,
      })
      if (res.error) setErrorMsg(res.error)
      else setStatusMsg('Profile & favorites saved.')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save profile.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--accent)] mb-2">
            PADDOCK PROFILE // PREFERENCES
          </div>
          <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-[var(--foreground-on-dark)]">
            DRIVER &amp; TEAM FAVORITES
          </h1>
        </div>
        <button
          type="button"
          onClick={async () => {
            await signOut()
            onNavigate('home')
          }}
          className="px-3.5 py-2 border border-[var(--border-on-dark)] text-xs uppercase tracking-[0.12em] text-[var(--foreground-on-dark-muted)] hover:border-[var(--accent)] hover:text-[var(--foreground-on-dark)] cursor-pointer"
        >
          SIGN OUT
        </button>
      </div>

      <BracketPanel variant="dark" className="border border-[var(--border-on-dark)] p-6 sm:p-8">
        <form onSubmit={handleSave} className="space-y-5">
          <div>
            <div className="text-[11px] uppercase tracking-[0.14em] text-[var(--foreground-on-dark-muted)] mb-1">
              ACCOUNT EMAIL
            </div>
            <div className="text-sm font-medium text-[var(--foreground-on-dark)]">{user?.email ?? '—'}</div>
          </div>

          <div>
            <label
              htmlFor="profile-display-name"
              className="block text-[11px] uppercase tracking-[0.14em] text-[var(--foreground-on-dark-muted)] mb-1.5"
            >
              DISPLAY NAME
            </label>
            <input
              id="profile-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full h-11 px-3.5 bg-[var(--surface-black)] border border-[var(--border-on-dark)] text-sm text-[var(--foreground-on-dark)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="profile-fav-driver"
                className="block text-[11px] uppercase tracking-[0.14em] text-[var(--foreground-on-dark-muted)] mb-1.5"
              >
                FAVORITE DRIVER
              </label>
              <select
                id="profile-fav-driver"
                value={favoriteDriver}
                onChange={(e) => handleDriverChange(e.target.value)}
                className="w-full h-11 px-3.5 bg-[var(--surface-black)] border border-[var(--border-on-dark)] text-sm text-[var(--foreground-on-dark)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="">Select driver...</option>
                {hasCustomSavedDriver && (
                  <optgroup label="Saved">
                    <option value={favoriteDriver}>{favoriteDriver} (Saved)</option>
                  </optgroup>
                )}
                {CONSTRUCTOR_DRIVERS.map((group) => (
                  <optgroup key={group.constructor} label={group.constructor}>
                    {group.drivers.map((driver) => (
                      <option key={driver} value={driver}>
                        {driver}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="profile-fav-team"
                className="block text-[11px] uppercase tracking-[0.14em] text-[var(--foreground-on-dark-muted)] mb-1.5"
              >
                FAVORITE TEAM
              </label>
              <select
                id="profile-fav-team"
                value={favoriteTeam}
                onChange={(e) => setFavoriteTeam(e.target.value)}
                className="w-full h-11 px-3.5 bg-[var(--surface-black)] border border-[var(--border-on-dark)] text-sm text-[var(--foreground-on-dark)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="">Select constructor...</option>
                {hasCustomSavedTeam && (
                  <option value={favoriteTeam}>{favoriteTeam} (Saved)</option>
                )}
                {TEAM_OPTIONS.map((team) => (
                  <option key={team} value={team}>
                    {team}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {errorMsg && (
            <div className="border-l-2 border-[#e10600] bg-[#1a0e10] px-3 py-2 text-xs text-[#fca5a5]">
              {errorMsg}
            </div>
          )}

          {statusMsg && (
            <div className="border-l-2 border-[var(--accent)] bg-[var(--surface-dark-raised)] px-3 py-2 text-xs text-[var(--accent)]">
              {statusMsg}
            </div>
          )}

          <div className="pt-2">
            <ChamferButton type="submit" tone="cta" disabled={saving}>
              {saving ? 'SAVING...' : 'SAVE PREFERENCES'}
            </ChamferButton>
          </div>
        </form>
      </BracketPanel>
    </div>
  )
}
