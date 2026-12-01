import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { CommandSearchModal } from './components/CommandSearchModal'
import { InspectorDrawer } from './components/InspectorDrawer'
import { KnowledgeGraphView } from './components/KnowledgeGraphView'
import { MatrixView } from './components/MatrixView'
import { MethodsView } from './components/MethodsView'
import { TaxonomyView } from './components/TaxonomyView'
import { TopNav } from './components/TopNav'
import { api } from './lib/api'
import { THEMES, applyThemeToDocument, loadSavedThemeId, type ThemeId } from './lib/themes'
import type { GraphFilterState, OverviewStats, SelectedEntity, ViewMode } from './types/api'

const INITIAL_FILTERS: GraphFilterState = {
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
}

function entityToNodeId(entity: SelectedEntity): string {
  if (entity.kind === 'area') return `AREA::${entity.id}`
  if (entity.kind === 'task') return `TASK::${entity.id}`
  return `METHOD::${entity.id}`
}

export function App() {
  const [themeId, setThemeId] = useState<ThemeId>(() => loadSavedThemeId())
  const theme = THEMES[themeId]

  const [activeView, setActiveView] = useState<ViewMode>('graph')
  const [overview, setOverview] = useState<OverviewStats | null>(null)
  const [filters, setFilters] = useState<GraphFilterState>(INITIAL_FILTERS)
  const [selected, setSelected] = useState<SelectedEntity | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; message: string } | null>(null)
  const [pathSource, setPathSource] = useState<{ nodeId: string; label: string } | null>(null)
  const [pathTarget, setPathTarget] = useState<{ nodeId: string; label: string } | null>(null)

  useEffect(() => {
    applyThemeToDocument(theme)
  }, [theme])

  const refreshOverview = useCallback(() => {
    api.getOverview().then(setOverview).catch(() => {})
  }, [])

  useEffect(() => {
    refreshOverview()
  }, [refreshOverview])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((v) => !v)
      } else if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 5000)
    return () => window.clearTimeout(t)
  }, [toast])

  const handleSync = async () => {
    setSyncing(true)
    try {
      const res = await api.syncLivePwc()
      refreshOverview()
      setFilters((p) => ({ ...p }))
      setToast({ type: 'ok', message: res.message })
    } catch (err) {
      setToast({
        type: 'err',
        message: err instanceof Error ? err.message : 'Live sync failed',
      })
    } finally {
      setSyncing(false)
    }
  }

  const handleSearchSelect = (entity: SelectedEntity) => {
    setSelected(entity)
    if (activeView === 'graph') {
      const nid = entityToNodeId(entity)
      setFilters((prev) =>
        prev.exploreMode === 'drill'
          ? { ...prev, drillNodeId: nid, drillLayer: 'auto' }
          : prev,
      )
    }
  }

  const handleDrillInGraph = (nodeId: string, entity?: SelectedEntity) => {
    setPathSource(null)
    setPathTarget(null)
    if (entity) {
      setSelected(entity)
    }
    setActiveView('graph')
    setFilters((prev) => ({
      ...prev,
      exploreMode: 'drill',
      drillNodeId: nodeId,
      drillLayer: 'auto',
      focusNodeId: null,
      includeMethods: true,
    }))
  }

  const handleFilterGraphArea = (areaName: string) => {
    setPathSource(null)
    setPathTarget(null)
    setActiveView('graph')
    setFilters((prev) => ({
      ...prev,
      exploreMode: 'drill',
      drillNodeId: `AREA::${areaName}`,
      drillLayer: 'auto',
      area: areaName,
      focusNodeId: null,
    }))
  }

  const handleAssignPathEndpoint = (
    role: 'source' | 'target',
    nodeId: string,
    label: string,
  ) => {
    setActiveView('graph')
    setFilters((prev) => ({ ...prev, exploreMode: 'full', area: null, focusNodeId: null }))
    if (role === 'source') {
      setPathSource({ nodeId, label })
    } else {
      setPathTarget({ nodeId, label })
    }
  }

  const handleTraceBridge = (
    src: { nodeId: string; label: string },
    tgt: { nodeId: string; label: string },
  ) => {
    setPathSource(src)
    setPathTarget(tgt)
    setFilters((prev) => ({
      ...prev,
      exploreMode: 'full',
      area: null,
      focusNodeId: null,
      includeMethods: true,
    }))
    setActiveView('graph')
  }

  const areas = overview?.areas ?? []

  return (
    <div
      style={{
        backgroundColor: 'var(--bg-base)',
        color: 'var(--text-primary)',
      }}
      className="flex h-screen w-screen flex-col overflow-hidden"
    >
      <TopNav
        activeView={activeView}
        onSelectView={setActiveView}
        overview={overview}
        theme={theme}
        onChangeTheme={setThemeId}
        onOpenSearch={() => setSearchOpen(true)}
        onSync={handleSync}
        syncing={syncing}
      />

      {toast && (
        <div
          role="status"
          className={`fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-md ${
            toast.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950/90 text-rose-200'
          }`}
        >
          {toast.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-rose-400" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      <main className="flex flex-1 min-h-0 overflow-hidden">
        {activeView === 'graph' && (
          <KnowledgeGraphView
            areas={areas}
            theme={theme}
            filters={filters}
            onChangeFilters={setFilters}
            selected={selected}
            onSelect={setSelected}
            pathSource={pathSource}
            pathTarget={pathTarget}
            onSetPathSource={setPathSource}
            onSetPathTarget={setPathTarget}
          />
        )}

        {activeView === 'taxonomy' && (
          <TaxonomyView
            areas={areas}
            theme={theme}
            onSelect={setSelected}
            onOpenInGraph={(areaName, nodeId) => {
              handleDrillInGraph(nodeId ?? (areaName ? `AREA::${areaName}` : 'ROOT'))
            }}
          />
        )}

        {activeView === 'methods' && <MethodsView theme={theme} onSelect={setSelected} />}

        {activeView === 'matrix' && (
          <MatrixView
            areas={areas}
            theme={theme}
            onSelect={setSelected}
            onTraceBridge={handleTraceBridge}
          />
        )}

        <InspectorDrawer
          selected={selected}
          areas={areas}
          theme={theme}
          onClose={() => setSelected(null)}
          onSelect={(entity) => {
            setSelected(entity)
            if (activeView === 'graph' && filters.exploreMode === 'drill' && entity.kind !== 'method') {
              setFilters((prev) => ({ ...prev, drillNodeId: entityToNodeId(entity), drillLayer: 'auto' }))
            }
          }}
          onDrillInGraph={handleDrillInGraph}
          onFilterGraphArea={handleFilterGraphArea}
          onAssignPathEndpoint={handleAssignPathEndpoint}
        />
      </main>

      <CommandSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelect={handleSearchSelect}
      />
    </div>
  )
}

export default App
