import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'
import {
  audioDropStartRanges,
  audioDropTrack,
  canPlaceAudioDrop,
  type AudioDropPlacement,
} from '@shared/AudioDropPlacement'
import type { AudioDropGesture, AudioDropPoint, AudioDropRegions } from '@shared/AudioDropTypes'
import type { Track } from '@shared/ProjectTypes'
import { useTimelineStore } from '../../stores/TimelineStore'

type AudioDrag = Extract<AudioDropGesture, { point: AudioDropPoint }>
export type WaveformAudioDrop = AudioDrag & { placement: AudioDropPlacement }

interface DropPreview extends WaveformAudioDrop {
  valid: boolean
}

function contains(rect: DOMRect, point: AudioDropPoint): boolean {
  return (
    point.x >= rect.left && point.x < rect.right && point.y >= rect.top && point.y < rect.bottom
  )
}

export function useAudioDrop({
  body,
  viewport,
  newTrack,
  pxPerSec,
  tracks,
  projectGeneration,
  disabled,
  onDrop,
}: {
  body: RefObject<HTMLDivElement | null>
  viewport: RefObject<HTMLDivElement | null>
  newTrack: RefObject<HTMLDivElement | null>
  pxPerSec: number
  tracks: Track[]
  projectGeneration: number
  disabled: boolean
  onDrop: ((drop: WaveformAudioDrop) => Promise<boolean>) | undefined
}) {
  const [preview, setPreview] = useState<DropPreview>()
  const active = useRef<AudioDrag | undefined>(undefined)
  const savedPan = useRef<number | undefined>(undefined)

  function restorePan() {
    if (savedPan.current === undefined || !viewport.current) return
    viewport.current.scrollLeft = savedPan.current
    savedPan.current = undefined
  }

  const clear = useEffectEvent(() => {
    if (active.current)
      window.electronAPI?.audioDrop?.publishRegions({ id: active.current.id, regions: [] })
    active.current = undefined
    setPreview(undefined)
    restorePan()
  })

  const update = useEffectEvent((incoming: AudioDrag) => {
    const api = window.electronAPI?.audioDrop
    const scroll = viewport.current
    const bodyRect = body.current?.getBoundingClientRect()
    const newRect = newTrack.current?.getBoundingClientRect()
    if (
      !onDrop ||
      !api ||
      !scroll ||
      !bodyRect ||
      !newRect ||
      !Number.isFinite(pxPerSec) ||
      pxPerSec <= 0 ||
      disabled ||
      document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
    ) {
      clear()
      return
    }
    const currentTracks = useTimelineStore.getState().tracks
    const { point, duration } = incoming
    const overNewTrack = contains(newRect, point) && contains(bodyRect, point)
    if (overNewTrack && scroll.scrollLeft > 0) {
      savedPan.current ??= scroll.scrollLeft
      scroll.scrollLeft = 0
    } else if (!overNewTrack) {
      restorePan()
    }
    const regions: AudioDropRegions['regions'] = []
    const scrollRect = scroll.getBoundingClientRect()
    let placement: AudioDropPlacement | undefined = overNewTrack ? { kind: 'new-track' } : undefined
    const addRegion = (
      left: number,
      right: number,
      top: number,
      bottom: number,
      includeRight: boolean,
    ) => {
      if (
        regions.length < 4096 &&
        top < bottom &&
        (left < right || (left === right && includeRight))
      )
        regions.push({ left, right, top, bottom, includeRight })
    }
    for (const lane of scroll.querySelectorAll<HTMLElement>('[data-lane][data-trackid]')) {
      const track = audioDropTrack(currentTracks, lane.dataset.trackid!)
      if (!track) continue
      const rect = lane.getBoundingClientRect()
      const top = Math.max(rect.top, bodyRect.top)
      const bottom = Math.min(rect.bottom, bodyRect.bottom)
      const left = Math.max(rect.left, scrollRect.left)
      const right = Math.min(rect.right, scrollRect.right)
      if (point.y >= top && point.y < bottom && point.x >= left && point.x < right) {
        placement = {
          kind: 'existing-track',
          trackId: track.id,
          outputStart: (point.x - rect.left) / pxPerSec,
        }
      }
      for (const range of audioDropStartRanges(track, duration)) {
        const end = rect.left + range.end * pxPerSec
        addRegion(
          Math.max(left, rect.left + range.start * pxPerSec),
          Math.min(right, end),
          top,
          bottom,
          end < right,
        )
      }
    }
    addRegion(
      newRect.left,
      newRect.right,
      Math.max(bodyRect.top, newRect.top),
      Math.min(bodyRect.bottom, newRect.bottom),
      false,
    )
    const valid = !!placement && canPlaceAudioDrop(currentTracks, placement, duration)
    if (incoming.kind === 'release') {
      if (placement && valid) {
        const pan = placement.kind === 'new-track' ? savedPan.current : undefined
        if (pan !== undefined) savedPan.current = undefined
        const restoreRejectedPan = () => {
          if (
            pan !== undefined &&
            scroll.scrollLeft === 0 &&
            useTimelineStore.getState().projectGeneration === projectGeneration
          )
            scroll.scrollLeft = pan
        }
        void onDrop({ ...incoming, placement }).then((committed) => {
          if (!committed) restoreRejectedPan()
        }, restoreRejectedPan)
      }
      clear()
      return
    }
    api.publishRegions({ id: incoming.id, regions })
    setPreview(placement ? { ...incoming, placement, valid } : undefined)
  })

  useEffect(() => {
    const api = window.electronAPI?.audioDrop
    if (!api) return
    const unsubscribe = api.onGesture((event) => {
      if (event.kind === 'clear') {
        if (event.id === active.current?.id) clear()
        return
      }
      if (event.kind === 'release' && event.id !== active.current?.id) return
      active.current = event
      update(event)
    })
    const refresh = () => {
      if (active.current) update(active.current)
    }
    window.addEventListener('scroll', refresh, true)
    const observer = new ResizeObserver(refresh)
    if (body.current) observer.observe(body.current)
    if (viewport.current) observer.observe(viewport.current)
    return () => {
      unsubscribe()
      window.removeEventListener('scroll', refresh, true)
      observer.disconnect()
    }
  }, [body, viewport])

  useEffect(() => {
    if (active.current) update(active.current)
  }, [tracks, pxPerSec, disabled])
  useEffect(() => {
    clear()
  }, [projectGeneration])
  return preview
}
