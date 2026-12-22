import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import { regionScrollLeft, revealTrack, scrollTimelineTo } from './TimelineViewportGeometry'

const LEFT_THRESHOLD = 0.18
const RIGHT_THRESHOLD = 0.82
const SCROLL_PIXEL_TOLERANCE = 1
import { HINT_DURATION_MS } from '../../FeedbackDuration'

export function useTimelinePlaybackNavigation(
  viewportRef: RefObject<HTMLDivElement | null>,
  pxPerSec: number,
  projectGeneration: number,
  hasTimelineContent: boolean,
  onScrollChange: (scrollLeft: number) => void,
) {
  const [followGeneration, setFollowGeneration] = useState<number | null>(null)
  // Stop immediately in input handlers, before a playback notification can move the view.
  const activeFollowGeneration = useRef<number | null>(null)
  const [noticeGeneration, setNoticeGeneration] = useState<number | null>(null)
  const duration = usePlaybackStore((state) => state.duration)
  const canNavigate = hasTimelineContent && duration > 0
  const following = canNavigate && followGeneration === projectGeneration
  const showNotice = canNavigate && noticeGeneration === projectGeneration

  useEffect(() => {
    if (!showNotice) return
    const timer = window.setTimeout(() => setNoticeGeneration(null), HINT_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [showNotice, projectGeneration])

  const move = useCallback(
    (viewport: HTMLDivElement, x: number, fraction: number) => {
      const before = viewport.scrollLeft
      scrollTimelineTo(viewport, x, fraction)
      if (viewport.scrollLeft !== before) onScrollChange(viewport.scrollLeft)
    },
    [onScrollChange],
  )

  const follow = useCallback(
    (time: number, playing: boolean) => {
      const viewport = viewportRef.current
      if (!viewport?.clientWidth) return
      const x = time * pxPerSec
      const localX = x - viewport.scrollLeft
      const width = viewport.clientWidth
      const left = playing ? width * LEFT_THRESHOLD : 0
      const right = playing ? width * RIGHT_THRESHOLD : width
      if (localX < left - SCROLL_PIXEL_TOLERANCE || localX > right + SCROLL_PIXEL_TOLERANCE)
        move(viewport, x, LEFT_THRESHOLD)
    },
    [move, pxPerSec, viewportRef],
  )

  useLayoutEffect(
    () =>
      usePlaybackStore.subscribe((state, previous) => {
        const viewport = viewportRef.current
        if (!viewport?.clientWidth) return
        const request = state.timelineRevealRequest
        if (request && request !== previous.timelineRevealRequest) {
          const x = request.time * pxPerSec
          const left = viewport.scrollLeft
          if (request.region) {
            const { trackId, end, panelLeft } = request.region
            revealTrack(viewport, trackId)
            const bounds = viewport.getBoundingClientRect()
            const width = Math.min(panelLeft ?? bounds.right, bounds.right) - bounds.left - 12
            move(viewport, regionScrollLeft(x, end * pxPerSec, left, width), 0)
          } else if (x < left || x >= left + viewport.clientWidth - 2) move(viewport, x, 0.5)
        }
        if (
          activeFollowGeneration.current === projectGeneration &&
          state.duration > 0 &&
          state.isPlaying &&
          (!previous.isPlaying || state.currentTime !== previous.currentTime)
        )
          follow(state.currentTime, true)
      }),
    [follow, move, projectGeneration, pxPerSec, viewportRef],
  )

  const stopFollowing = useCallback(() => {
    if (activeFollowGeneration.current !== projectGeneration) return
    activeFollowGeneration.current = null
    setFollowGeneration(null)
    setNoticeGeneration(projectGeneration)
  }, [projectGeneration])

  const toggleFollowing = () => {
    if (!canNavigate) return
    setNoticeGeneration(null)
    const next = activeFollowGeneration.current === projectGeneration ? null : projectGeneration
    activeFollowGeneration.current = next
    setFollowGeneration(next)
    if (next !== null) {
      const { currentTime, isPlaying } = usePlaybackStore.getState()
      follow(currentTime, isPlaying)
    }
  }

  const jump = () => {
    const viewport = viewportRef.current
    if (canNavigate && viewport?.clientWidth)
      move(viewport, usePlaybackStore.getState().currentTime * pxPerSec, 0.5)
  }

  return { canNavigate, following, showNotice, stopFollowing, toggleFollowing, jump }
}
