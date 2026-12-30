export type ScalpThemeId = 'vega' | 'oled' | 'emerald' | 'slate' | 'ice' | 'indigo' | 'daylight'

export interface ScalpChartPalette {
  id: ScalpThemeId
  name: string
  hint: string
  background: string
  grid: string
  axisText: string
  axisLine: string
  paneSeparator: string
  crosshair: string
  crosshairLabelBackground: string
  upColor: string
  downColor: string
}

export const SCALP_THEME_STORAGE_KEY = 'scalping.chartTheme'

export const SCALP_THEMES: readonly ScalpChartPalette[] = [
  {
    id: 'vega',
    name: 'VegaScalp',
    hint: 'Deep navy · Electric blue & cyan',
    background: '#0A0E14',
    grid: '#1C2026',
    axisText: '#86948A',
    axisLine: '#2D3137',
    paneSeparator: '#2D3137',
    crosshair: '#86948A',
    crosshairLabelBackground: '#1C2026',
    upColor: '#0D8AFD',
    downColor: '#00BCD4',
  },
  {
    id: 'oled',
    name: 'OLED Black',
    hint: 'True #000 black · Aqua & coral',
    background: '#000000',
    grid: '#161B22',
    axisText: '#CBD5E1',
    axisLine: '#262C36',
    paneSeparator: '#262C36',
    crosshair: '#94A3B8',
    crosshairLabelBackground: '#161B22',
    upColor: '#22D3EE',
    downColor: '#FB7185',
  },
  {
    id: 'emerald',
    name: 'Obsidian Emerald',
    hint: 'Charcoal · Classic emerald & rose',
    background: '#0B0F15',
    grid: '#1A2029',
    axisText: '#94A3B8',
    axisLine: '#2A313D',
    paneSeparator: '#2A313D',
    crosshair: '#94A3B8',
    crosshairLabelBackground: '#1A2029',
    upColor: '#10B981',
    downColor: '#F43F5E',
  },
  {
    id: 'slate',
    name: 'TV Slate',
    hint: 'Neutral slate · Teal & soft red',
    background: '#131722',
    grid: '#1E222D',
    axisText: '#9598A1',
    axisLine: '#2A2E39',
    paneSeparator: '#2A2E39',
    crosshair: '#9598A1',
    crosshairLabelBackground: '#1E222D',
    upColor: '#26A69A',
    downColor: '#EF5350',
  },
  {
    id: 'ice',
    name: 'Ice & Ember',
    hint: 'High-contrast sky ice & orange',
    background: '#090D12',
    grid: '#171D26',
    axisText: '#94A3B8',
    axisLine: '#27303F',
    paneSeparator: '#27303F',
    crosshair: '#94A3B8',
    crosshairLabelBackground: '#171D26',
    upColor: '#38BDF8',
    downColor: '#F97316',
  },
  {
    id: 'indigo',
    name: 'Midnight Indigo',
    hint: 'Low glare · Mint & violet',
    background: '#0F1117',
    grid: '#1C202B',
    axisText: '#9CA3AF',
    axisLine: '#2B3040',
    paneSeparator: '#2B3040',
    crosshair: '#9CA3AF',
    crosshairLabelBackground: '#1C202B',
    upColor: '#34D399',
    downColor: '#A78BFA',
  },
  {
    id: 'daylight',
    name: 'Daylight',
    hint: 'Bright plot · High contrast',
    background: '#f3f6fc',
    grid: '#dfe6ef',
    axisText: '#243447',
    axisLine: '#c7d0e4',
    paneSeparator: '#c7d0e4',
    crosshair: '#39445d',
    crosshairLabelBackground: '#193350',
    upColor: '#047b68',
    downColor: '#bb334c',
  },
] as const

export function getScalpTheme(id?: ScalpThemeId | string | null): ScalpChartPalette {
  return SCALP_THEMES.find((t) => t.id === id) ?? SCALP_THEMES[0]
}

export function loadScalpThemeId(): ScalpThemeId {
  try {
    const raw = localStorage.getItem(SCALP_THEME_STORAGE_KEY)
    if (raw && SCALP_THEMES.some((t) => t.id === raw)) return raw as ScalpThemeId
  } catch {
    // ignore storage failures
  }
  return 'vega'
}

export function saveScalpThemeId(id: ScalpThemeId): void {
  try {
    localStorage.setItem(SCALP_THEME_STORAGE_KEY, id)
  } catch {
    // ignore storage failures
  }
}
