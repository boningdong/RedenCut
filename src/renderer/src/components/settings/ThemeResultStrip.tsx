import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ThemeContrastWarning, ThemeIssue } from '@shared/themes/ThemeTypes'
import { useThemeResultStore } from '../../stores/ThemeResultStore'
import { useTranslation } from '../../i18n/useTranslation'
import { Icon } from '../ui/Icon'

export function ThemeResultStrip({
  refreshButton,
}: {
  refreshButton: RefObject<HTMLButtonElement | null>
}) {
  const result = useThemeResultStore((state) => state.result)
  const shell = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const focusedResult = useRef<number | undefined>(undefined)
  const resize = useRef<() => void>(() => {})

  useLayoutEffect(() => {
    const outer = shell.current!
    const content = body.current!
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let height = 0
    let animation: Animation | undefined
    const stop = () => {
      animation?.cancel()
      animation = undefined
      delete outer.dataset.animating
    }
    const measure = () => {
      const next = content.getBoundingClientRect().height
      if (next === height) return
      const from = animation ? outer.getBoundingClientRect().height : height
      height = next
      stop()
      if (reducedMotion?.matches || from === next || !outer.animate) return
      outer.dataset.animating = 'true'
      const current = outer.animate([{ height: `${from}px` }, { height: `${next}px` }], {
        duration: 180,
        easing: 'cubic-bezier(.2,.75,.25,1)',
      })
      animation = current
      current.addEventListener('finish', () => {
        if (animation === current) stop()
      })
    }
    resize.current = measure
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(content)
    const onPreference = () => {
      if (reducedMotion?.matches) stop()
    }
    reducedMotion?.addEventListener('change', onPreference)
    return () => {
      resize.current = () => {}
      observer?.disconnect()
      reducedMotion?.removeEventListener('change', onPreference)
      stop()
    }
  }, [])

  useLayoutEffect(() => {
    if (focusedResult.current !== undefined && focusedResult.current !== result?.key) {
      focusedResult.current = undefined
      refreshButton.current?.focus({ preventScroll: true })
    }
    resize.current()
  })
  useEffect(() => {
    const clearFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !shell.current?.contains(event.target))
        focusedResult.current = undefined
    }
    document.addEventListener('focusin', clearFocus)
    return () => document.removeEventListener('focusin', clearFocus)
  }, [])

  return (
    <div
      ref={shell}
      className="theme-result-shell"
      onFocusCapture={() => {
        focusedResult.current = result?.key
      }}
    >
      <div ref={body} className="theme-result-body">
        {result && <ThemeResult key={result.key} message={result.message} />}
      </div>
    </div>
  )
}

function ThemeResult({
  message,
}: {
  message: NonNullable<ReturnType<typeof useThemeResultStore.getState>['result']>['message']
}) {
  const { t, locale } = useTranslation()
  const detailsId = useId()
  const [expanded, setExpanded] = useState(false)
  const formatIssue = ({ filename, reason, detail }: ThemeIssue) =>
    t('settings.themeFiles.fileIssue', {
      filename,
      reason: t(`settings.themeFiles.reasons.${reason}`, { detail: detail ?? '' }),
    })
  const formatWarning = ({
    filename,
    foreground,
    background,
    trackSlot,
    ratio,
  }: ThemeContrastWarning) =>
    t('settings.themeFiles.contrast', {
      filename,
      foreground:
        foreground === 'track'
          ? t('settings.themeFiles.trackSlot', { slot: trackSlot ?? 0 })
          : t(`settings.themeFiles.roles.${foreground}`),
      background: t(`settings.themeFiles.roles.${background}`),
      ratio: new Intl.NumberFormat(locale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(ratio),
    })

  if (!('id' in message))
    return <ResultBody warning title={t(`settings.themeFiles.${message.kind}`)} />
  const { kind, installed = 0, skipped = 0, issues, warnings, scanFailed, fallback } = message
  const warning =
    scanFailed ||
    !!fallback ||
    !!issues.length ||
    !!warnings.length ||
    (kind === 'install' && !installed)
  const [firstIssue, ...otherIssues] = issues
  const [firstWarning, ...otherWarnings] = warnings
  const title =
    kind === 'install'
      ? installed > 0
        ? skipped
          ? t('settings.themeFiles.mixed', { installed, skipped })
          : t('settings.themeFiles.installed', { count: installed })
        : t('settings.themeFiles.installFailed')
      : scanFailed
        ? t('settings.themeFiles.refreshFailed')
        : kind === 'startup'
          ? t('settings.themeFiles.catalogNotice')
          : t('settings.themeFiles.refreshed')
  const detail = firstIssue
    ? formatIssue(firstIssue)
    : firstWarning
      ? formatWarning(firstWarning)
      : undefined
  const details = [
    ...otherIssues.map(formatIssue),
    ...(firstIssue ? warnings : otherWarnings).map(formatWarning),
  ]
  const fallbackText =
    fallback &&
    t(`settings.themeFiles.${fallback.reason}`, {
      id: fallback.id,
      base: t(`settings.${fallback.base}`),
    })
  return (
    <ResultBody
      warning={warning}
      title={title}
      detail={detail}
      fallback={fallbackText}
      saveFailed={fallback?.saveFailed ? t('errors.savePreferences') : undefined}
    >
      {details.length > 0 && (
        <>
          <button
            type="button"
            className="theme-result-toggle"
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={() => setExpanded(!expanded)}
          >
            {t(`settings.themeFiles.${expanded ? 'hideDetails' : 'showDetails'}`)}
          </button>
          <ul
            id={detailsId}
            className="theme-result-details"
            hidden={!expanded}
            tabIndex={expanded ? 0 : undefined}
          >
            {details.map((text, index) => (
              <li key={`${index}-${text}`}>{text}</li>
            ))}
          </ul>
        </>
      )}
    </ResultBody>
  )
}

function ResultBody({
  warning,
  title,
  detail,
  fallback,
  saveFailed,
  children,
}: {
  warning: boolean
  title: string
  detail?: string
  fallback?: string
  saveFailed?: string
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  const dismiss = useThemeResultStore((state) => state.dismiss)
  return (
    <section className="theme-result" data-warning={warning}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d={warning ? 'M10 3 18 17H2L10 3Zm0 5v4m0 2.5v.2' : 'm4 10 4 4 8-8'} />
      </svg>
      <div className="theme-result-content">
        <div role="status">
          <strong>{title}</strong>
          {detail && <p>{detail}</p>}
          {fallback && <p>{fallback}</p>}
          {saveFailed && <p>{saveFailed}</p>}
        </div>
        {children}
      </div>
      <button
        type="button"
        className="theme-result-dismiss"
        aria-label={t('settings.themeFiles.dismiss')}
        onClick={dismiss}
      >
        <Icon name="close" size={14} />
      </button>
    </section>
  )
}
