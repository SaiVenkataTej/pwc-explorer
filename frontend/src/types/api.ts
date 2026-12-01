export type ViewMode = 'graph' | 'taxonomy' | 'methods' | 'matrix'

export type GraphLayoutMode = 'fcose' | 'concentric' | 'breadthfirst'

export type SelectedEntity =
  | { kind: 'area'; id: string }
  | { kind: 'task'; id: string }
  | { kind: 'method'; id: string }

export interface AreaSummary {
  id: string
  name: string
  description: string
  task_count: number
  total_papers: number
  subtask_count: number
}

export interface OverviewStats {
  data_source: 'local_snapshot' | 'live_api'
  last_synced_at: string | null
  total_areas: number
  total_tasks: number
  level1_tasks: number
  level2_tasks: number
  level3_tasks: number
  total_methods: number
  mapped_methods: number
  common_methods_count: number
  total_papers: number
  total_benchmarks: number
  total_evaluations: number
  method_links_count: number
  task_links_count: number
  areas: AreaSummary[]
}

export interface GraphNode {
  id: string
  entity_type: 'root' | 'area' | 'task' | 'method'
  entity_id: string
  label: string
  area: string
  level: number
  is_leaf: boolean
  subdivisions_count: number
  is_common_method: boolean
  paper_count: number
  shared_tasks_count: number
  introduced_year: number | null
  slug: string
  full_path: string
  summary: string
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  edge_type: 'hierarchy' | 'task_method' | 'sister' | 'method_ref' | 'task_ref' | 'cooccur'
  weight: number
}

export interface GraphResponse {
  nodes: GraphNode[]
  edges: GraphEdge[]
  stats: {
    total_nodes: number
    total_edges: number
    task_nodes: number
    method_nodes: number
  }
}

export interface TaskMethodRef {
  method_slug: string
  method_name: string
  paper_mentions: number
  introduced_year: number | null
  shared_tasks_count: number
  is_common: boolean
}

export interface TaskRef {
  id: string
  slug: string
  name: string
  area_name: string
  level: number
  paper_count: number
}

export interface TaskListItem {
  id: string
  slug: string
  name: string
  area_name: string
  parent_id: string | null
  parent_name: string
  level: number
  full_path: string
  is_leaf: boolean
  subdivisions_count: number
  paper_count: number
  benchmark_count: number
  evaluation_count: number
  keywords: string[]
  description: string
  top_methods: TaskMethodRef[]
}

export interface TaskDatasetRef {
  name: string
  slug: string
  paper_count: number
  best_model: string
  best_paper: string
  pwc_url: string | null
  hf_url: string | null
}

export interface TaskCoOccurRef {
  id: string
  slug: string
  name: string
  area_name: string
  cooccur_count: number
}

export interface LocalPaperRef {
  title: string
  url: string | null
  published: string | null
  citations: number
  methods: string[]
}

export interface TaskDetail extends TaskListItem {
  image_credit: string
  children: TaskRef[]
  sisters: TaskRef[]
  related_tasks: TaskRef[]
  datasets: TaskDatasetRef[]
  co_tasks: TaskCoOccurRef[]
  landmark_papers: LocalPaperRef[]
  pwc_url: string | null
}

export interface MethodTaskRef {
  task_id: string
  task_slug: string
  task_name: string
  area_name: string
  paper_mentions: number
  task_paper_count: number
}

export interface MethodRef {
  slug: string
  name: string
  introduced_year: number | null
  paper_count: number
}

export interface MethodListItem {
  id: string
  name: string
  slug: string
  full_name: string
  area_name: string
  introduced_year: number | null
  source_paper_title: string
  source_url: string | null
  paper_count: number
  description: string
  keywords: string[]
  tasks_count: number
  is_common: boolean
}

export interface MethodDetail extends MethodListItem {
  aliases: string[]
  tasks: MethodTaskRef[]
  referenced_methods: MethodRef[]
  referenced_by: MethodRef[]
  cooccurring_methods: MethodRef[]
  pwc_url: string | null
}

export interface PathResult {
  found: boolean
  source_id: string
  target_id: string
  hops: number
  node_ids: string[]
  nodes: GraphNode[]
}

export interface SearchResultItem {
  node_id: string
  entity_type: 'area' | 'task' | 'method'
  entity_id: string
  label: string
  subtitle: string
  area_name: string
  paper_count: number
}

export interface SearchResponse {
  query: string
  results: SearchResultItem[]
}

export interface MatrixTaskCol {
  task_id: string
  task_name: string
  area_name: string
  paper_count: number
}

export interface MatrixMethodRow {
  method_slug: string
  method_name: string
  tasks_count: number
  introduced_year: number | null
  counts: number[]
}

export interface TaskSimilarityPair {
  task_a_id: string
  task_a_name: string
  task_a_area: string
  task_b_id: string
  task_b_name: string
  task_b_area: string
  shared_methods: string[]
  jaccard: number
}

export interface MatrixResponse {
  tasks: MatrixTaskCol[]
  methods: MatrixMethodRow[]
  similar_pairs: TaskSimilarityPair[]
}

export interface YearBucket {
  year: number
  count: number
  top_methods: string[]
}

export interface MethodsAnalyticsResponse {
  timeline: YearBucket[]
  top_hubs: MethodListItem[]
  area_breakdown: Array<{ area: string; count: number }>
}

export interface PaperSummary {
  id: string
  title: string
  abstract: string
  tldr: string
  published: string | null
  conference: string
  authors: string[]
  citation_count: number
  code_repository_count: number
  has_official_implementation: boolean
  url_abs: string | null
  url_pdf: string | null
  arxiv_id: string | null
  methods: string[]
  repo_url: string | null
}

export interface TaskPapersResponse {
  task_id: string
  task_name: string
  cached: boolean
  papers: PaperSummary[]
}

export interface SyncResponse {
  status: 'ok'
  data_source: 'live_api'
  synced_at: string
  tasks_count: number
  methods_count: number
  task_method_links: number
  message: string
}

export interface GraphFilterState {
  exploreMode: 'drill' | 'full'
  drillNodeId: string
  drillLayer: 'auto' | 'methods'
  area: string | null
  minPapers: number
  maxLevel: number
  includeMethods: boolean
  maxMethods: number
  minSharedTasks: number
  includeSisters: boolean
  includeMethodRefs: boolean
  includeTaskRefs: boolean
  includeCooccur: boolean
  focusNodeId: string | null
  focusHops: number
}
