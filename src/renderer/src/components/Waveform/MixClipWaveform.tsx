import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from '../../i18n/useTranslation'
import type { AudioSourceId, Clip, Track } from '@shared/ProjectTypes'
import { resolveSourceSpans } from '@shared/SourceRouting'
import { TRACK_COLORS, trackPresentationColor } from '../../themes/trackColors'
import { CanvasWaveform } from './CanvasWaveform'
import type { WaveformDataProvider } from './WaveformDataProvider'
import { calculateVisibleWaveformRange } from './waveformRange'

/** Draw the same source intervals the Mix plays, retaining the master's hit targets. */
export function MixClipWaveform({
  clip,
  tracks,
  trackColors,
  providers,
  pxPerSec,
  viewport,
  onEdit,
  displayProvider,
  waveformScale,
  waveformGain,
  waveformUpdating,
}: {
  clip: Clip
  displayProvider?: WaveformDataProvider
  waveformScale?: number
  waveformGain?: number
  waveformUpdating?: boolean
  onEdit(start: number, end: number): void
  tracks: Track[]
  trackColors?: ReadonlyMap<string, string>
  providers: ReadonlyMap<AudioSourceId, WaveformDataProvider>
  pxPerSec: number
  viewport: { scrollLeft: number; width: number }
}) {
  const { t } = useTranslation()
  const spans = resolveSourceSpans(tracks, clip, clip.sourceStart, clip.sourceEnd)
  return (
    <>
      {spans.map((span, index) => {
        const track = tracks.find((item) => item.id === span.trackId)
        if (!track) return null
        const override = clip.sourceOverrides?.find(
          (item) =>
            Math.round(item.sourceStart * 48000) <= Math.round(span.masterSourceStart * 48000) &&
            Math.round(item.sourceEnd * 48000) >= Math.round(span.masterSourceEnd * 48000),
        )
        if (override && override.stemTrackIds.length > 3) return null
        // Replacement rows are source provenance, not a temporary processing placeholder.
        // Use processed Mix audio only in the intervals that still belong to the master.
        const processed = !override && displayProvider
        const provider = processed || providers.get(span.audioSourceId)
        if (!provider) return null
        const row = override?.stemTrackIds.indexOf(span.trackId) ?? 0
        const rows = override?.stemTrackIds.length ?? 1
        const outputStart = clip.outputStart + span.masterSourceStart - clip.sourceStart
        const visible = calculateVisibleWaveformRange({
          outputStart,
          sourceStart: processed ? outputStart : span.sourceStart,
          sourceEnd: processed ? outputStart + span.sourceEnd - span.sourceStart : span.sourceEnd,
          pxPerSec,
          viewportStartPx: viewport.scrollLeft,
          viewportWidthPx: viewport.width,
        })
        if (!visible) return null
        const color = trackColors?.get(track.id) ?? trackPresentationColor(track.color)
        return (
          <div
            key={index}
            data-processed-waveform={processed ? 'true' : undefined}
            data-waveform-updating={processed && waveformUpdating ? true : undefined}
            data-source-override={override?.id}
            data-waveform-track={track.id}
            style={{
              position: 'absolute',
              left: (outputStart - clip.outputStart) * pxPerSec,
              width: (span.sourceEnd - span.sourceStart) * pxPerSec,
              top: `${(row * 100) / rows}%`,
              height: `${100 / rows}%`,
              borderTop: override ? `1px solid ${color}` : undefined,
              boxSizing: 'border-box',
              pointerEvents: 'none',
              overflow: 'hidden',
              background: override ? `color-mix(in srgb, ${color} 8%, transparent)` : undefined,
            }}
          >
            <CanvasWaveform
              provider={provider}
              sourceStartSeconds={visible.sourceStartSeconds}
              sourceEndSeconds={visible.sourceEndSeconds}
              leftInClipPx={visible.leftInClipPx}
              widthPx={visible.widthPx}
              amplitudeScale={override ? undefined : waveformScale}
              gain={(waveformGain ?? 1) * (override && displayProvider ? clip.gain : 1)}
              topPx={0}
              color={color}
              muted={clip.muted}
            />
          </div>
        )
      })}
      {(clip.sourceOverrides ?? []).map((override) => {
        const layered = override.stemTrackIds.length <= 3
        const start = Math.max(clip.sourceStart, override.sourceStart)
        const end = Math.min(clip.sourceEnd, override.sourceEnd)
        if (end <= start) return null
        const names = override.stemTrackIds
          .map((id) => tracks.find((track) => track.id === id)?.name ?? '')
          .join(' + ')
        const label = t('waveform.mixReplacementLabel', { names })
        const members = override.stemTrackIds
          .map((id) => tracks.find((track) => track.id === id))
          .filter((track): track is Track => !!track)
        const width = (end - start) * pxPerSec
        const outputStart = clip.outputStart + start - clip.sourceStart
        const combinedVisible =
          !layered &&
          calculateVisibleWaveformRange({
            outputStart,
            sourceStart: outputStart,
            sourceEnd: outputStart + end - start,
            pxPerSec,
            viewportStartPx: viewport.scrollLeft,
            viewportWidthPx: viewport.width,
          })
        return (
          <button
            type="button"
            key={override.id}
            title={label}
            aria-label={label}
            className="mix-replacement-range"
            data-mix-presentation={layered ? 'layered' : 'combined'}
            style={{ left: (start - clip.sourceStart) * pxPerSec, width }}
            onPointerDown={(event) => {
              if (!event.altKey) event.stopPropagation()
            }}
            onClick={(event) => {
              if (event.altKey) return
              event.stopPropagation()
              onEdit(
                clip.outputStart + start - clip.sourceStart,
                clip.outputStart + end - clip.sourceStart,
              )
            }}
            onContextMenu={(event) => {
              onEdit(
                clip.outputStart + start - clip.sourceStart,
                clip.outputStart + end - clip.sourceStart,
              )
              // Bubble to the lane's replacement context menu after selecting this interval.
              event.preventDefault()
            }}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {!layered && (
              <div
                className="mix-combined-wave"
                aria-hidden="true"
                data-waveform-updating={waveformUpdating || !displayProvider ? true : undefined}
              >
                {displayProvider && combinedVisible && (
                  <CanvasWaveform
                    provider={displayProvider}
                    sourceStartSeconds={combinedVisible.sourceStartSeconds}
                    sourceEndSeconds={combinedVisible.sourceEndSeconds}
                    leftInClipPx={combinedVisible.leftInClipPx}
                    widthPx={combinedVisible.widthPx}
                    amplitudeScale={waveformScale}
                    gain={waveformGain ?? 1}
                    topPx={0}
                    color={TRACK_COLORS[3]}
                    muted={clip.muted}
                  />
                )}
              </div>
            )}
            <ReplacementCaption members={members} layered={layered} trackColors={trackColors} />
          </button>
        )
      })}
    </>
  )
}

