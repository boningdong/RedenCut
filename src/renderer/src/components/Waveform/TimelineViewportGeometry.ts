/** Center the inline actions when the region extends beyond the exposed timeline. */
export function regionScrollLeft(start: number, end: number, left: number, width: number) {
  if (start >= left && end <= left + width) return left
  return Math.max(0, (start + end - width) / 2)
}

export function revealTrack(viewport: HTMLElement, trackId: string) {
  const body = viewport.closest('.audio-scroll-body')
  const lane = viewport.querySelector(`[data-lane="${CSS.escape(trackId)}"]`)
  if (!body || !lane) return
  const bounds = body.getBoundingClientRect()
  const track = lane.getBoundingClientRect()
  if (track.top < bounds.top || track.bottom > bounds.bottom)
    body.scrollTop += (track.top + track.bottom - bounds.top - bounds.bottom) / 2
}

// Keep one viewport of scrollable time after the audio, even below fit zoom.
export function getTimelineContentWidth(duration: number, pxPerSec: number, viewportWidth: number) {
  return Math.max(0, duration) * pxPerSec + viewportWidth
}

export function scrollTimelineTo(viewport: HTMLElement, x: number, viewportFraction: number) {
  const maxLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth)
  const left = Math.max(0, Math.min(maxLeft, x - viewport.clientWidth * viewportFraction))
  // The browser can round scrollLeft to a physical pixel.
  if (Math.abs(left - viewport.scrollLeft) > 0.5) viewport.scrollLeft = left
}
