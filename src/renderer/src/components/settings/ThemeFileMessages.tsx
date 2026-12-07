import type { ThemeCatalogSnapshot } from '@shared/themes/ThemeTypes'
import { useTranslation } from '../../i18n/useTranslation'

export function ThemeFileMessages({ catalog }: { catalog?: ThemeCatalogSnapshot }) {
  const { t } = useTranslation()
  if (!catalog) return null
  const issues = [...catalog.issues, ...(catalog.install?.issues ?? [])]
  if (!issues.length && !catalog.warnings.length) return null
  return (
    <ul className="theme-messages" aria-label={t('settings.themeFiles.details')}>
      {issues.map(({ filename, reason, detail }, index) => (
        <li key={`${filename}-${reason}-${index}`}>
          {t('settings.themeFiles.fileIssue', {
            filename,
            reason: t(`settings.themeFiles.reasons.${reason}`, { detail: detail ?? '' }),
          })}
        </li>
      ))}
      {catalog.warnings.map(({ filename, foreground, background, ratio }) => (
        <li key={`${filename}-${foreground}-${background}`}>
          {t('settings.themeFiles.contrast', {
            filename,
            foreground: t(`settings.themeFiles.roles.${foreground}`),
            background: t(`settings.themeFiles.roles.${background}`),
            ratio: ratio.toFixed(2),
          })}
        </li>
      ))}
    </ul>
  )
}
