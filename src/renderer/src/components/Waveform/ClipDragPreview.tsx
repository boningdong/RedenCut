import { clipLength } from '@shared/ClipTime'
import type { Track } from '@shared/ProjectTypes'
import type { ClipPreview } from './UseClipInteraction'
import { trackPresentationColor } from '../../themes/trackColors'

export function ClipDragPreview({
  track,
  color = trackPresentationColor(track.color),
  original,
  preview,
  pxPerSec,
}: {
  track: Track
  color?: string
  original: Track
  preview: ClipPreview
  pxPerSec: number
}) {
  if (preview.invalid) return null
  return (
    <>
      {track.clips
        .filter((clip) => {
          const prior = original.clips.find((item) => item.id === clip.id)
          return (
            preview.clipIds.includes(clip.id) || !prior || prior.outputStart !== clip.outputStart
          )
        })
        .map((clip) => (
          <div
            key={clip.id}
            className="clip-drag-preview"
            data-clip-preview={clip.id}
            data-shifted={!preview.clipIds.includes(clip.id)}
            style={{
              left: clip.outputStart * pxPerSec,
              width: clipLength(clip) * pxPerSec,
              color,
            }}
          >
            <span>{track.name}</span>
            <small>{clip.outputStart.toFixed(2)}s</small>
          </div>
        ))}
      {preview.guideTime !== undefined && (
        <div className="clip-snap-guide" style={{ left: preview.guideTime * pxPerSec }} />
      )}
    </>
  )
}
