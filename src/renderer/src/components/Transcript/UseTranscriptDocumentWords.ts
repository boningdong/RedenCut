import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { seekFromTranscript } from '../../actions/PlaybackActions'
import { indexTranscriptPlayback } from '../../domain/TranscriptPlaybackIndex'
import { transcriptWordKey, type TranscriptOccurrence } from '../../domain/transcriptProjection'
import { useTranslation } from '../../i18n/useTranslation'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import { transcriptWordHint } from './CanonicalTranscriptUnit'

function setPlaying(element: HTMLSpanElement, playing: boolean) {
  element.dataset.playing = String(playing)
  element.dataset.current = String(playing)
}

function eventWord(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLSpanElement>('span[data-word-key]') : null
}

/** Text node identity is stable; delegated interactions use the current occurrence snapshot. */
export function useTranscriptDocumentWords(
  units: TranscriptOccurrence[],
  byKey: ReadonlyMap<string, TranscriptOccurrence>,
) {
  const { t } = useTranslation()
  const nodes = useRef(new Map<string, HTMLSpanElement>())
  const playingKeys = useRef(new Set<string>())
  const hovered = useRef<HTMLSpanElement | null>(null)
  const playback = useMemo(() => indexTranscriptPlayback(units), [units])

  const bind = useCallback((key: string, element: HTMLSpanElement | null) => {
    if (element) {
      nodes.current.set(key, element)
      if (playingKeys.current.has(key)) setPlaying(element, true)
    } else {
      if (hovered.current === nodes.current.get(key)) hovered.current = null
      nodes.current.delete(key)
    }
  }, [])

  useLayoutEffect(() => {
    const update = (time: number) => {
      const next = new Set<string>()
      for (const unit of playback.activeAt(time)) next.add(transcriptWordKey(unit))
      for (const key of playingKeys.current) {
        const node = nodes.current.get(key)
        if (node && !next.has(key)) setPlaying(node, false)
      }
      for (const key of next) {
        const node = nodes.current.get(key)
        if (node && node.dataset.playing !== 'true') setPlaying(node, true)
      }
      playingKeys.current = next
    }
    update(usePlaybackStore.getState().currentTime)
    return usePlaybackStore.subscribe((state, previous) => {
      if (state.currentTime !== previous.currentTime) update(state.currentTime)
    })
  }, [playback])

  const showHint = useCallback(
    (node: HTMLSpanElement) => {
      const occurrence = byKey.get(node.dataset.wordKey ?? '')
      if (!occurrence) return
      node.title = transcriptWordHint(occurrence, t)
      if (occurrence.outputStart !== null && occurrence.outputEnd !== null) {
        node.dataset.outputStart = String(occurrence.outputStart)
        node.dataset.outputEnd = String(occurrence.outputEnd)
      } else {
        delete node.dataset.outputStart
        delete node.dataset.outputEnd
      }
    },
    [byKey, t],
  )
  useLayoutEffect(() => {
    if (hovered.current) showHint(hovered.current)
  }, [showHint])

  return {
    elements: nodes,
    playback,
    bind,
    events: {
      onClick(event: React.MouseEvent) {
        const key = eventWord(event.target)?.dataset.wordKey
        const occurrence = key === undefined ? undefined : byKey.get(key)
        if (
          occurrence?.unit.kind === 'speech' &&
          occurrence.outputStart !== null &&
          window.getSelection()?.isCollapsed
        ) {
          seekFromTranscript(occurrence.outputStart)
        }
      },
      onPointerOver(event: React.PointerEvent) {
        const node = eventWord(event.target)
        if (!node || node === hovered.current) return
        hovered.current = node
        showHint(node)
      },
      onPointerOut(event: React.PointerEvent) {
        const node = hovered.current
        if (!node || eventWord(event.relatedTarget) === node) return
        // Timed tooltips are populated on hover; leave static editing hints in place.
        if (node.dataset.acousticEditable === 'true' && node.dataset.redaction !== 'partial')
          node.removeAttribute('title')
        delete node.dataset.outputStart
        delete node.dataset.outputEnd
        hovered.current = null
      },
    },
  }
}
