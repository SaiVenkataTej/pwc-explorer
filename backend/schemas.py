"""Strict Pydantic v2 request/response schemas for PWC Explorer."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class AreaSummary(BaseModel):
    id: str
    name: str
    description: str = ""
    task_count: int
    total_papers: int
    subtask_count: int


class OverviewStats(BaseModel):
    data_source: Literal["local_snapshot", "live_api"]
    last_synced_at: str | None = None
    total_areas: int
    total_tasks: int
    level1_tasks: int
    level2_tasks: int
    level3_tasks: int
    total_methods: int
    mapped_methods: int
    common_methods_count: int
    total_papers: int
    total_benchmarks: int
    total_evaluations: int
    method_links_count: int
    task_links_count: int
    areas: list[AreaSummary]


class GraphNode(BaseModel):
    id: str
    entity_type: Literal["root", "area", "task", "method"]
    entity_id: str
    label: str
    area: str = ""
    level: int = 0
    is_leaf: bool = True
    subdivisions_count: int = 0
    is_common_method: bool = False
    paper_count: int = 0
    shared_tasks_count: int = 0
    introduced_year: int | None = None
    slug: str = ""
    full_path: str = ""
    summary: str = ""


class GraphEdge(BaseModel):
    id: str
    source: str
    target: str
    edge_type: Literal["hierarchy", "task_method", "sister", "method_ref", "task_ref", "cooccur"]
    weight: int = 1


class GraphResponse(BaseModel):
    nodes: list[GraphNode]
    edges: list[GraphEdge]
    stats: dict[str, int]


class TaskMethodRef(BaseModel):
    method_slug: str
    method_name: str
    paper_mentions: int
    introduced_year: int | None = None
    shared_tasks_count: int = 1
    is_common: bool = False


class TaskRef(BaseModel):
    id: str
    slug: str
    name: str
    area_name: str
    level: int
    paper_count: int


class TaskListItem(BaseModel):
    id: str
    slug: str
    name: str
    area_name: str
    parent_id: str | None = None
    parent_name: str
    level: int
    full_path: str
    is_leaf: bool
    subdivisions_count: int
    paper_count: int
    benchmark_count: int
    evaluation_count: int
    keywords: list[str]
    description: str
    top_methods: list[TaskMethodRef] = Field(default_factory=list)


class TaskDatasetRef(BaseModel):
    name: str
    slug: str
    paper_count: int = 0
    best_model: str = ""
    best_paper: str = ""
    pwc_url: str | None = None
    hf_url: str | None = None


class TaskCoOccurRef(BaseModel):
    id: str
    slug: str
    name: str
    area_name: str = ""
    cooccur_count: int = 0


class LocalPaperRef(BaseModel):
    title: str
    url: str | None = None
    published: str | None = None
    citations: int = 0
    methods: list[str] = Field(default_factory=list)


class TaskDetail(TaskListItem):
    image_credit: str = ""
    children: list[TaskRef] = Field(default_factory=list)
    sisters: list[TaskRef] = Field(default_factory=list)
    related_tasks: list[TaskRef] = Field(default_factory=list)
    datasets: list[TaskDatasetRef] = Field(default_factory=list)
    co_tasks: list[TaskCoOccurRef] = Field(default_factory=list)
    landmark_papers: list[LocalPaperRef] = Field(default_factory=list)
    pwc_url: str | None = None


class MethodTaskRef(BaseModel):
    task_id: str
    task_slug: str
    task_name: str
    area_name: str
    paper_mentions: int
    task_paper_count: int


class MethodRef(BaseModel):
    slug: str
    name: str
    introduced_year: int | None = None
    paper_count: int


class MethodListItem(BaseModel):
    id: str
    name: str
    slug: str
    full_name: str
    area_name: str
    introduced_year: int | None = None
    source_paper_title: str = ""
    source_url: str | None = None
    paper_count: int
    description: str
    keywords: list[str] = Field(default_factory=list)
    tasks_count: int = 0
    is_common: bool = False


class MethodDetail(MethodListItem):
    aliases: list[str] = Field(default_factory=list)
    tasks: list[MethodTaskRef] = Field(default_factory=list)
    referenced_methods: list[MethodRef] = Field(default_factory=list)
    referenced_by: list[MethodRef] = Field(default_factory=list)
    cooccurring_methods: list[MethodRef] = Field(default_factory=list)
    pwc_url: str | None = None


class PathResult(BaseModel):
    found: bool
    source_id: str
    target_id: str
    hops: int
    node_ids: list[str]
    nodes: list[GraphNode]


class SearchResultItem(BaseModel):
    node_id: str
    entity_type: Literal["area", "task", "method"]
    entity_id: str
    label: str
    subtitle: str
    area_name: str
    paper_count: int


class SearchResponse(BaseModel):
    query: str
    results: list[SearchResultItem]


class MatrixTaskCol(BaseModel):
    task_id: str
    task_name: str
    area_name: str
    paper_count: int


class MatrixMethodRow(BaseModel):
    method_slug: str
    method_name: str
    tasks_count: int
    introduced_year: int | None = None
    counts: list[int]


class TaskSimilarityPair(BaseModel):
    task_a_id: str
    task_a_name: str
    task_a_area: str
    task_b_id: str
    task_b_name: str
    task_b_area: str
    shared_methods: list[str]
    jaccard: float


class MatrixResponse(BaseModel):
    tasks: list[MatrixTaskCol]
    methods: list[MatrixMethodRow]
    similar_pairs: list[TaskSimilarityPair]


class YearBucket(BaseModel):
    year: int
    count: int
    top_methods: list[str]


class MethodsAnalyticsResponse(BaseModel):
    timeline: list[YearBucket]
    top_hubs: list[MethodListItem]
    area_breakdown: list[dict[str, int | str]]


class PaperSummary(BaseModel):
    id: str
    title: str
    abstract: str
    tldr: str
    published: str | None = None
    conference: str = ""
    authors: list[str] = Field(default_factory=list)
    citation_count: int = 0
    code_repository_count: int = 0
    has_official_implementation: bool = False
    url_abs: str | None = None
    url_pdf: str | None = None
    arxiv_id: str | None = None
    methods: list[str] = Field(default_factory=list)
    repo_url: str | None = None


class TaskPapersResponse(BaseModel):
    task_id: str
    task_name: str
    cached: bool
    papers: list[PaperSummary]


class SyncResponse(BaseModel):
    status: Literal["ok"]
    data_source: Literal["live_api"]
    synced_at: str
    tasks_count: int
    methods_count: int
    task_method_links: int
    message: str


class EndpointMetric(BaseModel):
    route: str
    requests: int
    errors: int
    avg_ms: float
    p95_ms: float
    max_ms: float
    avg_db_queries: float
    avg_db_ms: float


class MetricsResponse(BaseModel):
    sqlite_indexes: int
    endpoints: list[EndpointMetric]
