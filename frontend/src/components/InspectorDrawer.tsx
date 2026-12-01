import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRightLeft,
  BookOpen,
  ChevronRight,
  Compass,
  Database,
  ExternalLink,
  FileText,
  Focus,
  GitFork,
  Layers,
  Lightbulb,
  Loader2,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { getAreaColor } from '../lib/graphStyles'
import { toSimpleWords } from '../lib/safeMarkdown'
import type { AppTheme } from '../lib/themes'
import type {
  AreaSummary,
  MethodDetail,
  PaperSummary,
  SelectedEntity,
  TaskDetail,
  TaskListItem,
} from '../types/api'
import { SafeRichText } from './SafeRichText'

interface InspectorDrawerProps {
  selected: SelectedEntity | null
  areas: AreaSummary[]
  theme: AppTheme
  onClose: () => void
  onSelect: (entity: SelectedEntity) => void
  onDrillInGraph: (nodeId: string, entity?: SelectedEntity) => void
  onFilterGraphArea: (areaName: string) => void
  onAssignPathEndpoint: (role: 'source' | 'target', nodeId: string, label: string) => void
}

export function InspectorDrawer({
  selected,
  areas,
  theme,
  onClose,
  onSelect,
  onDrillInGraph,
  onFilterGraphArea,
  onAssignPathEndpoint,
}: InspectorDrawerProps) {
  const [taskDetail, setTaskDetail] = useState<TaskDetail | null>(null)
  const [methodDetail, setMethodDetail] = useState<MethodDetail | null>(null)
  const [areaTasks, setAreaTasks] = useState<TaskListItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [papers, setPapers] = useState<PaperSummary[]>([])
  const [papersLoading, setPapersLoading] = useState(false)
  const [papersError, setPapersError] = useState<string | null>(null)
  const [papersLoadedFor, setPapersLoadedFor] = useState<string | null>(null)

  useEffect(() => {
    if (!selected) {
      setTaskDetail(null)
      setMethodDetail(null)
      return
    }
    setError(null)
    setPapers([])
    setPapersError(null)
    setPapersLoadedFor(null)

    if (selected.kind === 'area') {
      setTaskDetail(null)
      setMethodDetail(null)
      setLoading(true)
      api
        .getTasks({ area: selected.id, level: 1, sort_by: 'paper_count' })
        .then((rows) => setAreaTasks(rows))
        .catch(() => setAreaTasks([]))
        .finally(() => setLoading(false))
      return
    }
    setAreaTasks([])

    const controller = new AbortController()
    setLoading(true)
    if (selected.kind === 'task') {
      setMethodDetail(null)
      api
        .getTaskDetail(selected.id, controller.signal)
        .then(setTaskDetail)
        .catch((err) => {
          if (!(err instanceof DOMException && err.name === 'AbortError')) {
            setError(err instanceof Error ? err.message : 'Failed to load task details')
          }
        })
        .finally(() => setLoading(false))
    } else {
      setTaskDetail(null)
      api
        .getMethodDetail(selected.id, controller.signal)
        .then(setMethodDetail)
        .catch((err) => {
          if (!(err instanceof DOMException && err.name === 'AbortError')) {
            setError(err instanceof Error ? err.message : 'Failed to load method details')
          }
        })
        .finally(() => setLoading(false))
    }
    return () => controller.abort()
  }, [selected])

  if (!selected) return null

  const areaSummary =
    selected.kind === 'area' ? areas.find((a) => a.name === selected.id) ?? null : null

  const accent = theme.cssVars['--accent-primary']
  const secondary = theme.cssVars['--accent-secondary']
  const warm = theme.cssVars['--accent-warm']
  const rose = theme.cssVars['--accent-rose']

  const handleLoadPapers = async () => {
    if (!taskDetail) return
    setPapersLoading(true)
    setPapersError(null)
    try {
      const res = await api.getTaskPapers(taskDetail.id, 10)
      setPapers(res.papers)
      setPapersLoadedFor(taskDetail.id)
    } catch (err) {
      setPapersError(err instanceof Error ? err.message : 'Unable to fetch live papers')
    } finally {
      setPapersLoading(false)
    }
  }

  return (
    <aside
      aria-label="Entity Details Inspector"
      className="flex h-full w-full sm:w-[410px] shrink-0 flex-col border-l app-surface-panel shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
            {selected.kind === 'task' && taskDetail && (
              <>
                <span
                  className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide border"
                  style={{
                    color: getAreaColor(taskDetail.area_name, theme),
                    borderColor: `${getAreaColor(taskDetail.area_name, theme)}55`,
                    backgroundColor: `${getAreaColor(taskDetail.area_name, theme)}1a`,
                  }}
                >
                  {taskDetail.area_name}
                </span>
                <span className="rounded-full app-surface-card px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                  Level {taskDetail.level}
                </span>
              </>
            )}
            {selected.kind === 'method' && methodDetail && (
              <>
                <span
                  style={{
                    backgroundColor: `${rose}1f`,
                    color: rose,
                    borderColor: `${rose}45`,
                  }}
                  className="rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                >
                  {methodDetail.is_common ? 'Common Cross-Task Method' : 'AI/ML Method'}
                </span>
                {methodDetail.introduced_year && (
                  <span
                    style={{ color: warm }}
                    className="rounded-full app-surface-card px-2 py-0.5 font-mono text-[10px]"
                  >
                    {methodDetail.introduced_year}
                  </span>
                )}
              </>
            )}
            {selected.kind === 'area' && areaSummary && (
              <span
                style={{
                  backgroundColor: `${accent}1f`,
                  color: accent,
                  borderColor: `${accent}45`,
                }}
                className="rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
              >
                Research Domain
              </span>
            )}
          </div>
          <h2 className="mt-1.5 truncate text-base font-semibold text-[var(--text-primary)]">
            {selected.kind === 'task'
              ? taskDetail?.name ?? 'Loading task...'
              : selected.kind === 'method'
                ? methodDetail?.name ?? 'Loading method...'
                : areaSummary?.name ?? selected.id}
          </h2>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="rounded-lg p-1.5 text-[var(--text-muted)] transition hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" style={{ color: accent }} />
            Loading research profile...
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* AREA INSPECTOR */}
        {!loading && selected.kind === 'area' && areaSummary && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              <StatTile label="Tasks" value={areaSummary.task_count.toLocaleString()} />
              <StatTile label="Subtasks" value={areaSummary.subtask_count.toLocaleString()} />
              <StatTile label="Papers" value={areaSummary.total_papers.toLocaleString()} />
            </div>

            <div className="rounded-xl border app-surface-card p-3.5 text-xs">
              <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <Layers className="h-3.5 w-3.5" style={{ color: accent }} />
                Domain Overview
              </div>
              <p className="leading-relaxed text-[var(--text-secondary)]">
                {areaSummary.description || 'Core research domain in Papers With Code.'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onFilterGraphArea(areaSummary.name)}
              style={{
                backgroundColor: `${accent}22`,
                color: accent,
                borderColor: `${accent}55`,
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium hover:opacity-90 cursor-pointer"
            >
              <Compass className="h-3.5 w-3.5" />
              Explore {areaSummary.name} in Knowledge Map
            </button>

            {areaTasks.length > 0 && (
              <div>
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Top Level-1 Tasks ({areaTasks.length})
                </div>
                <div className="space-y-1.5">
                  {areaTasks.slice(0, 20).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelect({ kind: 'task', id: t.id })}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border app-surface-card px-2.5 py-2 text-left text-xs transition hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--text-primary)]">
                          {t.name}
                        </div>
                        {t.subdivisions_count > 0 && (
                          <div style={{ color: warm }} className="font-mono text-[10px]">
                            ↓ {t.subdivisions_count} sub-tasks
                          </div>
                        )}
                      </div>
                      <span style={{ color: accent }} className="shrink-0 font-mono text-[11px]">
                        {t.paper_count.toLocaleString()}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TASK INSPECTOR */}
        {!loading && selected.kind === 'task' && taskDetail && (
          <>
            <div className="space-y-2.5">
              {/* Clickable Hierarchy Breadcrumb */}
              <div className="flex flex-wrap items-center gap-1 rounded-lg app-surface-input border px-2.5 py-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => onSelect({ kind: 'area', id: taskDetail.area_name })}
                  style={{ color: getAreaColor(taskDetail.area_name, theme) }}
                  className="font-medium hover:underline cursor-pointer"
                >
                  {taskDetail.area_name}
                </button>
                {taskDetail.parent_id && (
                  <>
                    <ChevronRight className="h-3 w-3 text-[var(--text-muted)]" />
                    <button
                      type="button"
                      onClick={() => onSelect({ kind: 'task', id: taskDetail.parent_id! })}
                      className="text-[var(--text-secondary)] hover:underline cursor-pointer"
                    >
                      {taskDetail.parent_name}
                    </button>
                  </>
                )}
                <ChevronRight className="h-3 w-3 text-[var(--text-muted)]" />
                <span className="font-semibold text-[var(--text-primary)]">{taskDetail.name}</span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onSelect(
                      taskDetail.parent_id
                        ? { kind: 'task', id: taskDetail.parent_id }
                        : { kind: 'area', id: taskDetail.area_name },
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border app-surface-card px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  <ArrowLeft className="h-3 w-3" />
                  Step Up
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onDrillInGraph(`TASK::${taskDetail.id}`, { kind: 'task', id: taskDetail.id })
                  }
                  style={{
                    backgroundColor: `${accent}1f`,
                    color: accent,
                    borderColor: `${accent}4d`,
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:opacity-85 cursor-pointer"
                >
                  <Focus className="h-3.5 w-3.5" />
                  {taskDetail.children.length > 0 ? 'Drill into Graph' : 'Focus in Graph'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAssignPathEndpoint('source', `TASK::${taskDetail.id}`, taskDetail.name)
                  }
                  className="inline-flex items-center gap-1 rounded-lg border app-surface-card px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  <ArrowRightLeft className="h-3 w-3" style={{ color: warm }} />
                  Path Start
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAssignPathEndpoint('target', `TASK::${taskDetail.id}`, taskDetail.name)
                  }
                  className="inline-flex items-center gap-1 rounded-lg border app-surface-card px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  Path End
                </button>
                {taskDetail.pwc_url && (
                  <a
                    href={taskDetail.pwc_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border app-surface-card px-2.5 py-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    PWC
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <StatTile label="Papers" value={taskDetail.paper_count.toLocaleString()} />
              <StatTile label="Benchmarks" value={taskDetail.benchmark_count.toLocaleString()} />
              <StatTile label="Evals" value={taskDetail.evaluation_count.toLocaleString()} />
              <StatTile label="Subtasks" value={taskDetail.subdivisions_count.toLocaleString()} />
            </div>

            {toSimpleWords(taskDetail.description) && (
              <div
                style={{
                  borderColor: `${warm}40`,
                  backgroundColor: `${warm}12`,
                }}
                className="rounded-xl border p-3 text-xs"
              >
                <div
                  style={{ color: warm }}
                  className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  In Simple Words
                </div>
                <p className="leading-relaxed text-[var(--text-primary)]">
                  {toSimpleWords(taskDetail.description)}
                </p>
              </div>
            )}

            <div className="rounded-xl border app-surface-card p-3.5 text-xs">
              <div className="mb-1.5 font-semibold text-[var(--text-primary)]">Research Scope</div>
              <SafeRichText text={taskDetail.description} onNavigate={onSelect} />
            </div>

            {taskDetail.keywords.length > 0 && (
              <div>
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Keywords
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {taskDetail.keywords.map((kw) => (
                    <span
                      key={kw}
                      className="rounded-md border app-surface-card px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                    >
                      {kw}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Top Methods */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Sparkles className="h-3.5 w-3.5" style={{ color: rose }} />
                  Top Methods Used ({taskDetail.top_methods.length})
                </span>
              </div>
              {taskDetail.top_methods.length === 0 ? (
                <div className="rounded-lg border app-surface-card p-3 text-xs text-[var(--text-muted)]">
                  No indexed methods for this task in the current snapshot.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {taskDetail.top_methods.map((m) => {
                    const maxMentions = taskDetail.top_methods[0]?.paper_mentions || 1
                    const pct = Math.max(8, Math.round((m.paper_mentions / maxMentions) * 100))
                    return (
                      <button
                        key={m.method_slug}
                        type="button"
                        onClick={() => onSelect({ kind: 'method', id: m.method_slug })}
                        className="group block w-full rounded-lg border app-surface-card p-2 text-left transition hover:border-[var(--border-strong)] cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-medium text-[var(--text-primary)]">
                            {m.method_name}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                            {m.is_common && (
                              <span
                                style={{ backgroundColor: `${rose}20`, color: rose }}
                                className="rounded px-1.5 py-0.5 text-[10px]"
                              >
                                {m.shared_tasks_count} tasks
                              </span>
                            )}
                            <span>{m.paper_mentions}</span>
                          </div>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/25">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: m.is_common ? rose : warm,
                            }}
                          />
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {taskDetail.children.length > 0 && (
              <TaskChipGroup
                title={`Sub-Tasks (${taskDetail.children.length})`}
                icon={<GitFork className="h-3.5 w-3.5" style={{ color: warm }} />}
                items={taskDetail.children}
                onSelect={(id) => onSelect({ kind: 'task', id })}
              />
            )}

            {taskDetail.related_tasks.length > 0 && (
              <TaskChipGroup
                title={`Cross-Linked Tasks (${taskDetail.related_tasks.length})`}
                icon={<Compass className="h-3.5 w-3.5" style={{ color: accent }} />}
                items={taskDetail.related_tasks}
                onSelect={(id) => onSelect({ kind: 'task', id })}
              />
            )}

            {taskDetail.sisters.length > 0 && (
              <TaskChipGroup
                title={`Sister Tasks (${taskDetail.sisters.length})`}
                icon={<Layers className="h-3.5 w-3.5" style={{ color: secondary }} />}
                items={taskDetail.sisters}
                onSelect={(id) => onSelect({ kind: 'task', id })}
              />
            )}

            {taskDetail.co_tasks.length > 0 && (
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Compass className="h-3.5 w-3.5" style={{ color: accent }} />
                  Co-Occurring Tasks in Papers ({taskDetail.co_tasks.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {taskDetail.co_tasks.map((ct) => (
                    <button
                      key={ct.id}
                      type="button"
                      onClick={() => onSelect({ kind: 'task', id: ct.id })}
                      style={{
                        borderColor: `${accent}40`,
                        backgroundColor: `${accent}14`,
                        color: 'var(--text-primary)',
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition hover:opacity-85 cursor-pointer"
                    >
                      <span>{ct.name}</span>
                      <span style={{ color: accent }} className="font-mono text-[10px]">
                        {ct.cooccur_count}×
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {taskDetail.datasets.length > 0 && (
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Database className="h-3.5 w-3.5" style={{ color: accent }} />
                  Benchmarks & SOTA Leaders ({taskDetail.datasets.length})
                </div>
                <div className="space-y-1.5">
                  {taskDetail.datasets.map((ds) => (
                    <div
                      key={ds.slug}
                      className="rounded-xl border app-surface-card p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--text-primary)]">{ds.name}</span>
                        <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                          {ds.paper_count.toLocaleString()} papers
                        </span>
                      </div>
                      {ds.best_model && (
                        <div
                          style={{ color: warm }}
                          className="flex items-center gap-1.5 text-[11px]"
                        >
                          <Trophy className="h-3 w-3 shrink-0" />
                          <span className="truncate font-medium">{ds.best_model}</span>
                        </div>
                      )}
                      {ds.best_paper && (
                        <div className="truncate text-[10px] text-[var(--text-muted)]">
                          {ds.best_paper}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {taskDetail.landmark_papers.length > 0 && (
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <FileText className="h-3.5 w-3.5" style={{ color: secondary }} />
                  Indexed Landmark Papers ({taskDetail.landmark_papers.length})
                </div>
                <div className="space-y-1.5">
                  {taskDetail.landmark_papers.map((lp, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border app-surface-card p-2.5 text-xs space-y-1"
                    >
                      <div className="font-medium text-[var(--text-primary)] leading-snug">
                        {lp.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-[var(--text-muted)]">
                        {lp.published && <span>{lp.published}</span>}
                        <span>{lp.citations.toLocaleString()} cites</span>
                        {lp.url && (
                          <a
                            href={lp.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: accent }}
                            className="inline-flex items-center gap-1 hover:underline"
                          >
                            Link <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                      </div>
                      {lp.methods.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {lp.methods.slice(0, 4).map((m) => (
                            <span
                              key={m}
                              style={{ backgroundColor: `${rose}1a`, color: rose }}
                              className="rounded px-1.5 py-0.5 text-[10px]"
                            >
                              {m}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Live Papers Fetch */}
            <div className="border-t border-[var(--border-subtle)] pt-4">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <BookOpen className="h-3.5 w-3.5" style={{ color: accent }} />
                  Top Papers (Live PWC)
                </span>
                <button
                  type="button"
                  onClick={handleLoadPapers}
                  disabled={papersLoading}
                  style={{
                    backgroundColor: `${accent}1f`,
                    color: accent,
                    borderColor: `${accent}4d`,
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-85 disabled:opacity-50 cursor-pointer"
                >
                  {papersLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                  {papersLoadedFor === taskDetail.id ? 'Refresh Papers' : 'Load Top Papers'}
                </button>
              </div>

              {papersError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                  {papersError}
                </div>
              )}

              {papersLoadedFor === taskDetail.id && papers.length === 0 && !papersError && (
                <div className="text-xs text-[var(--text-muted)]">
                  No papers returned for this task.
                </div>
              )}

              <div className="space-y-2.5">
                {papers.map((paper) => (
                  <div
                    key={paper.id}
                    className="rounded-xl border app-surface-card p-3 text-xs space-y-1.5"
                  >
                    <div className="font-medium text-[var(--text-primary)] leading-snug">
                      {paper.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-[var(--text-muted)]">
                      {paper.published && <span>{paper.published.slice(0, 10)}</span>}
                      {paper.conference && (
                        <span
                          style={{ backgroundColor: `${secondary}20`, color: secondary }}
                          className="rounded px-1.5 py-0.5"
                        >
                          {paper.conference}
                        </span>
                      )}
                      <span>{paper.citation_count.toLocaleString()} cites</span>
                      {paper.code_repository_count > 0 && (
                        <span className="text-emerald-400">
                          {paper.code_repository_count} code
                        </span>
                      )}
                    </div>
                    {(paper.tldr || paper.abstract) && (
                      <p className="line-clamp-3 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        {paper.tldr || paper.abstract}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {paper.url_abs && (
                        <a
                          href={paper.url_abs}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: accent }}
                          className="inline-flex items-center gap-1 text-[11px] hover:underline"
                        >
                          Paper <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                      {paper.url_pdf && (
                        <a
                          href={paper.url_pdf}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: warm }}
                          className="inline-flex items-center gap-1 text-[11px] hover:underline"
                        >
                          PDF <FileText className="h-2.5 w-2.5" />
                        </a>
                      )}
                      {paper.repo_url && (
                        <a
                          href={paper.repo_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:underline"
                        >
                          Code <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {/* METHOD INSPECTOR */}
        {!loading && selected.kind === 'method' && methodDetail && (
          <>
            <div className="space-y-2.5">
              {methodDetail.full_name !== methodDetail.name && (
                <div className="text-xs text-[var(--text-muted)]">{methodDetail.full_name}</div>
              )}

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onDrillInGraph(`METHOD::${methodDetail.slug}`, {
                      kind: 'method',
                      id: methodDetail.slug,
                    })
                  }
                  style={{
                    backgroundColor: `${rose}1f`,
                    color: rose,
                    borderColor: `${rose}4d`,
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:opacity-85 cursor-pointer"
                >
                  <Focus className="h-3.5 w-3.5" />
                  Pivot Graph Hub
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAssignPathEndpoint(
                      'source',
                      `METHOD::${methodDetail.slug}`,
                      methodDetail.name,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border app-surface-card px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  <ArrowRightLeft className="h-3 w-3" style={{ color: warm }} />
                  Path Start
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAssignPathEndpoint(
                      'target',
                      `METHOD::${methodDetail.slug}`,
                      methodDetail.name,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border app-surface-card px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  Path End
                </button>
                {methodDetail.pwc_url && (
                  <a
                    href={methodDetail.pwc_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border app-surface-card px-2.5 py-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    PWC <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <StatTile label="Papers" value={methodDetail.paper_count.toLocaleString()} />
              <StatTile label="Tasks Solved" value={methodDetail.tasks_count.toLocaleString()} />
              <StatTile
                label="Introduced"
                value={methodDetail.introduced_year ? String(methodDetail.introduced_year) : '—'}
              />
            </div>

            {methodDetail.source_paper_title && (
              <div className="rounded-xl border app-surface-card p-3 text-xs">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Origin Paper
                </div>
                <div className="mt-1 font-medium text-[var(--text-primary)]">
                  {methodDetail.source_paper_title}
                </div>
                {methodDetail.source_url && (
                  <a
                    href={methodDetail.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: accent }}
                    className="mt-1.5 inline-flex items-center gap-1 text-[11px] hover:underline"
                  >
                    View paper on PWC <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            )}

            {toSimpleWords(methodDetail.description) && (
              <div
                style={{
                  borderColor: `${warm}40`,
                  backgroundColor: `${warm}12`,
                }}
                className="rounded-xl border p-3 text-xs"
              >
                <div
                  style={{ color: warm }}
                  className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  In Simple Words
                </div>
                <p className="leading-relaxed text-[var(--text-primary)]">
                  {toSimpleWords(methodDetail.description)}
                </p>
              </div>
            )}

            <div className="rounded-xl border app-surface-card p-3.5 text-xs">
              <div className="mb-1.5 font-semibold text-[var(--text-primary)]">
                Technical Summary
              </div>
              <SafeRichText text={methodDetail.description} onNavigate={onSelect} />
            </div>

            {methodDetail.tasks.length > 0 && (
              <div>
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Tasks Using {methodDetail.name} ({methodDetail.tasks.length})
                </div>
                <div className="space-y-1.5">
                  {methodDetail.tasks.map((t) => (
                    <button
                      key={t.task_id}
                      type="button"
                      onClick={() => onSelect({ kind: 'task', id: t.task_id })}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border app-surface-card px-2.5 py-2 text-left text-xs transition hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--text-primary)]">
                          {t.task_name}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">{t.area_name}</div>
                      </div>
                      <span style={{ color: accent }} className="shrink-0 font-mono text-[11px]">
                        {t.paper_mentions} mentions
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {methodDetail.referenced_methods.length > 0 && (
              <MethodChipGroup
                title="Builds Upon / References"
                items={methodDetail.referenced_methods}
                rose={rose}
                onSelect={(slug) => onSelect({ kind: 'method', id: slug })}
              />
            )}

            {methodDetail.referenced_by.length > 0 && (
              <MethodChipGroup
                title="Referenced By"
                items={methodDetail.referenced_by}
                rose={rose}
                onSelect={(slug) => onSelect({ kind: 'method', id: slug })}
              />
            )}

            {methodDetail.cooccurring_methods.length > 0 && (
              <MethodChipGroup
                title="Frequently Paired With"
                items={methodDetail.cooccurring_methods}
                rose={rose}
                onSelect={(slug) => onSelect({ kind: 'method', id: slug })}
              />
            )}
          </>
        )}
      </div>
    </aside>
  )
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border app-surface-card px-2.5 py-2">
      <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">{label}</div>
      <div className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)]">
        {value}
      </div>
    </div>
  )
}

function TaskChipGroup({
  title,
  icon,
  items,
  onSelect,
}: {
  title: string
  icon: React.ReactNode
  items: TaskDetail['children']
  onSelect: (id: string) => void
}) {
  return (
    <div>
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        {icon}
        {title}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            className="inline-flex items-center gap-1.5 rounded-lg border app-surface-card px-2.5 py-1 text-xs text-[var(--text-primary)] transition hover:border-[var(--border-strong)] cursor-pointer"
          >
            <span>{item.name}</span>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              {item.paper_count.toLocaleString()}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

function MethodChipGroup({
  title,
  items,
  rose,
  onSelect,
}: {
  title: string
  items: MethodDetail['referenced_methods']
  rose: string
  onSelect: (slug: string) => void
}) {
  return (
    <div>
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        {title}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <button
            key={item.slug}
            type="button"
            onClick={() => onSelect(item.slug)}
            style={{
              borderColor: `${rose}45`,
              backgroundColor: `${rose}18`,
              color: rose,
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition hover:opacity-85 cursor-pointer"
          >
            <span>{item.name}</span>
            {item.introduced_year && (
              <span className="font-mono text-[10px] opacity-75">{item.introduced_year}</span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