function ReplacementCaption({
  members,
  layered,
  trackColors,
}: {
  members: Track[]
  layered: boolean
  trackColors?: ReadonlyMap<string, string>
}) {
  const { t } = useTranslation()
  const strip = useRef<HTMLSpanElement>(null)
  const full = useRef<HTMLSpanElement>(null)
  const dots = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const container = strip.current!
    const label = full.current!
    const markers = dots.current!
    if (typeof ResizeObserver === 'undefined') return
    // Visibility never changes the observed widths. Entries include only the boxes that changed.
    let available = 0
    let labelWidth = Infinity
    let dotsWidth = Infinity
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = entry.borderBoxSize[0].inlineSize
        if (entry.target === container) available = width
        if (entry.target === label) labelWidth = width
        if (entry.target === markers) dotsWidth = width
      }
      const mode = available >= labelWidth ? 'full' : available >= dotsWidth ? 'dots' : 'none'
      if (container.dataset.caption !== mode) container.dataset.caption = mode
    })
    for (const element of [container, label, markers])
      observer.observe(element, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])

  const participants = (names: boolean) =>
    members.map((member) => (
      <span
        key={member.id}
        className="mix-participant"
        style={{ color: trackColors?.get(member.id) ?? trackPresentationColor(member.color) }}
      >
        <i />
        {names && member.name}
      </span>
    ))
  return (
    <span ref={strip} className="mix-replacement-caption" aria-hidden="true">
      <span ref={full} className="mix-caption-full">
        <small>{t('waveform.mixReplaceShort')}</small>
        <span className="mix-participant-tags">{participants(layered)}</span>
        {!layered && (
          <span className="mix-participant-count">
            {t('waveform.mixParticipants', { count: members.length })}
          </span>
        )}
      </span>
      <span ref={dots} className="mix-caption-dots mix-participant-tags">
        {participants(false)}
      </span>
    </span>
  )
}
