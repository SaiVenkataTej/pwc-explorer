import { describe, expect, it } from 'vitest'
import { THEMES, getEraColor, getHeatCellStyle } from './themes'

describe('theme palette & heatmap utilities', () => {
  it('defines all four complete curated themes with Obsidian as default', () => {
    expect(Object.keys(THEMES)).toEqual(['obsidian', 'astral', 'emerald', 'paper'])
    expect(THEMES.paper.isDark).toBe(false)
    expect(THEMES.obsidian.isDark).toBe(true)
  })

  it('produces perceptual multi-stop colors across heat intensity values', () => {
    const t = THEMES.obsidian
    const zero = getHeatCellStyle(0, 30, t)
    const low = getHeatCellStyle(2, 30, t)
    const peak = getHeatCellStyle(30, 30, t)
    expect(zero.color).toBe('transparent')
    expect(low.backgroundColor).toBe(t.heatRamp[0])
    expect(peak.backgroundColor).toBe(t.heatRamp[3])
  })

  it('assigns distinct era colors chronologically', () => {
    const t = THEMES.obsidian
    expect(getEraColor(1995, t)).toBe(t.eraColors.classic)
    expect(getEraColor(2015, t)).toBe(t.eraColors.deep)
    expect(getEraColor(2019, t)).toBe(t.eraColors.transformer)
    expect(getEraColor(2025, t)).toBe(t.eraColors.genai)
  })
})
