import { useId, type CSSProperties } from 'react'
import { previewThemeColors } from '@shared/themes/ThemePalettes'
import type { ThemeDescriptor } from '@shared/themes/ThemeTypes'
import { useTranslation } from '../../i18n/useTranslation'

export function useThemeName() {
  const { t } = useTranslation()
  return (theme: ThemeDescriptor) =>
    theme.id === 'dark' || theme.id === 'light' ? t(`settings.${theme.id}`) : theme.name
}

export function ThemeCard({
  theme,
  name,
  active,
  onSelect,
}: {
  theme: ThemeDescriptor
  name: string
  active: boolean
  onSelect: (id: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const sourceId = useId()
  const preview = Object.fromEntries(
    Object.entries(previewThemeColors(theme)).map(([role, value]) => [`--preview-${role}`, value]),
  ) as CSSProperties
  return (
    <button
      className="theme-card"
      type="button"
      aria-pressed={active}
      aria-label={name}
      aria-describedby={sourceId}
      onClick={() => void onSelect(theme.id)}
    >
      <span className="theme-thumbnail" style={preview} aria-hidden="true">
        <span className="theme-mini-toolbar">
          <i />
        </span>
        <span className="theme-mini-transcript">
          <i />
          <i />
        </span>
        <span className="theme-mini-timeline">
          <svg viewBox="0 0 96 20" preserveAspectRatio="none">
            <path d="M3 7v6 M7 4v12 M11 8v4 M15 5v10 M19 2v16 M23 6v8 M27 8v4 M31 5v10 M35 6v8 M39 3v14 M43 6v8 M47 8v4 M51 8v4 M55 5v10 M59 3v14 M63 7v6 M67 5v10 M71 1v18 M75 6v8 M79 8v4 M83 4v12 M87 6v8 M91 8v4" />
          </svg>
          <b />
        </span>
      </span>
      <span className="theme-card-label">
        <span>{name}</span>
        {active && (
          <span className="theme-active-label" aria-hidden="true">
            ✓ {t('settings.themeFiles.active')}
          </span>
        )}
      </span>
      <span id={sourceId} className="theme-source">
        {t(`settings.themeFiles.${theme.source}`)}
      </span>
    </button>
  )
}
