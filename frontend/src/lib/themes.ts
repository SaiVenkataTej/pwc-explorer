export type ThemeId = 'obsidian' | 'astral' | 'emerald' | 'paper'

export interface AppTheme {
  id: ThemeId
  name: string
  tagline: string
  isDark: boolean
  swatch: [string, string, string]
  cssVars: {
    '--bg-base': string
    '--bg-panel': string
    '--bg-card': string
    '--bg-elevated': string
    '--bg-input': string
    '--border-subtle': string
    '--border-strong': string
    '--text-primary': string
    '--text-secondary': string
    '--text-muted': string
    '--accent-primary': string
    '--accent-secondary': string
    '--accent-warm': string
    '--accent-rose': string
    '--canvas-bg': string
    '--canvas-glow-1': string
    '--canvas-glow-2': string
    '--canvas-dot': string
  }
  areaColors: Record<string, string>
  nodePalette: {
    root: string
    rootBorder: string
    area: string
    level1: string
    level2: string
    level3: string
    leaf: string
    commonMethod: string
    specificMethod: string
    labelText: string
    labelBg: string
    methodLabel: string
    edgeHierarchy: string
    edgeMethod: string
    edgeSister: string
    edgeMethodRef: string
    edgeTaskRef: string
    edgeCooccur: string
  }
  heatRamp: [string, string, string, string]
  eraColors: {
    classic: string
    deep: string
    transformer: string
    genai: string
  }
}

