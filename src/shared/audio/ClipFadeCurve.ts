export const CLIP_FADE_CURVES = ['linear', 's', 'slow-start', 'slow-finish'] as const
export const CLIP_FADE_DIRECTIONS = ['in', 'out'] as const
export type ClipFadeCurve = (typeof CLIP_FADE_CURVES)[number]
export type ClipFadeDirection = (typeof CLIP_FADE_DIRECTIONS)[number]

/** Progress is measured from the silent edge toward full gain in either direction. */
export function clipFadeGain(
  progress: number,
  curve: ClipFadeCurve,
  direction: ClipFadeDirection,
): number {
  if (progress <= 0) return 0
  if (progress >= 1) return 1
  switch (curve) {
    case 'linear':
      return progress
    case 's':
      return (1 - Math.cos(progress * Math.PI)) / 2
    case 'slow-start':
      return direction === 'in' ? progress ** 2.3 : 1 - (1 - progress) ** 2.3
    case 'slow-finish':
      return direction === 'in' ? 1 - (1 - progress) ** 2.3 : progress ** 2.3
  }
}
