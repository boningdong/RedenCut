import { create } from 'zustand'
import { BuiltInThemes, resolveThemeTokens } from '@shared/themes/ThemePalettes'
import type { ThemeColorRole, ThemeDescriptor } from '@shared/themes/ThemeTypes'

const preferenceColors = {
  workspace: { bg: 'color-bg-primary' },
  panel: { panel: 'color-bg-secondary' },
  raised: { raised: 'color-bg-elevated' },
  border: { border: 'color-border', subtle: 'color-border-subtle' },
  'main-text': { text: 'color-text-primary' },
  'secondary-text': { secondary: 'color-text-secondary', muted: 'color-text-muted' },
  accent: {
    accent: 'color-accent',
    fill: 'color-accent-fill',
    wash: 'color-accent-clip-bg',
    'on-accent': 'color-text-on-accent',
  },
} as const

let appliedPalette: string | undefined
let paletteRevision = 0
export function applyTheme(theme: ThemeDescriptor): void {
  const palette = JSON.stringify([theme.id, theme.base, theme.colors, theme.trackColors])
  if (palette === appliedPalette) return
  const root = document.documentElement
  const tokens = resolveThemeTokens(theme)
  root.dataset.theme = theme.base
  root.style.colorScheme = theme.base
  for (const [key, value] of Object.entries(tokens)) root.style.setProperty(`--${key}`, value)
  root.toggleAttribute('data-theme-redaction', !!theme.colors.redaction)
  if (theme.colors.redaction) root.style.setProperty('--theme-redaction', theme.colors.redaction)
  else root.style.removeProperty('--theme-redaction')
  for (const [role, aliases] of Object.entries(preferenceColors)) {
    for (const [alias, token] of Object.entries(aliases)) {
      const name = `--theme-preference-${alias}`
      if (theme.colors[role as ThemeColorRole]) root.style.setProperty(name, tokens[token])
      else root.style.removeProperty(name)
    }
  }
  appliedPalette = palette
  root.dataset.themePalette = String(++paletteRevision)
}

export const useThemeStore = create<{
  theme: ThemeDescriptor
  setTheme: (theme: ThemeDescriptor) => void
}>()((set, get) => ({
  theme: BuiltInThemes[0],
  setTheme: (theme) => {
    applyTheme(theme)
    if (get().theme !== theme) set({ theme })
  },
}))
