import type { StylesheetStyle } from 'cytoscape'
import type { GraphLayoutMode, GraphNode } from '../types/api'
import { THEMES, type AppTheme } from './themes'

export function getAreaColor(areaName: string, theme: AppTheme = THEMES.obsidian): string {
  return theme.areaColors[areaName] ?? theme.cssVars['--accent-primary']
}

export function getNodeColor(node: GraphNode, theme: AppTheme = THEMES.obsidian): string {
  const p = theme.nodePalette
  switch (node.entity_type) {
    case 'root':
      return p.root
    case 'area':
      return theme.id === 'obsidian' || theme.id === 'paper'
        ? getAreaColor(node.area, theme)
        : p.area
    case 'method':
      return node.is_common_method ? p.commonMethod : p.specificMethod
    case 'task':
      if (node.level >= 3) return p.level3
      if (node.level === 2) return p.level2
      if (!node.is_leaf) return p.level1
      return theme.id === 'obsidian' ? p.leaf : getAreaColor(node.area, theme)
  }
}

export function getNodeSize(node: GraphNode): number {
  if (node.entity_type === 'root') return 28
  if (node.entity_type === 'area') return 20
  if (node.entity_type === 'method') {
    return node.is_common_method ? 14 : 11
  }
  const scale = Math.log10(Math.max(10, node.paper_count))
  const levelBoost = node.level === 1 ? 2.5 : node.level === 2 ? 1.5 : 0
  return Math.max(11, Math.min(24, 8 + scale * 3.1 + levelBoost))
}

export function buildCytoscapeStylesheet(theme: AppTheme): StylesheetStyle[] {
  const p = theme.nodePalette
  const accent = theme.cssVars['--accent-primary']
  const warm = theme.cssVars['--accent-warm']

  return [
    {
      selector: 'node',
      style: {
        shape: 'ellipse',
        label: 'data(label)',
        'background-color': 'data(color)',
        width: 'data(size)',
        height: 'data(size)',
        color: p.labelText,
        'font-size': '11px',
        'font-family': 'Inter Variable, system-ui, sans-serif',
        'font-weight': 400,
        'text-valign': 'bottom',
        'text-halign': 'center',
        'text-margin-y': 7,
        'text-wrap': 'none',
        'text-background-color': p.labelBg,
        'text-background-opacity': 0.55,
        'text-background-padding': '2px',
        'text-background-shape': 'roundrectangle',
        'border-width': 0,
        'overlay-padding': 6,
        'transition-property': 'opacity, background-color, border-color, border-width',
        'transition-duration': 140,
      },
    },
    {
      selector: 'node[entity_type = "root"]',
      style: {
        'font-size': '13px',
        'font-weight': 600,
        color: p.root,
        'border-width': 2,
        'border-color': p.rootBorder,
      },
    },
    {
      selector: 'node[entity_type = "area"]',
      style: {
        'font-size': '12px',
        'font-weight': 500,
        color: p.labelText,
      },
    },
    {
      selector: 'node[entity_type = "task"][subdivisions_count > 0]',
      style: {
        'border-width': 2,
        'border-color': accent,
      },
    },
    {
      selector: 'node[entity_type = "method"]',
      style: {
        'font-size': '10px',
        color: p.methodLabel,
        'border-width': 1.5,
        'border-color': p.labelBg,
      },
    },
    {
      selector: 'edge',
      style: {
        width: 1,
        'line-color': p.edgeHierarchy,
        'curve-style': 'straight',
        opacity: 0.82,
        'transition-property': 'opacity, line-color, width',
        'transition-duration': 140,
      },
    },
    {
      selector: 'edge[edge_type = "hierarchy"]',
      style: {
        width: 1.05,
        'line-color': p.edgeHierarchy,
      },
    },
    {
      selector: 'edge[edge_type = "task_method"]',
      style: {
        width: 0.95,
        'line-style': 'dashed',
        'line-color': p.edgeMethod,
      },
    },
    {
      selector: 'edge[edge_type = "sister"]',
      style: {
        width: 0.9,
        'line-style': 'dotted',
        'line-color': p.edgeSister,
      },
    },
    {
      selector: 'edge[edge_type = "method_ref"]',
      style: {
        width: 1.05,
        'line-color': p.edgeMethodRef,
        'target-arrow-shape': 'triangle',
        'target-arrow-color': p.edgeMethodRef,
        'arrow-scale': 0.65,
      },
    },
    {
      selector: 'edge[edge_type = "task_ref"]',
      style: {
        width: 1,
        'line-style': 'dashed',
        'line-color': p.edgeTaskRef,
      },
    },
    {
      selector: 'edge[edge_type = "cooccur"]',
      style: {
        width: 1.05,
        'line-style': 'dotted',
        'line-color': p.edgeCooccur,
      },
    },
    {
      selector: '.dimmed',
      style: {
        opacity: 0.16,
      },
    },
    {
      selector: 'node.highlighted',
      style: {
        opacity: 1,
        color: theme.isDark ? '#ffffff' : '#111827',
        'border-width': 2.5,
        'border-color': accent,
        'z-index': 20,
      },
    },
    {
      selector: 'edge.highlighted',
      style: {
        opacity: 1,
        width: 1.8,
        'line-color': accent,
        'z-index': 15,
      },
    },
    {
      selector: 'node.path-node',
      style: {
        opacity: 1,
        'border-width': 3,
        'border-color': warm,
        'z-index': 30,
      },
    },
    {
      selector: 'edge.path-edge',
      style: {
        opacity: 1,
        width: 2.8,
        'line-color': warm,
        'line-style': 'solid',
        'z-index': 25,
      },
    },
    {
      selector: 'node:selected',
      style: {
        'background-color': accent,
        'border-width': 3,
        'border-color': theme.isDark ? '#ffffff' : '#111827',
        'z-index': 40,
      },
    },
  ]
}

export function getLayoutOptions(mode: GraphLayoutMode, nodeCount: number) {
  if (mode === 'concentric') {
    return {
      name: 'concentric',
      animate: nodeCount < 350,
      animationDuration: 420,
      fit: true,
      padding: 64,
      minNodeSpacing: nodeCount <= 12 ? 95 : 42,
      avoidOverlap: true,
      concentric: (node: { data: (k: string) => unknown }) => {
        const t = node.data('entity_type')
        const lvl = Number(node.data('level') ?? 1)
        if (t === 'root') return 100
        if (t === 'area') return 80
        if (t === 'task') return 60 - lvl * 10
        return 10
      },
      levelWidth: () => 12,
    }
  }

  if (mode === 'breadthfirst') {
    return {
      name: 'breadthfirst',
      directed: true,
      animate: nodeCount < 350,
      animationDuration: 420,
      fit: true,
      padding: 48,
      spacingFactor: 1.35,
      avoidOverlap: true,
      roots: '#ROOT',
    }
  }

  return {
    name: 'fcose',
    quality: 'default',
    randomize: true,
    animate: nodeCount < 280,
    animationDuration: 480,
    fit: true,
    padding: 58,
    nodeDimensionsIncludeLabels: true,
    idealEdgeLength: nodeCount <= 45 ? 175 : 125,
    edgeElasticity: 0.35,
    nodeRepulsion: nodeCount <= 45 ? 15000 : 7500,
    gravity: 0.25,
    numIter: 2000,
  }
}
