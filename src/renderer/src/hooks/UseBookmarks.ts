import { useMemo } from 'react'
import type { TrackContent } from '@shared/ProjectTypes'
import { positionBookmarks } from '../domain/TimelineBookmarks'
import { useTimelineStore } from '../stores/TimelineStore'
import { useTrackContent } from './UseTrackContent'

export function useBookmarks() {
  return usePositionedBookmarks(useTrackContent())
}

export function usePositionedBookmarks(tracks: TrackContent[]) {
  const fixed = useTimelineStore((state) => state.timelineBookmarks)
  return useMemo(() => positionBookmarks(fixed, tracks), [fixed, tracks])
}
