import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { transcriptWordKey, type TranscriptOccurrence } from '../../domain/transcriptProjection'
import type { indexTranscriptPlayback } from '../../domain/TranscriptPlaybackIndex'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import { useTranscriptStore } from '../../stores/transcript.store'

/** Owns viewport movement only; playback and transcript selection remain independent. */
export function useTranscriptPlaybackFollow(
  index: ReturnType<typeof indexTranscriptPlayback>,
  byKey: ReadonlyMap<string, TranscriptOccurrence>,
  container: RefObject<HTMLDivElement | null>,
  elements: RefObject<Map<string, HTMLSpanElement>>,
  displayMode: string,
) {
  const targetId = useRef<string | null>(null)
  const locate = useCallback(
    (nearest = false) => {
      const time = usePlaybackStore.getState().currentTime
      const previous = targetId.current ? byKey.get(targetId.current) : undefined
      if (
        previous &&
        !previous.muted &&
        previous.outputStart !== null &&
        previous.outputEnd !== null &&
        time >= previous.outputStart &&
        time < previous.outputEnd
      )
        return targetId.current
      for (const unit of index.activeAt(time)) return transcriptWordKey(unit)
      if (!nearest) return null
      // A one-shot jump may land between words. Measure against interval edges,
      // preserving chronological order on ties; follow still requires active speech.
      let closest: string | null = null
      let distance = Infinity
      for (const { unit, start, end } of index.entries) {
        const candidate = Math.max(start - time, time - end, 0)
        if (candidate < distance) {
          closest = transcriptWordKey(unit)
          distance = candidate
        }
      }
      return closest
    },
    [index, byKey],
  )
  const move = useCallback(
    (id: string, center: boolean) => {
      const viewport = container.current
      const element = elements.current.get(id)
      if (!viewport || !element) return false
      const bounds = viewport.getBoundingClientRect()
      const text = element.getBoundingClientRect()
      if (!bounds.height) return false
      const margin = Math.min(64, bounds.height / 4)
      if (!center && text.top >= bounds.top + margin && text.bottom <= bounds.bottom - margin)
        return true
      viewport.scrollTo({
        top: Math.max(
          0,
          viewport.scrollTop + text.top - bounds.top - (bounds.height - text.height) / 2,
        ),
        behavior:
          center && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
            ? 'smooth'
            : 'instant',
      })
      return true
    },
    [container, elements],
  )
  const jump = useCallback(() => {
    const id = locate(true)
    targetId.current = id
    return id !== null && move(id, true)
  }, [locate, move])

  useEffect(() => {
    const viewport = container.current
    if (!viewport) return
    targetId.current = null
    let lastId: string | null = null
    const follow = (force = false) => {
      if (!useTranscriptStore.getState().followPlayback) return
      const id = locate()
      targetId.current = id
      if (id && (force || id !== lastId)) move(id, false)
      lastId = id
    }
    const stop = () => useTranscriptStore.getState().setFollowPlayback(false)
    const wheel = (event: WheelEvent) => {
      if (event.deltaX || event.deltaY) stop()
    }
    const keys = (event: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) stop()
    }
    // Native scrollbar interaction must stop follow, but programmatic scroll events must not.
    let pointerDown = false
    const down = () => {
      pointerDown = true
    }
    const up = () => {
      pointerDown = false
    }
    const scroll = () => {
      if (pointerDown) stop()
    }
    const selection = () => {
      const selected = window.getSelection()
      if (
        selected &&
        !selected.isCollapsed &&
        selected.rangeCount &&
        viewport.contains(selected.getRangeAt(0).commonAncestorContainer)
      )
        stop()
    }
    const playback = usePlaybackStore.subscribe((state, previous) => {
      if (state.currentTime !== previous.currentTime) follow()
    })
    const transcript = useTranscriptStore.subscribe((state, previous) => {
      if (state.followPlayback && !previous.followPlayback) follow(true)
    })
    viewport.addEventListener('wheel', wheel, { passive: true })
    viewport.addEventListener('touchmove', stop, { passive: true })
    viewport.addEventListener('keydown', keys)
    viewport.addEventListener('pointerdown', down)
    viewport.addEventListener('scroll', scroll)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
    document.addEventListener('selectionchange', selection)
    const resize =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => follow(true)) : null
    resize?.observe(viewport)
    follow(true)
    return () => {
      playback()
      transcript()
      resize?.disconnect()
      viewport.removeEventListener('wheel', wheel)
      viewport.removeEventListener('touchmove', stop)
      viewport.removeEventListener('keydown', keys)
      viewport.removeEventListener('pointerdown', down)
      viewport.removeEventListener('scroll', scroll)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', up)
      document.removeEventListener('selectionchange', selection)
    }
  }, [container, locate, move, displayMode])
  return jump
}
