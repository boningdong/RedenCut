import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import {
  ThemeDropMaxFiles,
  ThemeFileMaxBytes,
  type DroppedThemeFile,
} from '@shared/themes/ThemeTypes'
import { BuiltInThemes } from '@shared/themes/ThemePalettes'
import type { AppPreferencesSnapshot } from '@shared/appPreferences.types'
import { useTranslation } from '../../i18n/useTranslation'
import { useLocaleStore } from '../../stores/locale.store'
import { useThemeStore } from '../../stores/theme.store'
import { Icon } from '../ui/Icon'
import { LocaleNotice } from '../LocaleNotice'
import { ThemeCard, useThemeName } from './ThemeCard'
import { ThemeResultStrip } from './ThemeResultStrip'
import { useThemeResultStore, type ThemeOperation } from '../../stores/ThemeResultStore'
import './theme-settings.css'

const bases = ['dark', 'light'] as const
const progressLabels = { refresh: 'refreshing', install: 'installing' } as const

export function CompactThemeSettings() {
  const { t } = useTranslation()
  const themeId = useLocaleStore((state) => state.themeId)
  const themeBase = useLocaleStore((state) => state.themeBase)
  const select = useLocaleStore((state) => state.setTheme)
  return (
    <div className="segmented">
      {bases.map((base) => (
        <button
          key={base}
          aria-label={t(`settings.${base}`)}
          aria-pressed={(themeBase ?? themeId) === base}
          onClick={() => void select(base)}
        >
          {t(`settings.${base}`)}
        </button>
      ))}
    </div>
  )
}

export function ThemeSettings({ heading }: { heading: ReactNode }) {
  const { t } = useTranslation()
  const themeName = useThemeName()
  const current = useThemeStore((state) => state.theme.id)
  const catalog = useLocaleStore((state) => state.themes)
  const apply = useLocaleStore((state) => state.applySnapshot)
  const select = useLocaleStore((state) => state.setTheme)
  const pane = useRef<HTMLElement>(null)
  const refreshButton = useRef<HTMLButtonElement>(null)
  const [dragging, setDragging] = useState(false)
  const [nativeHover, setNativeHover] = useState(false)
  const operation = useThemeResultStore((state) =>
    state.pendingInstalls > 0 ? 'install' : state.folderAction,
  )
  const begin = useThemeResultStore((state) => state.begin)
  const end = useThemeResultStore((state) => state.end)
  const fail = useThemeResultStore((state) => state.fail)

  useEffect(() => {
    const element = pane.current!
    const api = window.electronAPI.themeFiles
    const publishBounds = () => {
      const { left, right, top, bottom } = element.getBoundingClientRect()
      api.publishPane(element.getClientRects().length ? { left, right, top, bottom } : null)
    }
    const resize =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(publishBounds)
    resize?.observe(element)
    publishBounds()
    window.addEventListener('resize', publishBounds)
    const unsubscribe = api.onNativeHover(setNativeHover)
    const clearDrag = () => setDragging(false)
    window.addEventListener('dragend', clearDrag)
    window.addEventListener('drop', clearDrag)
    return () => {
      window.removeEventListener('resize', publishBounds)
      window.removeEventListener('dragend', clearDrag)
      window.removeEventListener('drop', clearDrag)
      resize?.disconnect()
      unsubscribe()
      api.publishPane(null)
    }
  }, [])

  async function perform(kind: ThemeOperation, run: () => Promise<AppPreferencesSnapshot | void>) {
    if (!begin(kind)) return
    try {
      const result = await run()
      if (result) apply(result)
    } catch {
      fail(`${kind}Failed`)
    } finally {
      end(kind)
    }
  }

  function hover(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }

  function drop(event: DragEvent) {
    const files = Array.from(event.dataTransfer.files)
    if (!files.length && !event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.stopPropagation()
    setDragging(false)
    if (nativeHover || !files.length) return
    if (files.length > ThemeDropMaxFiles) {
      fail('tooMany')
      return
    }
    void perform('install', async () => {
      const candidates = await Promise.all(files.map(readDroppedFile))
      return window.electronAPI.themeFiles.install(candidates)
    })
  }

  const cards = [...BuiltInThemes, ...(catalog?.custom ?? [])]
  const progress = operation && operation !== 'open' && progressLabels[operation]

  return (
    <section
      ref={pane}
      className="settings-main theme-pane"
      aria-label={t('settings.theme')}
      onDragEnter={hover}
      onDragOver={hover}
      onDragLeave={(event) => {
        const next = event.relatedTarget
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setDragging(false)
      }}
      onDrop={drop}
    >
      <header className="theme-pane-heading">
        {heading}
        <p className="secondary">{t('settings.themeHelp')}</p>
        <LocaleNotice />
      </header>
      <div className="theme-previews" tabIndex={0} aria-label={t('settings.themeFiles.previews')}>
        {bases.map((base) => (
          <section
            key={base}
            className="theme-group"
            aria-label={t(`settings.themeFiles.${base}Group`)}
          >
            <h3>{t(`settings.themeFiles.${base}Group`)}</h3>
            <div className="theme-grid">
              {cards
                .filter((card) => card.base === base)
                .map((card) => (
                  <ThemeCard
                    key={card.id}
                    theme={card}
                    name={themeName(card)}
                    active={current === card.id}
                    onSelect={select}
                  />
                ))}
            </div>
          </section>
        ))}
      </div>
      <footer className="theme-footer">
        <div className="theme-actions">
          <button
            className="recheck-action"
            aria-disabled={operation !== null}
            onClick={() => void perform('open', () => window.electronAPI.themeFiles.openFolder())}
          >
            <Icon name="folder" />
            {t('settings.themeFiles.openFolder')}
          </button>
          <button
            ref={refreshButton}
            className="recheck-action"
            aria-disabled={operation !== null}
            onClick={() => void perform('refresh', () => window.electronAPI.themeFiles.refresh())}
          >
            <Icon name="refresh" />
            {t('settings.themeFiles.refresh')}
          </button>
        </div>
        <p className="theme-install-hint">
          <Icon name="download" />
          <span>
            <strong>{t('settings.themeFiles.hintLabel')}</strong>
            {t('settings.themeFiles.hintDetail')}
          </span>
        </p>
        <div className="theme-feedback">
          {progress && (
            <p className="theme-progress" role="status">
              {t(`settings.themeFiles.${progress}`)}
            </p>
          )}
          <ThemeResultStrip refreshButton={refreshButton} />
        </div>
      </footer>
      {(dragging || nativeHover) && (
        <div className="theme-drop-overlay" role="status">
          <div>
            <Icon name="download" />
            {t('settings.themeFiles.drop')}
          </div>
        </div>
      )}
    </section>
  )
}

async function readDroppedFile(file: File): Promise<DroppedThemeFile> {
  const name = file.name
  if (file.size > ThemeFileMaxBytes) return { name, failure: 'size' }
  try {
    return { name, bytes: new Uint8Array(await file.arrayBuffer()) }
  } catch {
    return { name, failure: 'unreadable' }
  }
}
