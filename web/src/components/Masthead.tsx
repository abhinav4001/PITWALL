import React, { useEffect, useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import { BrandLogo } from './BrandLogo'
import { ChamferButton } from './ui/ChamferButton'
import { IconMenu, IconX } from './ui/Icons'

export type AppView =
  | 'home'
  | 'championship'
  | 'telemetry'
  | 'comms'
  | 'pitwall'
  | 'login'
  | 'signup'
  | 'profile'

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'home', label: 'HOME' },
  { id: 'championship', label: 'CHAMPIONSHIP' },
  { id: 'telemetry', label: 'TELEMETRY' },
  { id: 'comms', label: 'RADIO & FLAGS' },
]

export function Masthead({
  view,
  onNavigate,
  tone = 'light',
}: {
  view: AppView
  onNavigate: (next: AppView) => void
  tone?: 'light' | 'dark'
}) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const { user, profile, loading: authLoading, signOut } = useAuth()

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  const displayName =
    profile?.display_name ??
    (user?.user_metadata?.full_name as string | undefined) ??
    user?.email?.split('@')[0] ??
    'PADDOCK'
  const avatarUrl =
    profile?.avatar_url ?? (user?.user_metadata?.avatar_url as string | undefined) ?? null
  const [avatarFailed, setAvatarFailed] = useState(false)

  useEffect(() => {
    setAvatarFailed(false)
  }, [avatarUrl])
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'PW'

  useEffect(() => {
    if (!mobileOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [mobileOpen])

  const handleSelect = (id: AppView) => {
    onNavigate(id)
    setMobileOpen(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const isLight = tone === 'light'
  const barBg = isLight
    ? 'bg-[#f7fafb]/90 border-[#dfe5e9] text-[#090a0b]'
    : 'bg-[#090a0b]/90 border-[#2a2d36] text-white'

  return (
    <>
      <header
        className={`sticky top-0 z-40 border-b backdrop-blur-md transition-colors duration-200 ${barBg}`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Left: Custom SVG Logo */}
          <button
            type="button"
            onClick={() => handleSelect('home')}
            aria-label="PitWall Home"
            className="flex items-center cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#02d2e3] rounded-sm py-1"
          >
            <BrandLogo tone={tone} className="h-6 sm:h-7 w-auto" />
          </button>

          {/* Center: Uppercase Navigation Links */}
          <nav aria-label="Primary" className="hidden md:flex items-center gap-7">
            {NAV_ITEMS.map((item) => {
              const active = view === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative py-1 text-xs font-medium uppercase tracking-[0.14em] transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:text-[#02d2e3] ${
                    active
                      ? isLight
                        ? 'text-[#090a0b]'
                        : 'text-white'
                      : isLight
                        ? 'text-[rgb(9_10_11/0.45)] hover:text-[#090a0b]'
                        : 'text-[#b6c1c8] hover:text-white'
                  }`}
                >
                  <span>{item.label}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 right-0 -bottom-1 h-[2px] bg-[#02d2e3]"
                    />
                  )}
                </button>
              )
            })}
          </nav>

          {/* Right: Auth Control + Chamfered Pitwall Action + Mobile Menu Trigger */}
          <div className="flex items-center gap-3">
            {!authLoading &&
              (user ? (
                <div ref={menuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setMenuOpen((prev) => !prev)}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    aria-label="Account menu"
                    className={`h-8 px-2.5 flex items-center gap-2 border text-[11px] font-medium uppercase tracking-[0.12em] cursor-pointer transition-colors ${
                      isLight
                        ? 'border-[#dfe5e9] bg-white text-[#090a0b] hover:border-[#090a0b]'
                        : 'border-[#2a2d36] bg-[#0e0f14] text-white hover:border-[#02d2e3]'
                    }`}
                  >
                    <span className="w-5 h-5 rounded-full overflow-hidden shrink-0 bg-[#0d1117] flex items-center justify-center">
                      {avatarUrl && !avatarFailed ? (
                        <img
                          src={avatarUrl}
                          alt=""
                          referrerPolicy="no-referrer"
                          onError={() => setAvatarFailed(true)}
                          className="h-full w-full object-cover rounded-full"
                        />
                      ) : (
                        <span className="h-full w-full rounded-full bg-[#0d1117] text-[#02d2e3] font-bold text-[10px] flex items-center justify-center leading-none">
                          {initials}
                        </span>
                      )}
                    </span>
                    <span className="hidden sm:inline max-w-[110px] truncate">{displayName}</span>
                  </button>

                  {menuOpen && (
                    <div
                      role="menu"
                      className="absolute right-0 mt-2 w-52 bg-[#090a0b] border border-[#2a2d36] text-white shadow-lg py-1 z-50"
                    >
                      <div className="px-3.5 py-2 border-b border-[#2a2d36]">
                        <div className="text-[10px] uppercase tracking-[0.14em] text-[#02d2e3]">
                          SIGNED IN
                        </div>
                        <div className="text-xs text-[#b6c1c8] truncate">{user.email}</div>
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false)
                          handleSelect('profile')
                        }}
                        className="w-full text-left px-3.5 py-2.5 text-xs uppercase tracking-[0.12em] hover:bg-[#141720] hover:text-[#02d2e3] cursor-pointer"
                      >
                        PROFILE / FAVORITES
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={async () => {
                          setMenuOpen(false)
                          await signOut()
                          handleSelect('home')
                        }}
                        className="w-full text-left px-3.5 py-2.5 text-xs uppercase tracking-[0.12em] text-[#fca5a5] hover:bg-[#141720] cursor-pointer"
                      >
                        SIGN OUT
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSelect('login')}
                  className={`hidden sm:inline-flex items-center h-8 px-3 border text-[11px] font-medium uppercase tracking-[0.12em] cursor-pointer transition-colors ${
                    isLight
                      ? 'border-[#dfe5e9] bg-white text-[#090a0b] hover:border-[#090a0b]'
                      : 'border-[#2a2d36] bg-[#0e0f14] text-white hover:border-[#02d2e3] hover:text-[#02d2e3]'
                  }`}
                >
                  SIGN IN
                </button>
              ))}

            <div className="hidden sm:block">
              <ChamferButton
                size="sm"
                variant="solid"
                onClick={() => handleSelect('pitwall')}
                className={view === 'pitwall' ? 'ring-2 ring-[#02d2e3] ring-offset-1 ring-offset-[#090a0b]' : ''}
              >
                PITWALL
              </ChamferButton>
            </div>

            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              className={`md:hidden w-9 h-9 flex items-center justify-center border cursor-pointer ${
                isLight
                  ? 'border-[#dfe5e9] bg-[#ebeef1] text-[#090a0b]'
                  : 'border-[#2a2d36] bg-[#0e0f14] text-white'
              }`}
            >
              <IconMenu className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Full-Screen Animated Mobile Menu Sheet */}
      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
          className="fixed inset-0 z-50 bg-[#090a0b] text-white flex flex-col justify-between p-6 animate-fadeIn"
        >
          <div className="flex items-center justify-between border-b border-[#2a2d36] pb-4">
            <BrandLogo tone="dark" className="h-6 w-auto" />
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="w-10 h-10 flex items-center justify-center border border-[#2a2d36] bg-[#0e0f14] text-white hover:border-[#02d2e3] hover:text-[#02d2e3] cursor-pointer"
            >
              <IconX className="w-5 h-5" />
            </button>
          </div>

          <nav className="flex flex-col gap-5 my-auto">
            {NAV_ITEMS.map((item, idx) => {
              const active = view === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  className={`flex items-baseline gap-4 text-left font-display text-4xl font-bold uppercase tracking-tight transition-colors cursor-pointer ${
                    active ? 'text-[#02d2e3]' : 'text-white hover:text-[#02d2e3]'
                  }`}
                >
                  <span className="font-sans text-xs font-medium text-[#b6c1c8] tabular-nums">
                    0{idx + 1}
                  </span>
                  <span>{item.label}</span>
                </button>
              )
            })}
          </nav>

          <div className="border-t border-[#2a2d36] pt-5 flex items-center justify-between gap-3">
            {user ? (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleSelect('profile')}
                  className="text-xs uppercase tracking-[0.14em] text-[#02d2e3] cursor-pointer"
                >
                  PROFILE
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await signOut()
                    handleSelect('home')
                  }}
                  className="text-xs uppercase tracking-[0.14em] text-[#fca5a5] cursor-pointer"
                >
                  SIGN OUT
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handleSelect('login')}
                className="text-xs uppercase tracking-[0.14em] text-[#02d2e3] cursor-pointer"
              >
                SIGN IN →
              </button>
            )}
            <ChamferButton size="sm" onClick={() => handleSelect('pitwall')}>
              PITWALL
            </ChamferButton>
          </div>
        </div>
      )}
    </>
  )
}
