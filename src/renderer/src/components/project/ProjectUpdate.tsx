import { useEffect, useRef, useState } from 'react'
import type { UpdateSnapshot, UpdateAction } from '@shared/UpdateTypes'
import { useTranslation } from '../../i18n/useTranslation'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import './project-update.css'

export function ProjectUpdate({ blocked }: { blocked: boolean }) {
  const { t, locale } = useTranslation()
  const [state, setState] = useState<UpdateSnapshot | null>(null)
  const panel = useRef<HTMLElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const api = window.electronAPI.updates
  useEffect(() => {
    if (!api) return
    const accept = (next: UpdateSnapshot | null) =>
      setState((old) => (next && (!old || next.revision > old.revision) ? next : old))
    const unsubscribe = api.onChange(accept)
    void api.read().then(accept)
    return unsubscribe
  }, [api])
  const version = state?.target?.version
  const notice = !blocked && state?.notice
  useEffect(() => {
    if (!notice) return
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !button.current?.contains(event.target)
      )
        void api?.action('dismiss', version)
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.isComposing ||
        event.defaultPrevented ||
        document.querySelector('dialog[open], [role="dialog"], [role="menu"]')
      )
        return
      event.preventDefault()
      event.stopPropagation()
      if (panel.current?.contains(document.activeElement)) button.current?.focus()
      void api?.action('dismiss', version)
    }
    document.addEventListener('pointerdown', outside)
    // Window capture cancels active gestures first; editor shortcuts run in document bubble.
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [api, notice, version])
  if (!state || !api) return null
  const { phase, progress, target, current } = state
  const ready = phase === 'ready'
  const downloading = phase === 'downloading'
  const highlights = target?.highlights[locale].length
    ? target.highlights[locale]
    : target?.highlights.en
  const act = (action: UpdateAction) => void api.action(action, version)
  const primary = () => act(ready ? 'restart' : 'download')
  const details = notice === 'details' || notice === 'downloadFailed'
  const label = ready
    ? t('updates.restart')
    : downloading
      ? t('updates.downloading', { progress })
      : t('updates.update')
  return (
    <>
      {target && (
        <Button
          ref={button}
          size="sm"
          className="update-button"
          disabled={downloading || blocked}
          onClick={primary}
          aria-live="polite"
        >
          <Icon name={ready ? 'refresh' : 'download'} size={14} />
          {label}
        </Button>
      )}
      {notice && (
        <section ref={panel} className="update-notice" aria-labelledby="update-title">
          <h2 id="update-title" role="status">
            {notice === 'details'
              ? t(
                  ready ? 'updates.ready' : downloading ? 'updates.progress' : 'updates.available',
                  { version: version ?? '' },
                )
              : t(`updates.${notice}`)}
          </h2>
          {notice === 'current' && <p>{t('updates.currentDetail', { current })}</p>}
          {details && target && (
            <>
              <p>
                {ready
                  ? t('updates.readyDetail')
                  : downloading
                    ? t('updates.progressDetail', { progress })
                    : t('updates.detail', { current })}
              </p>
              {downloading ? (
                <progress value={progress} max={100} aria-label={label} />
              ) : (
                <div className="update-notes">
                  {!!highlights?.length && (
                    <>
                      <strong>{t('updates.highlights')}</strong>
                      <ul>
                        {highlights.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  <button className="update-link" onClick={() => act('notes')}>
                    {t('updates.notes')}
                  </button>
                </div>
              )}
            </>
          )}
          <footer>
            <Button
              size="sm"
              onClick={() => {
                act('dismiss')
                button.current?.focus()
              }}
            >
              {t(details ? 'updates.later' : 'common.close')}
            </Button>
            {details && !downloading && (
              <Button size="sm" variant="primary" onClick={primary}>
                {t(ready ? 'updates.restart' : 'updates.now')}
              </Button>
            )}
          </footer>
        </section>
      )}
    </>
  )
}
