import { useEffect, useMemo, useState } from 'react'
import { Calendar, Download, Search, Sparkles } from 'lucide-react'
import { api } from '../lib/api'
import { getEraColor, type AppTheme } from '../lib/themes'
import type { MethodListItem, MethodsAnalyticsResponse, SelectedEntity } from '../types/api'

interface MethodsViewProps {
  theme: AppTheme
  onSelect: (entity: SelectedEntity) => void
}

export function MethodsView({ theme, onSelect }: MethodsViewProps) {
  const [methods, setMethods] = useState<MethodListItem[]>([])
  const [analytics, setAnalytics] = useState<MethodsAnalyticsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [commonOnly, setCommonOnly] = useState(false)
  const [selectedYear, setSelectedYear] = useState<number | null>(null)
  const [sortBy, setSortBy] = useState<'paper_count' | 'tasks_count' | 'year_desc' | 'name'>(
    'paper_count',
  )

  useEffect(() => {
    api.getMethodsAnalytics().then(setAnalytics).catch(() => setAnalytics(null))
  }, [])

  useEffect(() => {
    setLoading(true)
    api
      .getMethods({
        q: query.trim() || undefined,
        common_only: commonOnly,
        year_min: selectedYear,
        year_max: selectedYear,
        sort_by: sortBy,
      })
      .then(setMethods)
      .catch(() => setMethods([]))
      .finally(() => setLoading(false))
  }, [query, commonOnly, selectedYear, sortBy])

  const maxBucketCount = useMemo(
    () => Math.max(1, ...(analytics?.timeline.map((b) => b.count) ?? [1])),
    [analytics],
  )

  return (
    <div className="flex-1 overflow-y-auto p-5">
      <div className="mx-auto max-w-7xl space-y-5">
        {/* Timeline & Top Hubs */}
        {analytics && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Era-Colored Innovation Timeline Histogram */}
            <section className="lg:col-span-2 rounded-2xl border app-surface-panel p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <Calendar
                    className="h-4 w-4"
                    style={{ color: theme.cssVars['--accent-primary'] }}
                  />
                  Method Innovation Timeline (1952–2026)
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[10px] text-[var(--text-muted)]">
                  <EraDot color={theme.eraColors.classic} label="Classical <2012" />
                  <EraDot color={theme.eraColors.deep} label="Deep 2012–16" />
                  <EraDot color={theme.eraColors.transformer} label="Transformers 17–21" />
                  <EraDot color={theme.eraColors.genai} label="GenAI 2022–26" />
                  {selectedYear !== null && (
                    <button
                      type="button"
                      onClick={() => setSelectedYear(null)}
                      style={{
                        backgroundColor: `${theme.cssVars['--accent-warm']}25`,
                        color: theme.cssVars['--accent-warm'],
                      }}
                      className="rounded-md px-2 py-0.5 text-[11px] font-semibold cursor-pointer"
                    >
                      Year: {selectedYear} ×
                    </button>
                  )}
                </div>
              </div>

              <div className="flex h-36 items-end gap-1 overflow-x-auto pb-1">
                {analytics.timeline.map((bucket) => {
                  const pct = Math.max(8, Math.round((bucket.count / maxBucketCount) * 100))
                  const active = selectedYear === bucket.year
                  const barColor = active
                    ? theme.cssVars['--accent-warm']
                    : getEraColor(bucket.year, theme)
                  return (
                    <button
                      key={bucket.year}
                      type="button"
                      onClick={() => setSelectedYear(active ? null : bucket.year)}
                      title={`${bucket.year}: ${bucket.count} methods (${bucket.top_methods.join(', ')})`}
                      className="group flex flex-1 min-w-[14px] flex-col items-center justify-end h-full cursor-pointer"
                    >
                      <div
                        className="w-full rounded-t transition-all group-hover:brightness-125"
                        style={{
                          height: `${pct}%`,
                          backgroundColor: barColor,
                          opacity: active ? 1 : 0.85,
                          boxShadow: active ? `0 0 10px ${barColor}` : undefined,
                        }}
                      />
                      <span className="mt-1 font-mono text-[9px] text-[var(--text-muted)] group-hover:text-[var(--text-primary)]">
                        {String(bucket.year).slice(2)}
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>

            {/* Cross-Task Hubs Leaderboard */}
            <section className="rounded-2xl border app-surface-panel p-4">
              <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                <Sparkles
                  className="h-4 w-4"
                  style={{ color: theme.cssVars['--accent-rose'] }}
                />
                Top Cross-Task Building Blocks
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {analytics.top_hubs.slice(0, 10).map((hub) => (
                  <button
                    key={hub.slug}
                    type="button"
                    onClick={() => onSelect({ kind: 'method', id: hub.slug })}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-transparent app-surface-card px-2.5 py-1.5 text-xs transition hover:border-[var(--border-strong)] cursor-pointer"
                  >
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {hub.name}
                    </span>
                    <span
                      style={{
                        backgroundColor: `${theme.cssVars['--accent-rose']}20`,
                        color: theme.cssVars['--accent-rose'],
                      }}
                      className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium"
                    >
                      {hub.tasks_count} tasks
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border app-surface-panel p-3.5">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search 676+ AI/ML methods (e.g. LoRA, FlashAttention, PPO)..."
                className="w-full rounded-xl border app-surface-input py-1.5 pl-9 pr-3 text-xs placeholder-[var(--text-muted)] focus:outline-none"
              />
            </div>

            <label className="inline-flex items-center gap-2 rounded-xl border app-surface-input px-3 py-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={commonOnly}
                onChange={(e) => setCommonOnly(e.target.checked)}
                style={{ accentColor: theme.cssVars['--accent-rose'] }}
              />
              Cross-Task Hubs Only (2+ tasks)
            </label>

            <select
              value={sortBy}
              onChange={(e) =>
                setSortBy(
                  e.target.value as 'paper_count' | 'tasks_count' | 'year_desc' | 'name',
                )
              }
              className="rounded-xl border app-surface-input px-3 py-1.5 text-xs focus:outline-none"
            >
              <option value="paper_count">Sort: Paper Count</option>
              <option value="tasks_count">Sort: Cross-Task Reach</option>
              <option value="year_desc">Sort: Newest First</option>
              <option value="name">Sort: Name (A–Z)</option>
            </select>
          </div>

          <div className="flex items-center gap-3">
            <span className="font-mono text-xs text-[var(--text-muted)]">
              {methods.length} methods
            </span>
            <a
              href={api.buildExportMethodsUrl(null, query.trim(), commonOnly)}
              className="inline-flex items-center gap-1.5 rounded-xl border app-surface-card px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </a>
          </div>
        </div>

        {/* Methods Cards Grid */}
        {loading ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            Loading methods catalog...
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {methods.slice(0, 120).map((m) => {
              const eraColor = m.introduced_year
                ? getEraColor(m.introduced_year, theme)
                : theme.cssVars['--accent-secondary']
              return (
                <button
                  key={m.slug}
                  type="button"
                  onClick={() => onSelect({ kind: 'method', id: m.slug })}
                  style={{ borderTopColor: `${eraColor}55` }}
                  className="flex flex-col justify-between rounded-2xl border border-t-2 app-surface-card p-4 text-left transition hover:border-[var(--border-strong)] cursor-pointer"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{m.name}</h3>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {m.introduced_year && (
                          <span
                            style={{ backgroundColor: `${eraColor}22`, color: eraColor }}
                            className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                          >
                            {m.introduced_year}
                          </span>
                        )}
                        {m.is_common && (
                          <span
                            style={{
                              backgroundColor: `${theme.cssVars['--accent-rose']}20`,
                              color: theme.cssVars['--accent-rose'],
                            }}
                            className="rounded px-1.5 py-0.5 font-mono text-[10px] font-medium"
                          >
                            {m.tasks_count} tasks
                          </span>
                        )}
                      </div>
                    </div>
                    {m.full_name !== m.name && (
                      <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                        {m.full_name}
                      </div>
                    )}
                    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {m.description || m.source_paper_title || 'No summary recorded.'}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5 text-[11px] font-mono text-[var(--text-muted)]">
                    <span>{m.area_name}</span>
                    <span style={{ color: theme.cssVars['--accent-primary'] }}>
                      {m.paper_count.toLocaleString()} papers
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function EraDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
      <span>{label}</span>
    </span>
  )
}