export const THEMES: Record<ThemeId, AppTheme> = {
  obsidian: {
    id: 'obsidian',
    name: 'Obsidian',
    tagline: 'Minimal matte charcoal & soft silver-violet graph style',
    isDark: true,
    swatch: ['#1b1b1c', '#b4b4b8', '#8b7cf6'],
    cssVars: {
      '--bg-base': '#161618',
      '--bg-panel': '#1e1e20',
      '--bg-card': '#252528',
      '--bg-elevated': '#2d2d31',
      '--bg-input': '#18181a',
      '--border-subtle': 'rgba(255, 255, 255, 0.08)',
      '--border-strong': 'rgba(255, 255, 255, 0.16)',
      '--text-primary': '#dcddde',
      '--text-secondary': '#a4a6ab',
      '--text-muted': '#72747a',
      '--accent-primary': '#8b7cf6',
      '--accent-secondary': '#7aa2f7',
      '--accent-warm': '#d9a05b',
      '--accent-rose': '#e06c75',
      '--canvas-bg': '#19191a',
      '--canvas-glow-1': 'transparent',
      '--canvas-glow-2': 'transparent',
      '--canvas-dot': 'transparent',
    },
    areaColors: {
      Vision: '#7aa2f7',
      General: '#a78bfa',
      Language: '#73daca',
      Audio: '#e0af68',
      Video: '#bb9af7',
      Other: '#9aa5ce',
    },
    nodePalette: {
      root: '#d4d4d8',
      rootBorder: '#8b7cf6',
      area: '#b4b6bc',
      level1: '#9d9fa6',
      level2: '#d9a05b',
      level3: '#73daca',
      leaf: '#b4b6bc',
      commonMethod: '#e06c75',
      specificMethod: '#c792ea',
      labelText: '#b8b9be',
      labelBg: '#19191a',
      methodLabel: '#e2a0a6',
      edgeHierarchy: 'rgba(150, 152, 160, 0.28)',
      edgeMethod: 'rgba(224, 108, 117, 0.28)',
      edgeSister: 'rgba(115, 218, 202, 0.25)',
      edgeMethodRef: 'rgba(217, 160, 91, 0.34)',
      edgeTaskRef: 'rgba(122, 162, 247, 0.28)',
      edgeCooccur: 'rgba(139, 124, 246, 0.30)',
    },
    heatRamp: ['#34324a', '#5e4b8b', '#b55b7a', '#e0a458'],
    eraColors: {
      classic: '#6c7086',
      deep: '#7aa2f7',
      transformer: '#8b7cf6',
      genai: '#e06c75',
    },
  },

  astral: {
    id: 'astral',
    name: 'Midnight Indigo',
    tagline: 'Deep indigo-obsidian & bioluminescent prism accents',
    isDark: true,
    swatch: ['#070913', '#22d3ee', '#a78bfa'],
    cssVars: {
      '--bg-base': '#060812',
      '--bg-panel': '#0b0f1f',
      '--bg-card': '#10162b',
      '--bg-elevated': '#161e38',
      '--bg-input': '#080b18',
      '--border-subtle': 'rgba(139, 159, 224, 0.16)',
      '--border-strong': 'rgba(139, 159, 224, 0.30)',
      '--text-primary': '#f1f5ff',
      '--text-secondary': '#b9c6e8',
      '--text-muted': '#7a8ab8',
      '--accent-primary': '#22d3ee',
      '--accent-secondary': '#a78bfa',
      '--accent-warm': '#fbbf24',
      '--accent-rose': '#ff5c8a',
      '--canvas-bg': '#060812',
      '--canvas-glow-1': 'rgba(99, 102, 241, 0.10)',
      '--canvas-glow-2': 'rgba(34, 211, 238, 0.07)',
      '--canvas-dot': 'rgba(139, 159, 224, 0.08)',
    },
    areaColors: {
      Vision: '#22d3ee',
      General: '#a78bfa',
      Language: '#2dd4bf',
      Audio: '#fb923c',
      Video: '#f472b6',
      Other: '#fbbf24',
    },
    nodePalette: {
      root: '#ffffff',
      rootBorder: '#22d3ee',
      area: '#38bdf8',
      level1: '#a78bfa',
      level2: '#fb923c',
      level3: '#fbbf24',
      leaf: '#2dd4bf',
      commonMethod: '#ff5c8a',
      specificMethod: '#fda4af',
      labelText: '#dbe6ff',
      labelBg: '#060812',
      methodLabel: '#ff9ebb',
      edgeHierarchy: 'rgba(139, 159, 224, 0.32)',
      edgeMethod: 'rgba(255, 92, 138, 0.30)',
      edgeSister: 'rgba(45, 212, 191, 0.28)',
      edgeMethodRef: 'rgba(251, 191, 36, 0.36)',
      edgeTaskRef: 'rgba(34, 211, 238, 0.32)',
      edgeCooccur: 'rgba(167, 139, 250, 0.34)',
    },
    heatRamp: ['#3b2a6d', '#9d2b6b', '#ef476f', '#ffb703'],
    eraColors: {
      classic: '#6366f1',
      deep: '#22d3ee',
      transformer: '#c084fc',
      genai: '#ff5c8a',
    },
  },

  emerald: {
    id: 'emerald',
    name: 'Bio-Lab Jade',
    tagline: 'Deep obsidian forest with phosphor jade & solar lime',
    isDark: true,
    swatch: ['#06100d', '#34d399', '#a3e635'],
    cssVars: {
      '--bg-base': '#050c0a',
      '--bg-panel': '#091511',
      '--bg-card': '#0e1f19',
      '--bg-elevated': '#142a22',
      '--bg-input': '#060f0c',
      '--border-subtle': 'rgba(110, 231, 183, 0.16)',
      '--border-strong': 'rgba(110, 231, 183, 0.30)',
      '--text-primary': '#ecfdf5',
      '--text-secondary': '#a7f3d0',
      '--text-muted': '#5ea88d',
      '--accent-primary': '#34d399',
      '--accent-secondary': '#a3e635',
      '--accent-warm': '#facc15',
      '--accent-rose': '#fb7185',
      '--canvas-bg': '#050c0a',
      '--canvas-glow-1': 'rgba(16, 185, 129, 0.08)',
      '--canvas-glow-2': 'transparent',
      '--canvas-dot': 'rgba(110, 231, 183, 0.08)',
    },
    areaColors: {
      Vision: '#2dd4bf',
      General: '#a3e635',
      Language: '#38bdf8',
      Audio: '#facc15',
      Video: '#fb923c',
      Other: '#c084fc',
    },
    nodePalette: {
      root: '#ecfdf5',
      rootBorder: '#34d399',
      area: '#34d399',
      level1: '#a3e635',
      level2: '#facc15',
      level3: '#fb923c',
      leaf: '#2dd4bf',
      commonMethod: '#fb7185',
      specificMethod: '#fda4af',
      labelText: '#d1fae5',
      labelBg: '#050c0a',
      methodLabel: '#fda4af',
      edgeHierarchy: 'rgba(110, 231, 183, 0.30)',
      edgeMethod: 'rgba(251, 113, 133, 0.28)',
      edgeSister: 'rgba(56, 189, 248, 0.28)',
      edgeMethodRef: 'rgba(250, 204, 21, 0.36)',
      edgeTaskRef: 'rgba(163, 230, 53, 0.32)',
      edgeCooccur: 'rgba(45, 212, 191, 0.32)',
    },
    heatRamp: ['#0f4c42', '#0d9488', '#84cc16', '#facc15'],
    eraColors: {
      classic: '#06b6d4',
      deep: '#10b981',
      transformer: '#a3e635',
      genai: '#facc15',
    },
  },

  paper: {
    id: 'paper',
    name: 'Obsidian Light',
    tagline: 'Editorial warm alabaster & crisp ink with violet-cobalt',
    isDark: false,
    swatch: ['#f5f2eb', '#6d28d9', '#dc2626'],
    cssVars: {
      '--bg-base': '#f5f2eb',
      '--bg-panel': '#fbf9f5',
      '--bg-card': '#ffffff',
      '--bg-elevated': '#efeae0',
      '--bg-input': '#f2ede3',
      '--border-subtle': 'rgba(28, 36, 56, 0.12)',
      '--border-strong': 'rgba(28, 36, 56, 0.24)',
      '--text-primary': '#1b1d24',
      '--text-secondary': '#404554',
      '--text-muted': '#6b7280',
      '--accent-primary': '#6d28d9',
      '--accent-secondary': '#1d4ed8',
      '--accent-warm': '#d97706',
      '--accent-rose': '#e11d48',
      '--canvas-bg': '#f6f4ef',
      '--canvas-glow-1': 'transparent',
      '--canvas-glow-2': 'transparent',
      '--canvas-dot': 'transparent',
    },
    areaColors: {
      Vision: '#0284c7',
      General: '#7c3aed',
      Language: '#059669',
      Audio: '#d97706',
      Video: '#db2777',
      Other: '#475569',
    },
    nodePalette: {
      root: '#2b2d36',
      rootBorder: '#6d28d9',
      area: '#525666',
      level1: '#64697a',
      level2: '#d97706',
      level3: '#059669',
      leaf: '#525666',
      commonMethod: '#e11d48',
      specificMethod: '#fb7185',
      labelText: '#2c303a',
      labelBg: '#f6f4ef',
      methodLabel: '#be123c',
      edgeHierarchy: 'rgba(51, 65, 85, 0.24)',
      edgeMethod: 'rgba(225, 29, 72, 0.24)',
      edgeSister: 'rgba(5, 150, 105, 0.24)',
      edgeMethodRef: 'rgba(217, 119, 6, 0.34)',
      edgeTaskRef: 'rgba(2, 132, 199, 0.28)',
      edgeCooccur: 'rgba(124, 58, 237, 0.28)',
    },
    heatRamp: ['#dbeafe', '#6366f1', '#e11d48', '#d97706'],
    eraColors: {
      classic: '#475569',
      deep: '#0284c7',
      transformer: '#7c3aed',
      genai: '#e11d48',
    },
  },
}

