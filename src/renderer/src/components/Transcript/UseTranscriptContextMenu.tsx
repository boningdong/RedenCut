import { useCallback, useEffect, useState, type MouseEvent } from 'react'
import { isActiveRedaction } from '@shared/ClipRedactions'
import { useTranslation } from '../../i18n/useTranslation'
import type { TranscriptOccurrence } from '../../domain/transcriptProjection'
import { useTimelineStore } from '../../stores/TimelineStore'
import { EditorContextMenu, type ContextMenuItem } from '../ui/EditorContextMenu'

export function useTranscriptContextMenu(
  units: ReadonlyMap<string, TranscriptOccurrence>,
  redact: () => (() => void) | null,
) {
  const { t } = useTranslation()
  const generation = useTimelineStore((s) => s.projectGeneration)
  const [menu, setMenu] = useState<{
    x: number
    y: number
    items: ContextMenuItem[]
    units: ReadonlyMap<string, TranscriptOccurrence>
    generation: number
  } | null>(null)
  const [copyFailed, setCopyFailed] = useState(false)
  const close = useCallback(() => setMenu(null), [])
  useEffect(
    () =>
      useTimelineStore.subscribe((state, previous) => {
        if (state.tracks !== previous.tracks) close()
      }),
    [close],
  )
  const open = (event: MouseEvent<HTMLElement>) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-word-key]')
    const key = target?.dataset.wordKey
    const occurrence = key === undefined ? undefined : units.get(key)
    const selection = window.getSelection()
    const ownsSelection =
      selection &&
      !selection.isCollapsed &&
      selection.rangeCount &&
      event.currentTarget.contains(selection.getRangeAt(0).commonAncestorContainer)
    const items: ContextMenuItem[] = []
    const tracks = useTimelineStore.getState().tracks
    const valid = () =>
      useTimelineStore.getState().tracks === tracks &&
      useTimelineStore.getState().projectGeneration === generation
    const action = ownsSelection ? redact() : null
    if (action)
      items.push({
        id: 'redact',
        icon: 'redact',
        label: t('waveform.redact'),
        action: () => {
          if (valid()) action()
        },
      })
    if (ownsSelection) {
      const text = selection.toString()
      items.push({
        id: 'copy',
        icon: 'copy',
        label: t('waveform.copyText'),
        action: () => {
          if (!navigator.clipboard?.writeText) {
            setCopyFailed(true)
            return
          }
          void navigator.clipboard.writeText(text).catch(() => setCopyFailed(true))
        },
      })
    }
    if (occurrence?.sourceStart !== null && occurrence?.sourceEnd !== null && occurrence) {
      const overlays = (occurrence.clip.redactions ?? []).filter(
        (r) =>
          isActiveRedaction(r) &&
          r.sourceStart < occurrence.sourceEnd! &&
          r.sourceEnd > occurrence.sourceStart!,
      )
      for (const overlay of overlays) {
        items.push({
          id: overlay.id,
          icon: 'trash',
          separator: items.length > 0 && overlay === overlays[0],
          label:
            overlays.length === 1
              ? t('waveform.removeRedact')
              : t('waveform.removeRedactRange', {
                  start: (
                    occurrence.clip.outputStart +
                    Math.max(overlay.sourceStart, occurrence.clip.sourceStart) -
                    occurrence.clip.sourceStart
                  ).toFixed(2),
                  end: (
                    occurrence.clip.outputStart +
                    Math.min(overlay.sourceEnd, occurrence.clip.sourceEnd) -
                    occurrence.clip.sourceStart
                  ).toFixed(2),
                }),
          action: () => {
            if (valid())
              useTimelineStore
                .getState()
                .removeRedaction(occurrence.replacement?.clip.id ?? occurrence.clip.id, overlay.id)
          },
        })
      }
    }
    if (!items.length) return
    event.preventDefault()
    event.stopPropagation()
    setCopyFailed(false)
    setMenu({ x: event.clientX, y: event.clientY, items, units, generation })
  }
  return {
    open,
    menu:
      menu && menu.units === units && menu.generation === generation ? (
        <EditorContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={close} />
      ) : null,
    error: copyFailed ? <div role="status">{t('waveform.copyTextFailed')}</div> : null,
  }
}
