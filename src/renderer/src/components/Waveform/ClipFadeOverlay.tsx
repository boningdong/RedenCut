import { clipLength, sourceAt, atSource } from '@shared/ClipTime'
import type { ClipFades } from '@shared/ClipFades'
import { clipFadeGain } from '@shared/audio/ClipFadeCurve'
import type { Clip } from '@shared/ProjectTypes'

export function ClipFadeOverlay({
  clip,
  fades,
  pxPerSec,
  viewport,
}: {
  clip: Clip
  fades: ClipFades
  pxPerSec: number
  viewport: { scrollLeft: number; width: number }
}) {
  const width = clipLength(clip) * pxPerSec
  const clipLeft = clip.outputStart * pxPerSec
  const left = Math.max(0, viewport.scrollLeft - clipLeft)
  const right = Math.min(width, viewport.scrollLeft + viewport.width - clipLeft)
  if (right <= left) return null

  const fadeIn = fades.in?.enabled ? fades.in : undefined
  const fadeOut = fades.out?.enabled ? fades.out : undefined
  const sourceDuration = clip.sourceEnd - clip.sourceStart
  const inTime = Math.min(sourceDuration, fadeIn?.durationSeconds ?? 0)
  const outTime = Math.min(sourceDuration, fadeOut?.durationSeconds ?? 0)
  const inWidth = fadeIn
    ? (atSource(clip, clip.sourceStart + inTime) - clip.outputStart) * pxPerSec
    : 0
  const outWidth = fadeOut
    ? width - (atSource(clip, clip.sourceEnd - outTime, true) - clip.outputStart) * pxPerSec
    : 0
  const ranges =
    inWidth + outWidth >= width
      ? [[0, width]]
      : [
          [0, inWidth],
          [width - outWidth, width],
        ]
  const contours = []
  const shades = []
  for (const [start, end] of ranges) {
    const visibleStart = Math.max(start, left)
    const visibleEnd = Math.min(end, right)
    if (visibleEnd <= visibleStart) continue
    const points = new Set([visibleStart, visibleEnd])
    for (const stop of [inWidth, width - outWidth]) {
      if (stop > visibleStart && stop < visibleEnd) points.add(stop)
    }
    for (let step = 1; step < 40; step++) {
      points.add(visibleStart + ((visibleEnd - visibleStart) * step) / 40)
    }
    const contour = [...points]
      .sort((a, b) => a - b)
      .map((x, index) => {
        const time = sourceAt(clip, clip.outputStart + x / pxPerSec)
        const gainIn = fadeIn
          ? clipFadeGain((time - clip.sourceStart) / inTime, fadeIn.curve, 'in')
          : 1
        const gainOut = fadeOut
          ? clipFadeGain((clip.sourceEnd - time) / outTime, fadeOut.curve, 'out')
          : 1
        return `${index === 0 ? 'M' : 'L'}${x - left},${100 * (1 - gainIn * gainOut)}`
      })
      .join(' ')
    contours.push(contour)
    shades.push(`${contour} V0 H${visibleStart - left} Z`)
  }
  if (!contours.length) return null

  return (
    <svg
      className="clip-fade-overlay"
      aria-hidden="true"
      viewBox={`0 0 ${right - left} 100`}
      preserveAspectRatio="none"
      style={{ left, width: right - left }}
    >
      <path className="clip-fade-shade" d={shades.join(' ')} />
      <path
        className="clip-fade-contour"
        d={contours.join(' ')}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
