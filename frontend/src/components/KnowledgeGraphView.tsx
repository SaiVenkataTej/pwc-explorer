import { useEffect, useMemo, useRef, useState } from 'react'
import cytoscape, { type Core } from 'cytoscape'
import fcose from 'cytoscape-fcose'
import {
  ArrowLeft,
  ArrowRightLeft,
  Camera,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  Filter,
  Focus,
  Layers,
  Lightbulb,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Route,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import {
  buildCytoscapeStylesheet,
  getAreaColor,
  getLayoutOptions,
  getNodeColor,
  getNodeSize,
} from '../lib/graphStyles'
import type { AppTheme } from '../lib/themes'
import type {
  AreaSummary,
  GraphFilterState,
  GraphLayoutMode,
  GraphNode,
  GraphResponse,
  PathResult,
  SelectedEntity,
} from '../types/api'

cytoscape.use(fcose)

interface KnowledgeGraphViewProps {
  areas: AreaSummary[]
  theme: AppTheme
  filters: GraphFilterState
  onChangeFilters: (updater: (prev: GraphFilterState) => GraphFilterState) => void
  selected: SelectedEntity | null
  onSelect: (entity: SelectedEntity) => void
  pathSource: { nodeId: string; label: string } | null
  pathTarget: { nodeId: string; label: string } | null
  onSetPathSource: (v: { nodeId: string; label: string } | null) => void
  onSetPathTarget: (v: { nodeId: string; label: string } | null) => void
}

interface HoveredPreview {
  node: GraphNode
  x: number
  y: number
}

interface BreadcrumbSegment {
  nodeId: string
  label: string
  entity?: SelectedEntity
}

function entityToNodeId(entity: SelectedEntity | null): string | null {
  if (!entity) return null
  if (entity.kind === 'area') return `AREA::${entity.id}`
  if (entity.kind === 'task') return `TASK::${entity.id}`
  return `METHOD::${entity.id}`
}

export function KnowledgeGraphView({
  areas,
  theme,
  filters,
  onChangeFilters,
  selected,
  onSelect,
  pathSource,
  pathTarget,
  onSetPathSource,
  onSetPathTarget,
}: KnowledgeGraphViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const cyRef = useRef<Core | null>(null)
  const onSelectRef = useRef(onSelect)
  const themeRef = useRef(theme)
  const filtersRef = useRef(filters)

  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  useEffect(() => {
    themeRef.current = theme
  }, [theme])

  useEffect(() => {
    filtersRef.current = filters
  }, [filters])

  const [graph, setGraph] = useState<GraphResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>('fcose')
  const [showControls, setShowControls] = useState(false)
  const [showLegend, setShowLegend] = useState(false)
  const [hovered, setHovered] = useState<HoveredPreview | null>(null)
  const [zoomPct, setZoomPct] = useState(100)
  const [dismissedMeaningFor, setDismissedMeaningFor] = useState<string | null>(null)
  const [pathResult, setPathResult] = useState<PathResult | null>(null)
  const [pathLoading, setPathLoading] = useState(false)
  const [taskLookup, setTaskLookup] = useState<Map<string, string>>(() => new Map())

  useEffect(() => {
    api
      .getTasks({ sort_by: 'paper_count' })
      .then((rows) => {
        const map = new Map<string, string>()
        for (const r of rows) {
          map.set(`${r.area_name}::${r.name}`, r.id)
          if (!map.has(r.name)) map.set(r.name, r.id)
        }
        setTaskLookup(map)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    api
      .getGraph(filters, controller.signal)
      .then(setGraph)
      .catch((err) => {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setError(err instanceof Error ? err.message : 'Failed to load graph')
        }
      })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [filters])

  useEffect(() => {
    if (!pathSource || !pathTarget) {
      setPathResult(null)
      return
    }
    setPathLoading(true)
    api
      .getShortestPath(pathSource.nodeId, pathTarget.nodeId, true)
      .then(setPathResult)
      .catch(() => setPathResult(null))
      .finally(() => setPathLoading(false))
  }, [pathSource, pathTarget])

  // Initialize Cytoscape once
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const cy = cytoscape({
      container,
      style: buildCytoscapeStylesheet(themeRef.current),
      minZoom: 0.05,
      maxZoom: 15,
      userZoomingEnabled: false,
      boxSelectionEnabled: false,
    })

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = container.getBoundingClientRect()
      const rx = e.clientX - rect.left
      const ry = e.clientY - rect.top
      const rawDelta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY
      const clamped = Math.max(-220, Math.min(220, rawDelta))
      const factor = Math.exp(-clamped * 0.0024)
      const nextZoom = Math.min(15, Math.max(0.05, cy.zoom() * factor))
      cy.zoom({ level: nextZoom, renderedPosition: { x: rx, y: ry } })
    }
    container.addEventListener('wheel', onWheel, { passive: false })

    cy.on('tap', 'node', (evt) => {
      const data = evt.target.data() as GraphNode
      const cur = filtersRef.current

      if (cur.exploreMode === 'drill') {
        if (data.entity_type === 'root') {
          onChangeFilters((prev) => ({ ...prev, drillNodeId: 'ROOT', drillLayer: 'auto' }))
          return
        }
        if (data.entity_type === 'area') {
          onSelectRef.current({ kind: 'area', id: data.entity_id })
          if (data.id !== cur.drillNodeId) {
            onChangeFilters((prev) => ({ ...prev, drillNodeId: data.id, drillLayer: 'auto' }))
          }
          return
        }
        if (data.entity_type === 'task') {
          onSelectRef.current({ kind: 'task', id: data.entity_id })
          if (data.id !== cur.drillNodeId) {
            onChangeFilters((prev) => ({ ...prev, drillNodeId: data.id, drillLayer: 'auto' }))
          }
          return
        }
        if (data.entity_type === 'method') {
          onSelectRef.current({ kind: 'method', id: data.entity_id })
          return
        }
      }

      if (data.entity_type === 'area') {
        onSelectRef.current({ kind: 'area', id: data.entity_id })
      } else if (data.entity_type === 'task') {
        onSelectRef.current({ kind: 'task', id: data.entity_id })
      } else if (data.entity_type === 'method') {
        onSelectRef.current({ kind: 'method', id: data.entity_id })
      }
    })

    cy.on('dbltap', 'node', (evt) => {
      const data = evt.target.data() as GraphNode
      const cur = filtersRef.current
      if (data.id && data.id !== 'ROOT') {
        if (cur.exploreMode === 'drill') {
          onChangeFilters((prev) => ({ ...prev, drillNodeId: data.id, drillLayer: 'auto' }))
        } else {
          onChangeFilters((prev) => ({ ...prev, focusNodeId: data.id, focusHops: 1 }))
        }
      }
    })

    cy.on('mouseover', 'node', (evt) => {
      const pos = evt.target.renderedPosition()
      const data = evt.target.data() as GraphNode
      setHovered({ node: data, x: pos.x, y: pos.y })
    })

    cy.on('mouseout', 'node', () => setHovered(null))
    cy.on('pan zoom drag', () => setHovered(null))
    cy.on('zoom', () => setZoomPct(Math.round(cy.zoom() * 100)))

    cyRef.current = cy
    return () => {
      container.removeEventListener('wheel', onWheel)
      cy.destroy()
      cyRef.current = null
    }
  }, [onChangeFilters])

  // Live theme re-styling without resetting node coordinates
  useEffect(() => {
    const cy = cyRef.current
    if (!cy) return
    cy.batch(() => {
      cy.style(buildCytoscapeStylesheet(theme))
      cy.nodes().forEach((n) => {
        const data = n.data() as GraphNode
        n.data('color', getNodeColor(data, theme))
      })
    })
  }, [theme])

  // Update graph elements and run layout when data/layout changes
  useEffect(() => {
    const cy = cyRef.current
    if (!cy || !graph) return
    const curTheme = themeRef.current

    const elements = [
      ...graph.nodes.map((n) => ({
        group: 'nodes' as const,
        data: {
          ...n,
          color: getNodeColor(n, curTheme),
          size: getNodeSize(n),
        },
      })),
      ...graph.edges.map((e) => ({
        group: 'edges' as const,
        data: { ...e },
      })),
    ]

    cy.batch(() => {
      cy.elements().remove()
      cy.add(elements)
    })

    const effectiveLayout =
      filters.exploreMode === 'drill' && filters.drillNodeId === 'ROOT' && layoutMode === 'fcose'
        ? 'concentric'
        : layoutMode
    const layout = cy.layout(
      getLayoutOptions(effectiveLayout, graph.nodes.length) as cytoscape.LayoutOptions,
    )
    layout.one('layoutstop', () => setZoomPct(Math.round(cy.zoom() * 100)))
    layout.run()
  }, [graph, layoutMode, filters.exploreMode, filters.drillNodeId])

  const selectedNodeId = useMemo(() => entityToNodeId(selected), [selected])
  const hoveredNodeId = hovered?.node.id ?? null

  const activeLandingNode = useMemo(() => {
    if (!graph) return null
    if (selectedNodeId) {
      const found = graph.nodes.find((n) => n.id === selectedNodeId)
      if (found) return found
    }
    if (filters.exploreMode === 'drill') {
      return graph.nodes.find((n) => n.id === filters.drillNodeId) ?? null
    }
    return null
  }, [graph, selectedNodeId, filters.exploreMode, filters.drillNodeId])

  useEffect(() => {
    const cy = cyRef.current
    if (!cy) return

    cy.batch(() => {
      cy.elements().removeClass('dimmed highlighted path-node path-edge')

      if (pathResult?.found && pathResult.node_ids.length > 0) {
        const pathSet = new Set(pathResult.node_ids)
        cy.elements().addClass('dimmed')
        pathResult.node_ids.forEach((nid) => {
          const el = cy.getElementById(nid)
          if (el.nonempty()) {
            el.removeClass('dimmed').addClass('path-node')
          }
        })
        cy.edges().forEach((edge) => {
          const src = edge.data('source') as string
          const tgt = edge.data('target') as string
          if (pathSet.has(src) && pathSet.has(tgt)) {
            const idxA = pathResult.node_ids.indexOf(src)
            const idxB = pathResult.node_ids.indexOf(tgt)
            if (Math.abs(idxA - idxB) === 1) {
              edge.removeClass('dimmed').addClass('path-edge')
            }
          }
        })
        return
      }

      // Signature Obsidian hover spotlight
      if (hoveredNodeId) {
        const target = cy.getElementById(hoveredNodeId)
        if (target.nonempty()) {
          const neighborhood = target.closedNeighborhood()
          cy.elements().not(neighborhood).addClass('dimmed')
          neighborhood.addClass('highlighted')
        }
        return
      }

      if (selectedNodeId && filters.exploreMode === 'full') {
        const target = cy.getElementById(selectedNodeId)
        if (target.nonempty()) {
          const neighborhood = target.closedNeighborhood()
          cy.elements().not(neighborhood).addClass('dimmed')
          neighborhood.addClass('highlighted')
          target.select()
        }
      } else if (selectedNodeId) {
        const target = cy.getElementById(selectedNodeId)
        if (target.nonempty()) {
          target.select()
        }
      }
    })
  }, [hoveredNodeId, selectedNodeId, pathResult, graph, filters.exploreMode])

  // Build interactive breadcrumb trail from current drillNodeId + returned graph nodes
  const breadcrumbs = useMemo<BreadcrumbSegment[]>(() => {
    const trail: BreadcrumbSegment[] = [{ nodeId: 'ROOT', label: 'All AI Research' }]
    if (filters.exploreMode !== 'drill' || filters.drillNodeId === 'ROOT') {
      return trail
    }

    const dId = filters.drillNodeId
    if (dId.startsWith('AREA::')) {
      const name = dId.slice('AREA::'.length)
      trail.push({ nodeId: dId, label: name, entity: { kind: 'area', id: name } })
      return trail
    }

    if (dId.startsWith('METHOD::')) {
      const mNode = graph?.nodes.find((n) => n.id === dId)
      const mSlug = dId.slice('METHOD::'.length)
      trail.push({
        nodeId: dId,
        label: `Method: ${mNode?.label ?? mSlug}`,
        entity: { kind: 'method', id: mSlug },
      })
      return trail
    }

    if (dId.startsWith('TASK::')) {
      const tNode = graph?.nodes.find((n) => n.id === dId)
      if (tNode) {
        if (tNode.area) {
          trail.push({
            nodeId: `AREA::${tNode.area}`,
            label: tNode.area,
            entity: { kind: 'area', id: tNode.area },
          })
        }
        const parts = (tNode.full_path || '').split(' > ').slice(1)
        parts.forEach((partName, idx) => {
          const isLast = idx === parts.length - 1
          const tid = isLast
            ? tNode.entity_id
            : taskLookup.get(`${tNode.area}::${partName}`) ?? taskLookup.get(partName)
          if (tid) {
            trail.push({
              nodeId: `TASK::${tid}`,
              label: partName,
              entity: { kind: 'task', id: tid },
            })
          }
        })
      } else {
        trail.push({ nodeId: dId, label: dId.slice('TASK::'.length) })
      }
    }
    return trail
  }, [filters.exploreMode, filters.drillNodeId, graph, taskLookup])

  const centerTaskNode = useMemo(
    () =>
      filters.exploreMode === 'drill' && filters.drillNodeId.startsWith('TASK::')
        ? graph?.nodes.find((n) => n.id === filters.drillNodeId) ?? null
        : null,
    [filters.exploreMode, filters.drillNodeId, graph],
  )

  const currentLevelLabel = useMemo(() => {
    if (filters.exploreMode !== 'drill') return 'Full Network'
    if (filters.drillNodeId === 'ROOT') return 'Level 0 · Areas'
    if (filters.drillNodeId.startsWith('AREA::')) return 'Level 1 · Tasks'
    if (filters.drillNodeId.startsWith('METHOD::')) return 'Method Hub'
    if (centerTaskNode) {
      if (filters.drillLayer === 'methods' || centerTaskNode.subdivisions_count === 0) {
        return 'Leaf · Methods'
      }
      return `Level ${centerTaskNode.level + 1} · Sub-Tasks`
    }
    return 'Task Level'
  }, [filters.exploreMode, filters.drillNodeId, filters.drillLayer, centerTaskNode])

  const handleStepUp = () => {
    if (breadcrumbs.length <= 1) return
    const prev = breadcrumbs[breadcrumbs.length - 2]
    onChangeFilters((p) => ({ ...p, drillNodeId: prev.nodeId, drillLayer: 'auto' }))
    if (prev.entity) {
      onSelect(prev.entity)
    }
  }

  const handleZoom = (factor: number) => {
    const cy = cyRef.current
    if (!cy) return
    cy.zoom({
      level: cy.zoom() * factor,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    })
  }

  const handleFit = () => {
    cyRef.current?.fit(undefined, 40)
  }

  const handleExportPng = () => {
    const cy = cyRef.current
    if (!cy) return
    const dataUrl = cy.png({ full: true, bg: theme.cssVars['--canvas-bg'], scale: 2 })
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = `pwc-knowledge-map-${filters.area ? filters.area.toLowerCase() : 'all'}.png`
    a.click()
  }

  const resetAllFilters = () => {
    onSetPathSource(null)
    onSetPathTarget(null)
    onChangeFilters(() => ({
      exploreMode: 'drill',
      drillNodeId: 'ROOT',
      drillLayer: 'auto',
      area: null,
      minPapers: 0,
      maxLevel: 3,
      includeMethods: true,
      maxMethods: 120,
      minSharedTasks: 1,
      includeSisters: false,
      includeMethodRefs: true,
      includeTaskRefs: false,
      includeCooccur: false,
      focusNodeId: null,
      focusHops: 1,
    }))
  }

  const applySamplePath = (srcId: string, srcLabel: string, tgtId: string, tgtLabel: string) => {
    onChangeFilters((prev) => ({
      ...prev,
      exploreMode: 'full',
      area: null,
      focusNodeId: null,
      includeMethods: true,
    }))
    onSetPathSource({ nodeId: srcId, label: srcLabel })
    onSetPathTarget({ nodeId: tgtId, label: tgtLabel })
  }

  const p = theme.nodePalette
  const accent = theme.cssVars['--accent-primary']
  const warm = theme.cssVars['--accent-warm']
  const rose = theme.cssVars['--accent-rose']

  return (
    <div className="relative flex flex-1 min-h-0 overflow-hidden">
      {/* Floating Obsidian Controls Panel */}
      {showControls && (
        <aside className="absolute top-14 left-3 bottom-14 z-20 flex w-72 flex-col rounded-2xl border app-surface-panel shadow-2xl backdrop-blur-xl overflow-y-auto">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              <SlidersHorizontal className="h-3.5 w-3.5" style={{ color: accent }} />
              Graph Controls
            </div>
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>

          <div className="space-y-5 p-4 text-xs">
            {/* Exploration Mode Switcher */}
            <div>
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
                <Compass className="h-3.5 w-3.5" style={{ color: accent }} />
                Exploration Mode
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-xl border app-surface-input p-1">
                <button
                  type="button"
                  onClick={() =>
                    onChangeFilters((prev) => ({
                      ...prev,
                      exploreMode: 'drill',
                      drillNodeId: prev.area ? `AREA::${prev.area}` : prev.drillNodeId || 'ROOT',
                    }))
                  }
                  style={
                    filters.exploreMode === 'drill'
                      ? {
                          backgroundColor: `${accent}22`,
                          color: accent,
                          borderColor: `${accent}55`,
                        }
                      : { borderColor: 'transparent' }
                  }
                  className="rounded-lg border py-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Drill-Down
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeFilters((prev) => ({
                      ...prev,
                      exploreMode: 'full',
                    }))
                  }
                  style={
                    filters.exploreMode === 'full'
                      ? {
                          backgroundColor: `${accent}22`,
                          color: accent,
                          borderColor: `${accent}55`,
                        }
                      : { borderColor: 'transparent' }
                  }
                  className="rounded-lg border py-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Full Map
                </button>
              </div>
              <p className="mt-1.5 text-[10px] leading-snug text-[var(--text-muted)]">
                {filters.exploreMode === 'drill'
                  ? 'Start at top-level domains and click any node to progressively reveal deeper subtasks & methods.'
                  : 'Displays the complete multi-level network across selected filters.'}
              </p>
            </div>

            {/* Focus indicator */}
            {filters.exploreMode === 'full' && filters.focusNodeId && (
              <div
                style={{
                  backgroundColor: `${accent}16`,
                  borderColor: `${accent}55`,
                }}
                className="rounded-xl border p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    style={{ color: accent }}
                    className="flex items-center gap-1.5 font-semibold"
                  >
                    <Focus className="h-3.5 w-3.5" />
                    Neighborhood Isolation
                  </span>
                  <button
                    type="button"
                    onClick={() => onChangeFilters((prev) => ({ ...prev, focusNodeId: null }))}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-[var(--text-secondary)]">
                  {filters.focusNodeId}
                </div>
                <div className="mt-2 flex gap-1.5">
                  {[1, 2].map((hops) => (
                    <button
                      key={hops}
                      type="button"
                      onClick={() => onChangeFilters((prev) => ({ ...prev, focusHops: hops }))}
                      style={
                        filters.focusHops === hops
                          ? { backgroundColor: accent, color: '#050811' }
                          : { backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }
                      }
                      className="rounded-md px-2 py-0.5 text-[11px] font-semibold cursor-pointer"
                    >
                      {hops}-Hop
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Area Quick Jump */}
            <div>
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
                <Filter className="h-3.5 w-3.5" style={{ color: accent }} />
                Research Domain
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onChangeFilters((prev) => ({
                      ...prev,
                      area: null,
                      drillNodeId: 'ROOT',
                    }))
                  }
                  style={
                    (filters.exploreMode === 'drill' && filters.drillNodeId === 'ROOT') ||
                    (filters.exploreMode === 'full' && filters.area === null)
                      ? {
                          backgroundColor: `${accent}22`,
                          color: accent,
                          borderColor: `${accent}66`,
                        }
                      : undefined
                  }
                  className="rounded-lg border app-surface-card px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] cursor-pointer"
                >
                  All Areas
                </button>
                {areas.map((a) => {
                  const active =
                    (filters.exploreMode === 'drill' && filters.drillNodeId === `AREA::${a.name}`) ||
                    (filters.exploreMode === 'full' && filters.area === a.name)
                  const dotColor = getAreaColor(a.name, theme)
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        onSelect({ kind: 'area', id: a.name })
                        onChangeFilters((prev) => ({
                          ...prev,
                          area: a.name,
                          drillNodeId: `AREA::${a.name}`,
                        }))
                      }}
                      style={
                        active
                          ? {
                              backgroundColor: `${dotColor}22`,
                              borderColor: `${dotColor}80`,
                              color: 'var(--text-primary)',
                            }
                          : undefined
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border app-surface-card px-2.5 py-1 text-xs text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: dotColor }}
                      />
                      <span>{a.name}</span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {a.task_count}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Layout Mode */}
            <div>
              <div className="mb-2 font-semibold text-[var(--text-secondary)]">Layout Engine</div>
              <div className="grid grid-cols-3 gap-1 rounded-xl border app-surface-input p-1">
                {(
                  [
                    { id: 'fcose', label: 'Cluster' },
                    { id: 'concentric', label: 'Orbit' },
                    { id: 'breadthfirst', label: 'Tree' },
                  ] as const
                ).map((item) => {
                  const active = layoutMode === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setLayoutMode(item.id)}
                      style={
                        active
                          ? {
                              backgroundColor: `${accent}22`,
                              color: accent,
                              borderColor: `${accent}55`,
                            }
                          : { borderColor: 'transparent' }
                      }
                      className="rounded-lg border py-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {item.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Hierarchy & Layers */}
            <div className="space-y-2.5">
              <div className="font-semibold text-[var(--text-secondary)]">Layers & Thresholds</div>

              {filters.exploreMode === 'full' && (
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                    <span>Hierarchy Depth</span>
                    <span className="font-mono text-[var(--text-primary)]">
                      Up to Level {filters.maxLevel}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={3}
                    value={filters.maxLevel}
                    style={{ accentColor: accent }}
                    onChange={(e) =>
                      onChangeFilters((prev) => ({ ...prev, maxLevel: Number(e.target.value) }))
                    }
                    className="w-full cursor-pointer"
                  />
                </label>
              )}

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                  <span>Min Task Papers</span>
                  <span className="font-mono text-[var(--text-primary)]">
                    {filters.minPapers}+
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1500}
                  step={50}
                  value={filters.minPapers}
                  style={{ accentColor: accent }}
                  onChange={(e) =>
                    onChangeFilters((prev) => ({ ...prev, minPapers: Number(e.target.value) }))
                  }
                  className="w-full cursor-pointer"
                />
              </label>

              {filters.exploreMode === 'full' && (
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                    <span>Max Method Nodes</span>
                    <span className="font-mono text-[var(--text-primary)]">
                      {filters.maxMethods}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={250}
                    step={10}
                    disabled={!filters.includeMethods}
                    value={filters.maxMethods}
                    style={{ accentColor: rose }}
                    onChange={(e) =>
                      onChangeFilters((prev) => ({ ...prev, maxMethods: Number(e.target.value) }))
                    }
                    className="w-full cursor-pointer disabled:opacity-40"
                  />
                </label>
              )}

              <div className="space-y-1.5 pt-1">
                <ToggleRow
                  label="Show Method Nodes"
                  checked={filters.includeMethods}
                  accent={accent}
                  onChange={(val) => onChangeFilters((prev) => ({ ...prev, includeMethods: val }))}
                />
                {filters.exploreMode === 'full' && (
                  <ToggleRow
                    label="Common Methods Only (2+ tasks)"
                    checked={filters.minSharedTasks >= 2}
                    disabled={!filters.includeMethods}
                    accent={rose}
                    onChange={(val) =>
                      onChangeFilters((prev) => ({ ...prev, minSharedTasks: val ? 2 : 1 }))
                    }
                  />
                )}
                <ToggleRow
                  label="Method Citation Links"
                  checked={filters.includeMethodRefs}
                  disabled={!filters.includeMethods}
                  accent={warm}
                  onChange={(val) =>
                    onChangeFilters((prev) => ({ ...prev, includeMethodRefs: val }))
                  }
                />
                <ToggleRow
                  label="Task Cross-Links"
                  checked={filters.includeTaskRefs}
                  accent={accent}
                  onChange={(val) =>
                    onChangeFilters((prev) => ({ ...prev, includeTaskRefs: val }))
                  }
                />
                <ToggleRow
                  label="Sister Task Edges"
                  checked={filters.includeSisters}
                  accent={accent}
                  onChange={(val) => onChangeFilters((prev) => ({ ...prev, includeSisters: val }))}
                />
                <ToggleRow
                  label="Co-Occurring Task Edges"
                  checked={filters.includeCooccur}
                  accent={accent}
                  onChange={(val) => onChangeFilters((prev) => ({ ...prev, includeCooccur: val }))}
                />
              </div>
            </div>

            {/* Bridge / Path Finder */}
            <div className="rounded-xl border app-surface-card p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span style={{ color: warm }} className="flex items-center gap-1.5 font-semibold">
                  <Route className="h-3.5 w-3.5" />
                  Shortest Bridge Finder
                </span>
                {(pathSource || pathTarget) && (
                  <button
                    type="button"
                    onClick={() => {
                      onSetPathSource(null)
                      onSetPathTarget(null)
                    }}
                    className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between rounded-lg app-surface-input border px-2.5 py-1.5">
                  <span className="text-[var(--text-muted)]">From:</span>
                  <span className="truncate font-medium text-[var(--text-primary)] max-w-[165px]">
                    {pathSource?.label ?? 'Select node in inspector'}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-lg app-surface-input border px-2.5 py-1.5">
                  <span className="text-[var(--text-muted)]">To:</span>
                  <span className="truncate font-medium text-[var(--text-primary)] max-w-[165px]">
                    {pathTarget?.label ?? 'Select target node'}
                  </span>
                </div>
              </div>

              {pathLoading && (
                <div style={{ color: warm }} className="text-[11px]">
                  Tracing shortest bridge...
                </div>
              )}

              {pathResult && pathResult.found && (
                <div
                  style={{
                    borderColor: `${warm}55`,
                    backgroundColor: `${warm}16`,
                  }}
                  className="space-y-1.5 rounded-lg border p-2"
                >
                  <div style={{ color: warm }} className="font-mono text-[10px] font-semibold">
                    Found in {pathResult.hops} hops
                  </div>
                  <div className="flex flex-wrap items-center gap-1 text-[11px]">
                    {pathResult.nodes.map((n, i) => (
                      <span key={n.id} className="inline-flex items-center gap-1">
                        <span className="rounded app-surface-input px-1.5 py-0.5 text-[var(--text-primary)]">
                          {n.label}
                        </span>
                        {i < pathResult.nodes.length - 1 && (
                          <ArrowRightLeft className="h-2.5 w-2.5" style={{ color: warm }} />
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {pathResult && !pathResult.found && (
                <div style={{ color: rose }} className="text-[11px]">
                  No direct bridge path found between selected nodes.
                </div>
              )}

              <div className="pt-1">
                <div className="mb-1 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  Sample Cross-Domain Bridges
                </div>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      applySamplePath(
                        'TASK::22',
                        'Reinforcement Learning',
                        'TASK::19',
                        'Image generation',
                      )
                    }
                    className="rounded-md app-surface-input border px-2 py-1 text-left text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    RL ↔ Image Generation
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applySamplePath(
                        'TASK::23',
                        'Autonomous Driving',
                        'TASK::296',
                        'Question Answering',
                      )
                    }
                    className="rounded-md app-surface-input border px-2 py-1 text-left text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Autonomous Driving ↔ QA
                  </button>
                </div>
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Center Graph Canvas */}
      <div className="relative flex-1 min-w-0 graph-grid-bg">
        <div ref={containerRef} className="h-full w-full" aria-label="Interactive Research Graph" />

        {/* Top-left Toggle Controls */}
        <div className="absolute top-3 left-3 z-10 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowControls((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg border app-surface-panel px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] backdrop-blur-md hover:border-[var(--border-strong)] cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" style={{ color: accent }} />
            {showControls ? 'Hide Filters' : 'Filters'}
          </button>

          {loading && (
            <div
              style={{ borderColor: `${accent}55`, color: accent }}
              className="rounded-lg border app-surface-panel px-2.5 py-1.5 text-xs backdrop-blur-md"
            >
              Building graph...
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/90 px-2.5 py-1.5 text-xs text-rose-200">
              {error}
            </div>
          )}
        </div>

        {/* Top-Center Progressive Level-by-Level Breadcrumb & Stepper HUD */}
        <div className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2 hidden md:flex flex-col items-center gap-1.5 max-w-[68%]">
          <div className="pointer-events-auto flex items-center gap-1.5 rounded-xl border app-surface-panel px-2.5 py-1.5 text-xs shadow-xl backdrop-blur-md">
            <span
              style={{ backgroundColor: `${accent}1e`, color: accent }}
              className="rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold shrink-0"
            >
              {currentLevelLabel}
            </span>

            {filters.exploreMode === 'drill' && breadcrumbs.length > 1 && (
              <button
                type="button"
                onClick={handleStepUp}
                title="Step up one level"
                className="inline-flex items-center gap-1 rounded-lg app-surface-card px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <ArrowLeft className="h-3 w-3" />
                Up
              </button>
            )}

            {filters.exploreMode === 'drill' ? (
              <nav aria-label="Hierarchy Breadcrumb" className="flex items-center gap-1 flex-wrap">
                {breadcrumbs.map((seg, idx) => {
                  const isLast = idx === breadcrumbs.length - 1
                  return (
                    <span key={seg.nodeId} className="inline-flex items-center gap-1">
                      {idx > 0 && <ChevronRight className="h-3 w-3 text-[var(--text-muted)]" />}
                      <button
                        type="button"
                        onClick={() => {
                          onChangeFilters((prev) => ({
                            ...prev,
                            drillNodeId: seg.nodeId,
                            drillLayer: 'auto',
                          }))
                          if (seg.entity) onSelect(seg.entity)
                        }}
                        style={isLast ? { color: accent } : undefined}
                        className={`rounded-md px-1.5 py-0.5 text-xs transition cursor-pointer ${
                          isLast
                            ? 'font-semibold'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {seg.label}
                      </button>
                    </span>
                  )
                })}
              </nav>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-1 text-xs font-medium text-[var(--text-secondary)]">
                <Layers className="h-3.5 w-3.5" style={{ color: accent }} />
                Full Constellation {filters.area ? `· ${filters.area}` : '· All Areas'}
              </span>
            )}

            {centerTaskNode && centerTaskNode.subdivisions_count > 0 && (
              <>
                <span className="mx-0.5 h-3.5 w-px bg-[var(--border-subtle)]" />
                <div className="flex rounded-lg border app-surface-input p-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeFilters((prev) => ({ ...prev, drillLayer: 'auto' }))
                    }
                    style={
                      filters.drillLayer === 'auto'
                        ? { backgroundColor: `${accent}24`, color: accent }
                        : undefined
                    }
                    className="rounded-md px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)] cursor-pointer"
                  >
                    Sub-Tasks ({centerTaskNode.subdivisions_count})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeFilters((prev) => ({ ...prev, drillLayer: 'methods' }))
                    }
                    style={
                      filters.drillLayer === 'methods'
                        ? { backgroundColor: `${rose}24`, color: rose }
                        : undefined
                    }
                    className="rounded-md px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)] cursor-pointer"
                  >
                    Methods
                  </button>
                </div>
              </>
            )}

            <span className="mx-0.5 h-3.5 w-px bg-[var(--border-subtle)]" />

            <button
              type="button"
              onClick={() =>
                onChangeFilters((prev) => ({
                  ...prev,
                  exploreMode: prev.exploreMode === 'drill' ? 'full' : 'drill',
                  drillLayer: 'auto',
                  drillNodeId:
                    prev.exploreMode === 'full'
                      ? prev.area
                        ? `AREA::${prev.area}`
                        : 'ROOT'
                      : prev.drillNodeId,
                }))
              }
              className="rounded-lg app-surface-card px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
            >
              {filters.exploreMode === 'drill' ? 'Full Map' : 'Level-by-Level'}
            </button>
          </div>

          {filters.exploreMode === 'drill' && (
            <div className="rounded-full border app-surface-panel px-3 py-0.5 text-[10px] text-[var(--text-muted)] backdrop-blur-md">
              {filters.drillNodeId === 'ROOT'
                ? 'Level 0: Click any Research Area circle to view its Level-1 tasks'
                : filters.drillNodeId.startsWith('AREA::')
                  ? 'Level 1: Click any Task to step down to its sub-tasks or methods (ring = has sub-tasks)'
                  : centerTaskNode && centerTaskNode.subdivisions_count > 0 && filters.drillLayer === 'auto'
                    ? 'Showing direct child sub-tasks — click one to go deeper, or toggle Methods'
                    : 'Leaf / Methods Layer — click any method to inspect, or step Up via breadcrumb'}
            </div>
          )}
        </div>

        {/* Top-right Legend */}
        <div className="absolute top-3 right-3 z-10 flex flex-col items-end gap-2">
          <button
            type="button"
            onClick={() => setShowLegend((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg border app-surface-panel px-2.5 py-1.5 text-xs text-[var(--text-secondary)] backdrop-blur-md hover:text-[var(--text-primary)] cursor-pointer"
          >
            {showLegend ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            Legend
          </button>

          {showLegend && (
            <div className="w-52 rounded-xl border app-surface-panel p-3 text-[11px] text-[var(--text-secondary)] backdrop-blur-md shadow-xl space-y-1.5">
              <div className="font-semibold text-[var(--text-primary)] mb-1">Graph Key</div>
              <LegendRow shape="dot" color={p.root} label="Root Hub" />
              <LegendRow shape="dot" color={p.area} label="Research Area" />
              <LegendRow shape="dot" color={p.level1} label="Task (L1)" />
              <LegendRow shape="dot" color={p.level2} label="Sub-Task (L2)" />
              <LegendRow shape="dot" color={p.level3} label="Deep Leaf (L3+)" />
              <LegendRow shape="dot" color={p.commonMethod} label="Common Method (2+)" />
              <LegendRow shape="dot" color={p.specificMethod} label="Task Method" />
              <div className="border-t border-[var(--border-subtle)] pt-1.5 text-[10px] text-[var(--text-muted)] space-y-0.5">
                <div>Ring border: Has sub-tasks</div>
                <div>Hover node: Focus neighborhood</div>
                <div>Click node: Drill in & inspect</div>
              </div>
            </div>
          )}
        </div>

        {/* Hover Preview Card */}
        {hovered && (
          <div
            style={{
              left: Math.min(Math.max(16, hovered.x + 16), 720),
              top: Math.max(16, hovered.y - 24),
            }}
            className="pointer-events-none absolute z-20 w-76 rounded-xl border app-surface-panel p-3 shadow-2xl backdrop-blur-md"
          >
            <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              <span>{hovered.node.entity_type}</span>
              <span className="font-mono" style={{ color: accent }}>
                {hovered.node.paper_count.toLocaleString()} papers
              </span>
            </div>
            <div className="mt-0.5 font-semibold text-xs text-[var(--text-primary)]">
              {hovered.node.label}
            </div>
            {hovered.node.subdivisions_count > 0 && (
              <div
                style={{ color: warm }}
                className="mt-0.5 font-mono text-[10px] font-medium"
              >
                ↓ {hovered.node.subdivisions_count}{' '}
                {hovered.node.entity_type === 'area' ? 'tasks inside' : 'sub-tasks inside'} · Click
                to explore
              </div>
            )}
            {hovered.node.summary && (
              <div className="mt-2 rounded-lg app-surface-card border px-2.5 py-1.5">
                <div
                  style={{ color: accent }}
                  className="mb-0.5 text-[9px] font-semibold uppercase tracking-wider"
                >
                  In simple words
                </div>
                <p className="line-clamp-4 text-[11px] leading-snug text-[var(--text-secondary)]">
                  {hovered.node.summary}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Bottom-Center Landing Node Meaning Card */}
        {activeLandingNode &&
          activeLandingNode.summary &&
          dismissedMeaningFor !== activeLandingNode.id && (
            <div className="pointer-events-auto absolute bottom-14 left-1/2 z-10 w-[min(480px,calc(100%-24px))] -translate-x-1/2 rounded-2xl border app-surface-panel px-4 py-2.5 shadow-2xl backdrop-blur-md">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Lightbulb className="h-3.5 w-3.5 shrink-0" style={{ color: warm }} />
                  <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    {activeLandingNode.label}
                  </span>
                  <span
                    style={{ backgroundColor: `${accent}1c`, color: accent }}
                    className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] uppercase"
                  >
                    {activeLandingNode.entity_type === 'task'
                      ? `Task L${activeLandingNode.level}`
                      : activeLandingNode.entity_type}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDismissedMeaningFor(activeLandingNode.id)}
                  aria-label="Hide node meaning"
                  className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                {activeLandingNode.summary}
              </p>
            </div>
          )}

        {activeLandingNode &&
          activeLandingNode.summary &&
          dismissedMeaningFor === activeLandingNode.id && (
            <button
              type="button"
              onClick={() => setDismissedMeaningFor(null)}
              style={{ color: warm }}
              className="absolute bottom-14 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-xl border app-surface-panel px-3 py-1.5 text-[11px] font-medium backdrop-blur-md hover:border-[var(--border-strong)] cursor-pointer"
            >
              <Lightbulb className="h-3.5 w-3.5" />
              What is {activeLandingNode.label}?
            </button>
          )}

        {/* Bottom-left Graph Metrics + Export */}
        {graph && (
          <div className="absolute bottom-3 left-3 z-10 flex items-center gap-2 rounded-xl border app-surface-panel px-3 py-1.5 text-[11px] font-mono text-[var(--text-secondary)] backdrop-blur-md">
            <span>{graph.stats.total_nodes} nodes</span>
            <span className="text-[var(--text-muted)]">·</span>
            <span>{graph.stats.total_edges} edges</span>
            <span className="text-[var(--text-muted)]">·</span>
            <button
              type="button"
              onClick={handleExportPng}
              style={{ color: accent }}
              className="inline-flex items-center gap-1 font-sans font-medium hover:opacity-80 cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" />
              PNG
            </button>
          </div>
        )}

        {/* Bottom-right Zoom Controls */}
        <div className="absolute bottom-3 right-3 z-10 flex items-center gap-1 rounded-xl border app-surface-panel p-1 backdrop-blur-md">
          <button
            type="button"
            onClick={() => handleZoom(1.4)}
            aria-label="Zoom in"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
          </button>
          <span className="min-w-[42px] text-center font-mono text-[10px] text-[var(--text-muted)]">
            {zoomPct}%
          </span>
          <button
            type="button"
            onClick={() => handleZoom(0.72)}
            aria-label="Zoom out"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleFit}
            aria-label="Fit graph to screen"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  )
}

function ToggleRow({
  label,
  checked,
  disabled,
  accent,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  accent: string
  onChange: (val: boolean) => void
}) {
  return (
    <label
      className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] ${
        disabled ? 'opacity-45' : 'hover:bg-white/5 cursor-pointer'
      }`}
    >
      <span className="text-[var(--text-secondary)]">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        style={{ accentColor: accent }}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 rounded"
      />
    </label>
  )
}

function LegendRow({
  shape,
  color,
  label,
}: {
  shape: 'dot' | 'rect' | 'diamond' | 'hex'
  color: string
  label: string
}) {
  return (
    <div className="flex items-center gap-2">
      <span
        className={`inline-block h-2.5 w-2.5 shrink-0 ${
          shape === 'dot'
            ? 'rounded-full'
            : shape === 'diamond'
              ? 'rotate-45 rounded-[1px]'
              : shape === 'hex'
                ? 'rounded-sm'
                : 'rounded-[2px]'
        }`}
        style={{ backgroundColor: color }}
      />
      <span>{label}</span>
    </div>
  )
}
