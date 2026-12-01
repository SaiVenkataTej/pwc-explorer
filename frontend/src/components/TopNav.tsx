import { useEffect, useRef, useState } from 'react'
import {
  Check,
  GitBranch,
  Grid3X3,
  Network,
  Palette,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { THEMES, type AppTheme, type ThemeId } from '../lib/themes'
import type { OverviewStats, ViewMode } from '../types/api'

interface TopNavProps {
  activeView: ViewMode
  onSelectView: (view: ViewMode) => void
  overview: OverviewStats | null
  theme: AppTheme
  onChangeTheme: (id: ThemeId) => void
  onOpenSearch: () => void
  onSync: () => void
  syncing: boolean
}

const NAV_ITEMS: Array<{ id: ViewMode; label: string; icon: typeof Network }> = [
  { id: 'graph', label: 'Knowledge Map', icon: Network },
  { id: 'taxonomy', label: 'Taxonomy', icon: GitBranch },
  { id: 'methods', label: 'Methods', icon: Sparkles },
  { id: 'matrix', label: 'Cross-Task Matrix', icon: Grid3X3 },
]

export function TopNav({
  activeView,
  onSelectView,
  overview,
  theme,
  onChangeTheme,
  onOpenSearch,
  onSync,
  syncing,
}: TopNavProps) {
  const isLive = overview?.data_source === 'live_api'
  const [themeMenuOpen, setThemeMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!themeMenuOpen) return
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onDocClick)
    return () => window.removeEventListener('mousedown', onDocClick)
  }, [themeMenuOpen])

  return (
    <header
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
      }}
      className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b px-4 backdrop-blur-xl"
    >
      {/* Brand + Dataset Badge */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2.5">
          <div
            style={{
              background: `linear-gradient(135deg, ${theme.cssVars['--accent-primary']}33, ${theme.cssVars['--accent-secondary']}33)`,
              borderColor: `${theme.cssVars['--accent-primary']}66`,
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg border shadow-sm"
          >
            <Network
              className="h-4 w-4"
              style={{ color: theme.cssVars['--accent-primary'] }}
            />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                PWC Explorer
              </span>
              <span
                title="Security-Hardened Local Observatory (CSP + Parameterized SQLite + SSRF Guard)"
                className="hidden sm:inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400 ring-1 ring-emerald-500/30"
              >
                <ShieldCheck className="h-3 w-3" />
                Hardened
              </span>
            </div>
            {overview && (
              <div className="hidden xl:flex items-center gap-1.5 text-[11px] font-mono text-[var(--text-muted)]">
                <span>{overview.total_tasks.toLocaleString()} tasks</span>
                <span>·</span>
                <span>{overview.total_methods.toLocaleString()} methods</span>
                <span>·</span>
                <span>{overview.total_papers.toLocaleString()} papers</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Primary View Tabs */}
      <nav
        aria-label="Primary Workspace Views"
        style={{
          backgroundColor: 'var(--bg-input)',
          borderColor: 'var(--border-subtle)',
        }}
        className="flex items-center gap-1 rounded-xl border p-1"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const active = activeView === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              style={
                active
                  ? {
                      backgroundColor: `${theme.cssVars['--accent-primary']}22`,
                      color: theme.cssVars['--accent-primary'],
                      borderColor: `${theme.cssVars['--accent-primary']}55`,
                    }
                  : { color: 'var(--text-muted)', borderColor: 'transparent' }
              }
              className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{item.label}</span>
            </button>
          )
        })}
      </nav>

      {/* Theme Switcher, Search & Live Sync */}
      <div className="flex items-center gap-2">
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setThemeMenuOpen((v) => !v)}
            aria-label="Switch color palette"
            title={`Palette: ${theme.name}`}
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--border-strong)] cursor-pointer"
          >
            <Palette className="h-3.5 w-3.5" style={{ color: theme.cssVars['--accent-secondary'] }} />
            <span className="hidden lg:inline">{theme.name}</span>
            <span className="flex items-center -space-x-1">
              {theme.swatch.slice(1).map((c) => (
                <span
                  key={c}
                  className="h-2.5 w-2.5 rounded-full ring-1 ring-black/30"
                  style={{ backgroundColor: c }}
                />
              ))}
            </span>
          </button>

          {themeMenuOpen && (
            <div
              role="menu"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-strong)',
              }}
              className="absolute right-0 mt-2 w-64 rounded-2xl border p-2 shadow-2xl z-50"
            >
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Observatory Palette
              </div>
              <div className="mt-1 space-y-1">
                {Object.values(THEMES).map((t) => {
                  const selected = t.id === theme.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        onChangeTheme(t.id)
                        setThemeMenuOpen(false)
                      }}
                      style={
                        selected
                          ? {
                              backgroundColor: `${t.cssVars['--accent-primary']}1a`,
                              borderColor: `${t.cssVars['--accent-primary']}55`,
                            }
                          : { borderColor: 'transparent' }
                      }
                      className="flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition hover:bg-white/5 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="flex items-center gap-0.5 rounded-md border border-white/10 p-1 bg-black/20">
                          {t.swatch.map((hex) => (
                            <span
                              key={hex}
                              className="h-3 w-3 rounded-sm"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--text-primary)]">
                            {t.name}
                          </div>
                          <div className="truncate text-[10px] text-[var(--text-muted)]">
                            {t.tagline}
                          </div>
                        </div>
                      </div>
                      {selected && (
                        <Check
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: t.cssVars['--accent-primary'] }}
                        />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenSearch}
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
          className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition hover:border-[var(--border-strong)] cursor-pointer"
        >
          <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <span className="hidden sm:inline text-[var(--text-muted)]">
            Jump to task or method...
          </span>
          <kbd
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
            }}
            className="hidden lg:inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]"
          >
            Ctrl+K
          </kbd>
        </button>

        <button
          type="button"
          onClick={onSync}
          disabled={syncing}
          title={
            isLive
              ? 'Refresh full multi-level hierarchy and methods from paperswithcode.co'
              : 'Sync live multi-level hierarchy from paperswithcode.co'
          }
          style={{
            backgroundColor: isLive
              ? 'rgba(16, 185, 129, 0.14)'
              : `${theme.cssVars['--accent-primary']}22`,
            borderColor: isLive
              ? 'rgba(16, 185, 129, 0.4)'
              : `${theme.cssVars['--accent-primary']}66`,
            color: isLive ? '#34d399' : theme.cssVars['--accent-primary'],
          }}
          className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:opacity-90 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">
            {syncing ? 'Syncing...' : isLive ? 'Live Synced' : 'Sync Live PWC'}
          </span>
        </button>
      </div>
    </header>
  )
}