const STORAGE_KEY = 'pwc_explorer_theme'

export function loadSavedThemeId(): ThemeId {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === 'obsidian' || raw === 'astral' || raw === 'emerald' || raw === 'paper') {
      return raw
    }
  } catch {
    // ignore storage restriction
  }
  return 'obsidian'
}

export function applyThemeToDocument(theme: AppTheme): void {
  const root = document.documentElement
  root.classList.toggle('dark', theme.isDark)
  root.style.colorScheme = theme.isDark ? 'dark' : 'light'
  for (const [key, val] of Object.entries(theme.cssVars)) {
    root.style.setProperty(key, val)
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, theme.id)
  } catch {
    // ignore storage restriction
  }
}

export function getHeatCellStyle(count: number, maxCount: number, theme: AppTheme) {
  if (count <= 0) {
    return {
      backgroundColor: theme.isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.04)',
      color: 'transparent',
      borderColor: 'transparent',
    }
  }
  const ratio = Math.min(1, Math.max(0.05, count / Math.max(1, maxCount)))
  const [c0, c1, c2, c3] = theme.heatRamp
  const bg = ratio < 0.28 ? c0 : ratio < 0.55 ? c1 : ratio < 0.8 ? c2 : c3
  const textColor =
    theme.isDark && ratio >= 0.8
      ? '#161618'
      : !theme.isDark && ratio < 0.32
        ? '#1e293b'
        : '#ffffff'
  return {
    backgroundColor: bg,
    color: textColor,
    boxShadow: ratio >= 0.72 ? `0 0 10px ${bg}44` : undefined,
  }
}

export function getEraColor(year: number, theme: AppTheme): string {
  if (year < 2012) return theme.eraColors.classic
  if (year < 2017) return theme.eraColors.deep
  if (year < 2022) return theme.eraColors.transformer
  return theme.eraColors.genai
}
