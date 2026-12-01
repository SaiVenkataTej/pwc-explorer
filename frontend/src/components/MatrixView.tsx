import { useEffect, useMemo, useState } from 'react'
import { ArrowRightLeft, Grid3X3, Route } from 'lucide-react'
import { api } from '../lib/api'
import { getAreaColor } from '../lib/graphStyles'
import { getHeatCellStyle, type AppTheme } from '../lib/themes'
import type { AreaSummary, MatrixResponse, SelectedEntity } from '../types/api'

interface MatrixViewProps {
  areas: AreaSummary[]
  theme: AppTheme
  onSelect: (entity: SelectedEntity) => void
  onTraceBridge: (
    src: { nodeId: string; label: string },
    tgt: { nodeId: string; label: string },
  ) => void
}

export function MatrixView({ areas, theme, onSelect, onTraceBridge }: MatrixViewProps) {
  const [matrix, setMatrix] = useState<MatrixResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [area, setArea] = useState('')
  const [size, setSize] = useState(16)
  const [hoverCell, setHoverCell] = useState<{ row: number; col: number } | null>(null)

  useEffect(() => {
    setLoading(true)
    api
      .getMatrix(area || null, size, size)
      .then(setMatrix)
      .catch(() => setMatrix(null))
      .finally(() => setLoading(false))
  }, [area, size])

  const maxCell = useMemo(() => {
    if (!matrix) return 1
    let max = 1
    for (const row of matrix.methods) {
      for (const c of row.counts) {
        if (c > max) max = c
      }
    }
    return max
  }, [matrix])

  const totalPapers = useMemo(
    () => Math.max(1, areas.reduce((acc, a) => acc + a.total_papers, 0)),
    [areas],
  )

  return (
    <div className="flex-1 overflow-y-auto p-5">
      <div className="mx-auto max-w-7xl space-y-5">
        {/* Domain Color Spectrum Header */}
        {areas.length > 0 && (
          <div className="rounded-2xl border app-surface-panel p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--text-primary)]">
                AI Research Domain Spectrum
              </span>
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                {areas.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setArea(area === a.name ? '' : a.name)}
                    className={`inline-flex items-center gap-1.5 transition cursor-pointer ${
                      area === a.name
                        ? 'font-semibold text-[var(--text-primary)] underline underline-offset-4'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: getAreaColor(a.name, theme) }}
                    />
                    <span>{a.name}</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">
                      {Math.round((a.total_papers / totalPapers) * 100)}%
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-black/20">
              {areas.map((a) => (
                <div
                  key={a.id}
                  title={`${a.name}: ${a.total_papers.toLocaleString()} papers`}
                  style={{
                    width: `${Math.max(3, (a.total_papers / totalPapers) * 100)}%`,
                    backgroundColor: getAreaColor(a.name, theme),
                    opacity: !area || area === a.name ? 0.92 : 0.25,
                  }}
                  className="transition-opacity duration-200"
                />
              ))}
            </div>
          </div>
        )}

        {/* Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border app-surface-panel p-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <Grid3X3 className="h-4 w-4" style={{ color: theme.cssVars['--accent-primary'] }} />
            Task × Method Co-Occurrence Matrix & Cross-Task Similarity
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Multi-stop heat legend */}
            <div className="hidden md:flex items-center gap-1.5 text-[10px] font-mono text-[var(--text-muted)]">
              <span>Low</span>
              {theme.heatRamp.map((hex) => (
                <span
                  key={hex}
                  className="h-3 w-5 rounded-sm"
                  style={{ backgroundColor: hex }}
                />
              ))}
              <span>Peak</span>
            </div>

            <select
              value={area}
              onChange={(e) => setArea(e.target.value)}
              className="rounded-xl border app-surface-input px-3 py-1.5 text-xs focus:outline-none"
            >
              <option value="">All Areas</option>
              {areas.map((a) => (
                <option key={a.id} value={a.name}>
                  {a.name}
                </option>
              ))}
            </select>
            <select
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
              className="rounded-xl border app-surface-input px-3 py-1.5 text-xs focus:outline-none"
            >
              <option value={12}>12 × 12 Grid</option>
              <option value={16}>16 × 16 Grid</option>
              <option value={22}>22 × 22 Grid</option>
            </select>
          </div>
        </div>

        {loading && (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            Computing co-occurrence matrix...
          </div>
        )}

        {!loading && matrix && (
          <>
            {/* Heatmap */}
            <div className="overflow-x-auto rounded-2xl border app-surface-panel p-4">
              {matrix.tasks.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  No task-method mapping data available for this selection.
                </div>
              ) : (
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr>
                      <th
                        style={{ backgroundColor: 'var(--bg-panel)' }}
                        className="sticky left-0 z-10 pr-3 pb-2 text-left text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]"
                      >
                        Method ↓ / Task →
                      </th>
                      {matrix.tasks.map((col, colIdx) => {
                        const isColHot = hoverCell?.col === colIdx
                        return (
                          <th key={col.task_id} className="px-1 pb-2 align-bottom">
                            <button
                              type="button"
                              onClick={() => onSelect({ kind: 'task', id: col.task_id })}
                              title={`${col.task_name} (${col.area_name})`}
                              style={
                                isColHot
                                  ? { color: theme.cssVars['--accent-primary'] }
                                  : undefined
                              }
                              className="mx-auto block max-w-[90px] truncate font-medium text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              {col.task_name}
                            </button>
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {matrix.methods.map((row, rowIdx) => {
                      const isRowHot = hoverCell?.row === rowIdx
                      return (
                        <tr key={row.method_slug}>
                          <td
                            style={{ backgroundColor: 'var(--bg-panel)' }}
                            className="sticky left-0 z-10 py-1.5 pr-3"
                          >
                            <button
                              type="button"
                              onClick={() => onSelect({ kind: 'method', id: row.method_slug })}
                              style={
                                isRowHot
                                  ? { color: theme.cssVars['--accent-rose'] }
                                  : undefined
                              }
                              className="flex items-center gap-1.5 text-left font-medium text-[var(--text-primary)] hover:opacity-85 cursor-pointer"
                            >
                              <span className="truncate max-w-[180px]">{row.method_name}</span>
                              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                ({row.tasks_count})
                              </span>
                            </button>
                          </td>
                          {row.counts.map((count, cIdx) => {
                            const cellStyle = getHeatCellStyle(count, maxCell, theme)
                            const crosshair =
                              hoverCell &&
                              (hoverCell.row === rowIdx || hoverCell.col === cIdx)
                            return (
                              <td key={matrix.tasks[cIdx].task_id} className="p-0.5 text-center">
                                <div
                                  onMouseEnter={() => setHoverCell({ row: rowIdx, col: cIdx })}
                                  onMouseLeave={() => setHoverCell(null)}
                                  title={
                                    count > 0
                                      ? `${row.method_name} × ${matrix.tasks[cIdx].task_name}: ${count} top-paper mentions`
                                      : `${row.method_name} × ${matrix.tasks[cIdx].task_name}: 0`
                                  }
                                  style={{
                                    ...cellStyle,
                                    outline: crosshair
                                      ? `1px solid ${theme.cssVars['--border-strong']}`
                                      : undefined,
                                  }}
                                  className="mx-auto flex h-7 w-full min-w-[34px] items-center justify-center rounded-md font-mono text-[10px] font-semibold transition-transform hover:scale-105"
                                >
                                  {count > 0 ? count : ''}
                                </div>
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Jaccard Similarity Pairs */}
            <section className="rounded-2xl border app-surface-panel p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <ArrowRightLeft
                    className="h-4 w-4"
                    style={{ color: theme.cssVars['--accent-warm'] }}
                  />
                  Most Technologically Similar Task Pairs (Shared Method Overlap)
                </div>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  Ranked by Jaccard index
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {matrix.similar_pairs.map((pair) => (
                  <div
                    key={`${pair.task_a_id}-${pair.task_b_id}`}
                    className="rounded-xl border app-surface-card p-3 text-xs space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-[var(--text-primary)]">
                          <button
                            type="button"
                            onClick={() => onSelect({ kind: 'task', id: pair.task_a_id })}
                            className="hover:underline cursor-pointer"
                          >
                            {pair.task_a_name}
                          </button>
                          <span className="text-[var(--text-muted)]">↔</span>
                          <button
                            type="button"
                            onClick={() => onSelect({ kind: 'task', id: pair.task_b_id })}
                            className="hover:underline cursor-pointer"
                          >
                            {pair.task_b_name}
                          </button>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          {pair.task_a_area} · {pair.task_b_area}
                        </div>
                      </div>
                      <span
                        style={{
                          backgroundColor: `${theme.cssVars['--accent-warm']}22`,
                          color: theme.cssVars['--accent-warm'],
                        }}
                        className="shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
                      >
                        {(pair.jaccard * 100).toFixed(0)}%
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1">
                        {pair.shared_methods.slice(0, 5).map((m) => (
                          <span
                            key={m}
                            style={{
                              backgroundColor: `${theme.cssVars['--accent-rose']}1a`,
                              color: theme.cssVars['--accent-rose'],
                            }}
                            className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onTraceBridge(
                            { nodeId: `TASK::${pair.task_a_id}`, label: pair.task_a_name },
                            { nodeId: `TASK::${pair.task_b_id}`, label: pair.task_b_name },
                          )
                        }
                        style={{
                          backgroundColor: `${theme.cssVars['--accent-primary']}1f`,
                          color: theme.cssVars['--accent-primary'],
                        }}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium hover:opacity-85 cursor-pointer"
                      >
                        <Route className="h-3 w-3" />
                        Trace Bridge
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
