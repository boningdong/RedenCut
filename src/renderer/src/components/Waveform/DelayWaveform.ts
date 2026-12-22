import { sourceAt } from '@shared/ClipTime'
import type { Clip } from '@shared/ProjectTypes'
import type { WaveformDataProvider } from './WaveformDataProvider'

/** One peak request per visible canvas, even at episode fit with thousands of pauses. */
export function delayWaveform(provider: WaveformDataProvider, clip: Clip): WaveformDataProvider {
  return {
    getPeak: provider.getPeak?.bind(provider),
    async readRange(request) {
      const { sourceStartSeconds: left, sourceEndSeconds: right, targetPixelWidth: width } = request
      const start = sourceAt(clip, left),
        end = sourceAt(clip, right)
      const raw =
        end > start
          ? await provider.readRange({
              ...request,
              sourceStartSeconds: start,
              sourceEndSeconds: end,
            })
          : undefined
      const buckets = raw?.buckets ?? []
      const zero = { min: 0, max: 0 }
      let cursor = 0
      return {
        buckets: Array.from({ length: width }, (_, i) => {
          const boundary = sourceAt(clip, left + ((right - left) * (i + 1)) / width)
          const next =
            end > start ? Math.round(((boundary - start) / (end - start)) * buckets.length) : 0
          if (next <= cursor) return zero
          let { min, max } = buckets[cursor++] ?? zero
          while (cursor < next && cursor < buckets.length) {
            min = Math.min(min, buckets[cursor].min)
            max = Math.max(max, buckets[cursor++].max)
          }
          return { min, max }
        }),
      }
    },
  }
}
