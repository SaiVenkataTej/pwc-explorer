import type {
  GraphFilterState,
  GraphResponse,
  MatrixResponse,
  MethodDetail,
  MethodListItem,
  MethodsAnalyticsResponse,
  OverviewStats,
  PathResult,
  SearchResponse,
  SyncResponse,
  TaskDetail,
  TaskListItem,
  TaskPapersResponse,
} from '../types/api'

class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const { timeoutMs = 20000, ...init } = options
  const controller = new AbortController()
  const externalSignal = init.signal
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort()
    } else {
      externalSignal.addEventListener('abort', () => controller.abort(), { once: true })
    }
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    const resp = await fetch(path, {
      ...init,
      signal: controller.signal,
      credentials: 'same-origin',
    })
    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`
      try {
        const body = (await resp.json()) as { detail?: unknown }
        if (typeof body.detail === 'string') {
          detail = body.detail
        }
      } catch {
        // ignore invalid json on error
      }
      throw new ApiError(resp.status, detail)
    }
    return (await resp.json()) as T
  } finally {
    window.clearTimeout(timer)
  }
}

function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== '') {
      sp.set(k, String(v))
    }
  }
  const str = sp.toString()
  return str ? `?${str}` : ''
}

export const api = {
  getOverview: (signal?: AbortSignal) => requestJson<OverviewStats>('/api/overview', { signal }),

  getGraph: (filters: GraphFilterState, signal?: AbortSignal) =>
    requestJson<GraphResponse>(
      `/api/graph${buildQuery({
        area: filters.exploreMode === 'full' ? filters.area : null,
        min_papers: filters.minPapers,
        max_level: filters.maxLevel,
        include_methods: filters.includeMethods,
        max_methods: filters.maxMethods,
        min_shared_tasks: filters.minSharedTasks,
        include_sisters: filters.includeSisters,
        include_method_refs: filters.includeMethodRefs,
        include_task_refs: filters.includeTaskRefs,
        include_cooccur: filters.includeCooccur,
        drill_node_id: filters.exploreMode === 'drill' ? filters.drillNodeId : null,
        drill_layer: filters.exploreMode === 'drill' ? filters.drillLayer : null,
        focus_node_id: filters.exploreMode === 'full' ? filters.focusNodeId : null,
        focus_hops: filters.focusHops,
      })}`,
      { signal },
    ),

  getShortestPath: (sourceId: string, targetId: string, includeHierarchy = true) =>
    requestJson<PathResult>(
      `/api/graph/path${buildQuery({
        source_id: sourceId,
        target_id: targetId,
        include_hierarchy: includeHierarchy,
      })}`,
    ),

  getTasks: (params: { area?: string | null; level?: number | null; q?: string; sort_by?: string }) =>
    requestJson<TaskListItem[]>(`/api/tasks${buildQuery(params)}`),

  getTaskDetail: (identifier: string, signal?: AbortSignal) =>
    requestJson<TaskDetail>(`/api/tasks/${encodeURIComponent(identifier)}`, { signal }),

  getTaskPapers: (identifier: string, limit = 10, signal?: AbortSignal) =>
    requestJson<TaskPapersResponse>(
      `/api/tasks/${encodeURIComponent(identifier)}/papers${buildQuery({ limit })}`,
      { signal, timeoutMs: 25000 },
    ),

  getMethods: (params: {
    q?: string
    area?: string | null
    common_only?: boolean
    year_min?: number | null
    year_max?: number | null
    sort_by?: string
  }) => requestJson<MethodListItem[]>(`/api/methods${buildQuery(params)}`),

  getMethodsAnalytics: () => requestJson<MethodsAnalyticsResponse>('/api/methods/analytics'),

  getMethodDetail: (slug: string, signal?: AbortSignal) =>
    requestJson<MethodDetail>(`/api/methods/${encodeURIComponent(slug)}`, { signal }),

  getMatrix: (area: string | null, maxTasks = 16, maxMethods = 16) =>
    requestJson<MatrixResponse>(
      `/api/matrix${buildQuery({ area, max_tasks: maxTasks, max_methods: maxMethods })}`,
    ),

  search: (q: string, signal?: AbortSignal) =>
    requestJson<SearchResponse>(`/api/search${buildQuery({ q, limit: 20 })}`, { signal }),

  syncLivePwc: () =>
    requestJson<SyncResponse>('/api/sync', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'pwc-explorer',
      },
      timeoutMs: 45000,
    }),

  buildExportTasksUrl: (area: string | null, q: string) =>
    `/api/export/tasks.csv${buildQuery({ area, q })}`,

  buildExportMethodsUrl: (area: string | null, q: string, commonOnly: boolean) =>
    `/api/export/methods.csv${buildQuery({ area, q, common_only: commonOnly })}`,
}
