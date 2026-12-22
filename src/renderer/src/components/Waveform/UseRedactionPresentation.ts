import { useCallback, useMemo, useState } from 'react'
import type { Track } from '@shared/ProjectTypes'
import { useTimelineStore } from '../../stores/TimelineStore'
import { clipsOverlap, redactionDetail, type RedactionDetail } from './RedactionOverviewGeometry'

type Pin = { clipId: string; redactionId: string }
type PinKind = 'focus' | 'gesture'
type Pins = Partial<Record<PinKind, Pin>> & { generation: number }

export function useRedactionPresentation(
  tracks: Track[],
  scale: number,
  generation: number,
  selected: Pin | null,
  viewport?: { scrollLeft: number; width: number },
) {
  const [pins, setPins] = useState<Pins>({ generation })
  const onPin = useCallback(
    (kind: PinKind, clipId: string, redactionId: string, active: boolean) => {
      if (useTimelineStore.getState().projectGeneration !== generation) return
      setPins((previous) => {
        const current = previous.generation === generation ? previous : { generation }
        const pin = current[kind]
        const matches = pin?.clipId === clipId && pin.redactionId === redactionId
        if (active === matches) return previous
        return { ...current, [kind]: active ? { clipId, redactionId } : undefined }
      })
    },
    [generation],
  )
  const overlaps = useMemo(
    () => new Map(tracks.map((track) => [track.id, clipsOverlap(track.clips)])),
    [tracks],
  )
  const selectedClip = selected?.clipId
  const selectedRedaction = selected?.redactionId
  const details = useMemo(() => {
    const result = new Map<string, RedactionDetail>()
    const pinned = pins.generation === generation ? [pins.focus, pins.gesture] : []
    const children = new Set(tracks.flatMap((track) => track.mixLink?.stemTrackIds ?? []))
    for (const track of tracks) {
      if (children.has(track.id)) continue
      for (const clip of track.clips) {
        if (!clip.redactions?.length) continue
        const retained = new Set(
          pinned.filter((pin) => pin?.clipId === clip.id).map((pin) => pin?.redactionId),
        )
        if (selectedClip === clip.id) retained.add(selectedRedaction)
        result.set(
          clip.id,
          redactionDetail(clip, scale, (id) => retained.has(id), viewport),
        )
      }
    }
    return result
  }, [tracks, pins, generation, scale, selectedClip, selectedRedaction, viewport])
  return { details, overlaps, onPin }
}
