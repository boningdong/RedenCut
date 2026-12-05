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
  const width = (clip.sourceEnd - clip.sourceStart) * pxPerSec
  const clipLeft = clip.outputStart * pxPerSec
  const left = Math.max(0, viewport.scrollLeft - clipLeft)
  const right = Math.min(width, viewport.scrollLeft + viewport.width - clipLeft)
  if (right <= left) return null

  const fadeIn = fades.in?.enabled ? fades.in : undefined
  const fadeOut = fades.out?.enabled ? fades.out : undefined
  const inWidth = Math.min(width, (fadeIn?.durationSeconds ?? 0) * pxPerSec)
  const outWidth = Math.min(width, (fadeOut?.durationSeconds ?? 0) * pxPerSec)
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
        const gainIn = fadeIn ? clipFadeGain(x / inWidth, fadeIn.curve, 'in') : 1
        const gainOut = fadeOut ? clipFadeGain((width - x) / outWidth, fadeOut.curve, 'out') : 1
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
