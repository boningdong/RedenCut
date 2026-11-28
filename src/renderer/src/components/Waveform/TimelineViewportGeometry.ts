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
