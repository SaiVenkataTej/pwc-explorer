import { useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Columns3,
  Download,
  GitBranch,
  Layers,
  Network,
  Search,
  Sparkles,
  Table,
} from 'lucide-react'
import { api } from '../lib/api'
import { getAreaColor } from '../lib/graphStyles'
import type { AppTheme } from '../lib/themes'
import type { AreaSummary, SelectedEntity, TaskListItem } from '../types/api'

interface TaxonomyViewProps {
  areas: AreaSummary[]
  theme: AppTheme
  onSelect: (entity: SelectedEntity) => void
  onOpenInGraph: (area: string | null, nodeId?: string) => void
}

interface TreeNode {
  task: TaskListItem
  children: TreeNode[]
}

export function TaxonomyView({ areas, theme, onSelect, onOpenInGraph }: TaxonomyViewProps) {
  const [tasks, setTasks] = useState<TaskListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [area, setArea] = useState<string>('')
  const [level, setLevel] = useState<string>('')
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<'paper_count' | 'benchmark_count' | 'name' | 'level'>(
    'paper_count',
  )
  const [mode, setMode] = useState<'columns' | 'tree' | 'table'>('columns')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  // Level-by-Level Miller Columns state
  const [colArea, setColArea] = useState<string>(areas[0]?.name ?? 'Vision')
  const [colL1Id, setColL1Id] = useState<string | null>(null)
  const [colL2Id, setColL2Id] = useState<string | null>(null)
  const [colL3Id, setColL3Id] = useState<string | null>(null)

  useEffect(() => {
    setLoading(true)
    api
      .getTasks({
        area: mode === 'columns' ? null : area || null,
        level: mode === 'columns' ? null : level ? Number(level) : null,
        q: query.trim() || undefined,
        sort_by: sortBy,
      })
      .then(setTasks)
      .catch(() => setTasks([]))
      .finally(() => setLoading(false))
  }, [area, level, query, sortBy, mode])

  useEffect(() => {
    if (!colArea && areas.length > 0) {
      setColArea(areas[0].name)
    }
  }, [areas, colArea])

  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])

  const colL1Tasks = useMemo(
    () => tasks.filter((t) => t.area_name === colArea && t.level === 1),
    [tasks, colArea],
  )
  const selectedL1 = colL1Id ? taskById.get(colL1Id) ?? null : null

  const colL2Tasks = useMemo(
    () => (colL1Id ? tasks.filter((t) => t.parent_id === colL1Id) : []),
    [tasks, colL1Id],
  )
  const selectedL2 = colL2Id ? taskById.get(colL2Id) ?? null : null

  const colL3Tasks = useMemo(
    () => (colL2Id ? tasks.filter((t) => t.parent_id === colL2Id) : []),
    [tasks, colL2Id],
  )
  const selectedL3 = colL3Id ? taskById.get(colL3Id) ?? null : null

  const treeByArea = useMemo(() => {
    const byId = new Map<string, TreeNode>()
    for (const t of tasks) {
      byId.set(t.id, { task: t, children: [] })
    }
    const areaRoots = new Map<string, TreeNode[]>()
    for (const t of tasks) {
      const node = byId.get(t.id)!
      if (t.parent_id && byId.has(t.parent_id)) {
        byId.get(t.parent_id)!.children.push(node)
      } else {
        const list = areaRoots.get(t.area_name) ?? []
        list.push(node)
        areaRoots.set(t.area_name, list)
      }
    }
    return Array.from(areaRoots.entries()).sort((a, b) => b[1].length - a[1].length)
  }, [tasks])

  const accent = theme.cssVars['--accent-primary']
  const warm = theme.cssVars['--accent-warm']
  const rose = theme.cssVars['--accent-rose']

  const toggleNode = (id: string) =>
    setExpanded((prev) => ({ ...prev, [id]: !(prev[id] ?? false) }))

  const setAllExpanded = (val: boolean) => {
    const next: Record<string, boolean> = {}
    for (const t of tasks) next[t.id] = val
    setExpanded(next)
  }

  const renderBranch = (node: TreeNode) => {
    const hasKids = node.children.length > 0
    const isOpen = expanded[node.task.id] ?? false
    return (
      <div
        key={node.task.id}
        className="border-l border-[var(--border-subtle)] pl-3 ml-2"
      >
        <div className="group flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition hover:bg-white/5">
          <div className="flex items-center gap-2 min-w-0">
            {hasKids ? (
              <button
                type="button"
                onClick={() => toggleNode(node.task.id)}
                className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="Toggle subtasks"
              >
                {isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
            ) : (
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--text-muted)] ml-1.5 mr-1 opacity-60" />
            )}

            <button
              type="button"
              onClick={() => onSelect({ kind: 'task', id: node.task.id })}
              className="truncate text-left text-sm font-medium text-[var(--text-primary)] hover:underline cursor-pointer"
            >
              {node.task.name}
            </button>
            <span className="rounded app-surface-input px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
              L{node.task.level}
            </span>
            {hasKids && (
              <span
                style={{ backgroundColor: `${warm}20`, color: warm }}
                className="rounded px-1.5 py-0.5 font-mono text-[10px] font-medium"
              >
                +{node.children.length} subtasks
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs">
            <div className="hidden lg:flex items-center gap-1">
              {node.task.top_methods.slice(0, 3).map((m) => (
                <button
                  key={m.method_slug}
                  type="button"
                  onClick={() => onSelect({ kind: 'method', id: m.method_slug })}
                  style={{
                    backgroundColor: `${rose}18`,
                    color: rose,
                  }}
                  className="rounded px-1.5 py-0.5 text-[10px] font-medium hover:opacity-80 cursor-pointer"
                >
                  {m.method_name}
                </button>
              ))}
            </div>
            <span className="font-mono text-xs text-[var(--text-secondary)]">
              {node.task.paper_count.toLocaleString()} papers
            </span>
            <button
              type="button"
              onClick={() => onOpenInGraph(node.task.area_name, `TASK::${node.task.id}`)}
              style={{ backgroundColor: `${accent}20`, color: accent }}
              className="opacity-0 group-hover:opacity-100 rounded px-2 py-0.5 text-[11px] font-medium transition cursor-pointer"
            >
              Map
            </button>
          </div>
        </div>

        {hasKids && isOpen && (
          <div className="mt-0.5 space-y-0.5">
            {node.children.map((child) => renderBranch(child))}
          </div>
        )}
      </div>
    )
  }

  const activeLeafTask = selectedL3 ?? (colL3Tasks.length === 0 ? selectedL2 : null) ?? (colL2Tasks.length === 0 ? selectedL1 : null)

  return (
    <div className="flex-1 overflow-y-auto p-5">
      <div className="mx-auto max-w-7xl space-y-4">
        {/* Filter Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border app-surface-panel p-3.5">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter tasks, descriptions, keywords..."
                className="w-full rounded-xl border app-surface-input py-1.5 pl-9 pr-3 text-xs placeholder-[var(--text-muted)] focus:outline-none"
              />
            </div>

            {mode !== 'columns' && (
              <>
                <select
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  className="rounded-xl border app-surface-input px-3 py-1.5 text-xs focus:outline-none"
                >
                  <option value="">All Research Areas</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.name}>
                      {a.name} ({a.task_count})
                    </option>
                  ))}
                </select>

                <select
                  value={level}
                  onChange={(e) => setLevel(e.target.value)}
                  className="rounded-xl border app-surface-input px-3 py-1.5 text-xs focus:outline-none"
                >
                  <option value="">All Levels</option>
                  <option value="1">Level 1 (Top Tasks)</option>
                  <option value="2">Level 2 (Sub-Tasks)</option>
                  <option value="3">Level 3 (Deep Leaf)</option>
                </select>
              </>
            )}

            <select
              value={sortBy}
              onChange={(e) =>
                setSortBy(
                  e.target.value as 'paper_count' | 'benchmark_count' | 'name' | 'level',
                )
              }
              className="rounded-xl border app-surface-input px-3 py-1.5 text-xs focus:outline-none"
            >
              <option value="paper_count">Sort: Papers</option>
              <option value="benchmark_count">Sort: Benchmarks</option>
              <option value="level">Sort: Hierarchy Level</option>
              <option value="name">Sort: Name (A–Z)</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            {mode === 'tree' && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setAllExpanded(true)}
                  className="rounded-lg border app-surface-card px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Expand All
                </button>
                <button
                  type="button"
                  onClick={() => setAllExpanded(false)}
                  className="rounded-lg border app-surface-card px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Collapse
                </button>
              </div>
            )}

            <div className="flex rounded-xl border app-surface-input p-1">
              <button
                type="button"
                onClick={() => setMode('columns')}
                style={
                  mode === 'columns'
                    ? { backgroundColor: `${accent}22`, color: accent }
                    : undefined
                }
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-[var(--text-muted)] cursor-pointer"
              >
                <Columns3 className="h-3.5 w-3.5" />
                Levels
              </button>
              <button
                type="button"
                onClick={() => setMode('tree')}
                style={
                  mode === 'tree'
                    ? { backgroundColor: `${accent}22`, color: accent }
                    : undefined
                }
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-[var(--text-muted)] cursor-pointer"
              >
                <GitBranch className="h-3.5 w-3.5" />
                Tree
              </button>
              <button
                type="button"
                onClick={() => setMode('table')}
                style={
                  mode === 'table'
                    ? { backgroundColor: `${accent}22`, color: accent }
                    : undefined
                }
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-[var(--text-muted)] cursor-pointer"
              >
                <Table className="h-3.5 w-3.5" />
                Table
              </button>
            </div>

            <a
              href={api.buildExportTasksUrl(area || null, query.trim())}
              className="inline-flex items-center gap-1.5 rounded-xl border app-surface-card px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </a>
          </div>
        </div>

        {loading && (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            Loading taxonomy...
          </div>
        )}

        {/* LEVEL-BY-LEVEL MILLER COLUMNS VIEW */}
        {!loading && mode === 'columns' && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 items-start">
            {/* Level 0: Areas */}
            <ColumnPane
              title="Level 0 · Research Areas"
              count={areas.length}
              actionLabel="Root Map"
              onAction={() => onOpenInGraph(null, 'ROOT')}
              accent={accent}
            >
              {areas.map((a) => {
                const active = colArea === a.name
                const dot = getAreaColor(a.name, theme)
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => {
                      setColArea(a.name)
                      setColL1Id(null)
                      setColL2Id(null)
                      setColL3Id(null)
                      onSelect({ kind: 'area', id: a.name })
                    }}
                    style={
                      active
                        ? { backgroundColor: `${dot}1e`, borderColor: `${dot}75` }
                        : { borderColor: 'transparent' }
                    }
                    className="flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition hover:bg-white/5 cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: dot }}
                      />
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {a.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                      <span>{a.task_count}</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </div>
                  </button>
                )
              })}
            </ColumnPane>

            {/* Level 1: Top Tasks */}
            <ColumnPane
              title={`Level 1 · ${colArea} Tasks`}
              count={colL1Tasks.length}
              actionLabel="Map L1"
              onAction={() => onOpenInGraph(colArea, `AREA::${colArea}`)}
              accent={accent}
            >
              {colL1Tasks.map((t) => {
                const active = colL1Id === t.id
                return (
                  <TaskColumnRow
                    key={t.id}
                    task={t}
                    active={active}
                    accent={accent}
                    warm={warm}
                    onClick={() => {
                      setColL1Id(t.id)
                      setColL2Id(null)
                      setColL3Id(null)
                      onSelect({ kind: 'task', id: t.id })
                    }}
                  />
                )
              })}
            </ColumnPane>

            {/* Level 2: Sub-Tasks (or Leaf hint) */}
            <ColumnPane
              title={
                selectedL1
                  ? `Level 2 · ${selectedL1.name}`
                  : 'Level 2 · Sub-Tasks'
              }
              count={colL2Tasks.length}
              actionLabel={selectedL1 ? 'Map L2' : undefined}
              onAction={
                selectedL1
                  ? () => onOpenInGraph(selectedL1.area_name, `TASK::${selectedL1.id}`)
                  : undefined
              }
              accent={accent}
            >
              {!selectedL1 && (
                <div className="px-2 py-8 text-center text-xs text-[var(--text-muted)]">
                  Select a Level 1 task to explore its sub-tasks or methods.
                </div>
              )}
              {selectedL1 && colL2Tasks.length === 0 && (
                <div className="rounded-xl border app-surface-card p-3 text-xs text-[var(--text-muted)] space-y-1.5">
                  <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                    <Layers className="h-3.5 w-3.5" style={{ color: accent }} />
                    Terminal Leaf Task
                  </div>
                  <p className="text-[11px]">
                    {selectedL1.name} has no sub-tasks — inspect its top methods in the next column.
                  </p>
                </div>
              )}
              {colL2Tasks.map((t) => (
                <TaskColumnRow
                  key={t.id}
                  task={t}
                  active={colL2Id === t.id}
                  accent={accent}
                  warm={warm}
                  onClick={() => {
                    setColL2Id(t.id)
                    setColL3Id(null)
                    onSelect({ kind: 'task', id: t.id })
                  }}
                />
              ))}
            </ColumnPane>

            {/* Level 3: Deep Tasks + Methods */}
            <ColumnPane
              title={
                colL3Tasks.length > 0 && selectedL2
                  ? `Level 3 · ${selectedL2.name}`
                  : activeLeafTask
                    ? `Methods · ${activeLeafTask.name}`
                    : 'Level 3 & Methods'
              }
              count={
                colL3Tasks.length > 0
                  ? colL3Tasks.length
                  : activeLeafTask?.top_methods.length ?? 0
              }
              actionLabel={activeLeafTask ? 'Map Hub' : undefined}
              onAction={
                activeLeafTask
                  ? () => onOpenInGraph(activeLeafTask.area_name, `TASK::${activeLeafTask.id}`)
                  : undefined
              }
              accent={accent}
            >
              {colL3Tasks.length > 0 && (
                <div className="space-y-1 pb-2 border-b border-[var(--border-subtle)] mb-2">
                  {colL3Tasks.map((t) => (
                    <TaskColumnRow
                      key={t.id}
                      task={t}
                      active={colL3Id === t.id}
                      accent={accent}
                      warm={warm}
                      onClick={() => {
                        setColL3Id(t.id)
                        onSelect({ kind: 'task', id: t.id })
                      }}
                    />
                  ))}
                </div>
              )}

              {activeLeafTask && activeLeafTask.top_methods.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Top Methods ({activeLeafTask.top_methods.length})
                  </div>
                  {activeLeafTask.top_methods.map((m) => (
                    <button
                      key={m.method_slug}
                      type="button"
                      onClick={() => onSelect({ kind: 'method', id: m.method_slug })}
                      className="flex w-full items-center justify-between gap-2 rounded-xl border border-transparent app-surface-card px-3 py-2 text-left text-xs transition hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: rose }} />
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {m.method_name}
                        </span>
                      </div>
                      <span style={{ color: rose }} className="shrink-0 font-mono text-[10px]">
                        {m.paper_mentions}×
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                !colL3Tasks.length && (
                  <div className="px-2 py-8 text-center text-xs text-[var(--text-muted)]">
                    Select a task to view its deep sub-tasks and methods.
                  </div>
                )
              )}
            </ColumnPane>
          </div>
        )}

        {/* Tree View */}
        {!loading && mode === 'tree' && (
          <div className="space-y-4">
            {treeByArea.map(([areaName, roots]) => {
              const areaColor = getAreaColor(areaName, theme)
              return (
                <section
                  key={areaName}
                  style={{ borderLeftColor: areaColor }}
                  className="rounded-2xl border border-l-4 app-surface-panel p-4"
                >
                  <div className="mb-3 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: areaColor }}
                      />
                      <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                        {areaName}
                      </h3>
                      <span className="rounded-full app-surface-card px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                        {roots.length} top nodes
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenInGraph(areaName)}
                      style={{
                        backgroundColor: `${areaColor}1f`,
                        color: areaColor,
                        borderColor: `${areaColor}55`,
                      }}
                      className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-85 cursor-pointer"
                    >
                      Explore in Graph
                    </button>
                  </div>
                  <div className="space-y-1">{roots.map((n) => renderBranch(n))}</div>
                </section>
              )
            })}
          </div>
        )}

        {/* Table View */}
        {!loading && mode === 'table' && (
          <div className="overflow-x-auto rounded-2xl border app-surface-panel">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] app-surface-card text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3">Task</th>
                  <th className="px-3 py-3">Area</th>
                  <th className="px-3 py-3">Level</th>
                  <th className="px-3 py-3 text-right">Papers</th>
                  <th className="px-3 py-3 text-right">Benchmarks</th>
                  <th className="px-4 py-3">Top Methods</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {tasks.map((t) => {
                  const areaColor = getAreaColor(t.area_name, theme)
                  return (
                    <tr
                      key={t.id}
                      onClick={() => onSelect({ kind: 'task', id: t.id })}
                      className="transition hover:bg-white/5 cursor-pointer"
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[var(--text-primary)]">{t.name}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{t.full_path}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            color: areaColor,
                            backgroundColor: `${areaColor}1c`,
                          }}
                        >
                          {t.area_name}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[var(--text-secondary)]">
                        L{t.level}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[var(--text-primary)]">
                        {t.paper_count.toLocaleString()}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[var(--text-muted)]">
                        {t.benchmark_count.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {t.top_methods.slice(0, 3).map((m) => (
                            <span
                              key={m.method_slug}
                              style={{ backgroundColor: `${rose}1a`, color: rose }}
                              className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                            >
                              {m.method_name}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

function ColumnPane({
  title,
  count,
  actionLabel,
  onAction,
  accent,
  children,
}: {
  title: string
  count: number
  actionLabel?: string
  onAction?: () => void
  accent: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col rounded-2xl border app-surface-panel overflow-hidden h-[560px]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-[var(--text-primary)]">{title}</div>
          <div className="font-mono text-[10px] text-[var(--text-muted)]">{count} items</div>
        </div>
        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            style={{ backgroundColor: `${accent}1e`, color: accent }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-medium hover:opacity-85 cursor-pointer shrink-0"
          >
            <Network className="h-3 w-3" />
            {actionLabel}
          </button>
        )}
      </div>
      <div className="flex-1 overflow-y-auto p-2 space-y-1">{children}</div>
    </section>
  )
}

function TaskColumnRow({
  task,
  active,
  accent,
  warm,
  onClick,
}: {
  task: TaskListItem
  active: boolean
  accent: string
  warm: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={
        active
          ? { backgroundColor: `${accent}20`, borderColor: `${accent}70` }
          : { borderColor: 'transparent' }
      }
      className="flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition hover:bg-white/5 cursor-pointer"
    >
      <div className="min-w-0">
        <div className="truncate font-medium text-[var(--text-primary)]">{task.name}</div>
        <div className="font-mono text-[10px] text-[var(--text-muted)]">
          {task.paper_count.toLocaleString()} papers
        </div>
      </div>
      {task.subdivisions_count > 0 ? (
        <span
          style={{ color: warm }}
          className="inline-flex items-center gap-0.5 shrink-0 font-mono text-[10px] font-semibold"
        >
          {task.subdivisions_count}
          <ChevronRight className="h-3.5 w-3.5" />
        </span>
      ) : (
        <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">leaf</span>
      )}
    </button>
  )
}
