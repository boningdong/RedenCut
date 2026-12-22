import { clipFinish, clipLength } from '@shared/ClipTime'
import { openWithArrow } from '../ui/MenuTrigger'
import React from 'react'
import type { Clip, ClipRedaction, Track } from '@shared/ProjectTypes'
import { hasEnabledClipFade, type ClipFades } from '@shared/ClipFades'
import { trackPresentationColor } from '../../themes/trackColors'
import { useTranslation } from '../../i18n/useTranslation'
import { CanvasWaveform } from './CanvasWaveform'
import { delayWaveform } from './DelayWaveform'
import { ClipRedactionOverlay } from './ClipRedactionOverlay'
import type { WaveformDataProvider } from './WaveformDataProvider'
import { calculateVisibleWaveformRange } from './waveformRange'
import { REDACTION_PIXEL_SCALE } from './RedactionGeometry'
import { REDACTION_CLIP_INSET, REDACTION_CLIP_RADIUS } from './RedactionOverviewGeometry'
import { ClipFadeOverlay } from './ClipFadeOverlay'
import { Icon } from '../ui/Icon'

interface Props {
  clip: Clip
  track: Track
  color?: string
  provider?: WaveformDataProvider
  displayProvider?: WaveformDataProvider
  waveformScale?: number
  waveformGain?: number
  waveformUpdating?: boolean
  pxPerSec: number
  viewport: { scrollLeft: number; width: number }
  readOnly?: boolean
  waveform?: React.ReactNode
  selected: boolean
  dimmed: boolean
  onBegin(event: React.PointerEvent, clip: Clip, edge?: 'start' | 'end'): void
  onClick(event: React.MouseEvent, clip: Clip): void
  onTrimKey(event: React.KeyboardEvent<HTMLElement>, clip: Clip, edge: 'start' | 'end'): void
  onFocusTimeline(): void
  onEditingDrag(): void
  detailedRedactions?: readonly ClipRedaction[]
  layeredRedactions?: boolean
  onRedactionPin?: React.ComponentProps<typeof ClipRedactionOverlay>['onPin']
  displayedFades?: ClipFades
  fadeMenuOpen?: boolean
  onFadeMenu?(opener: HTMLButtonElement, last?: boolean): void
}
export function ClipView({
  clip,
  track,
  color = trackPresentationColor(track.color),
  provider,
  displayProvider,
  waveformScale,
  waveformGain,
  waveformUpdating,
  pxPerSec,
  viewport,
  readOnly = false,
  waveform,
  selected,
  dimmed,
  onBegin,
  onClick,
  onTrimKey,
  onFocusTimeline,
  onEditingDrag,
  detailedRedactions,
  layeredRedactions = false,
  onRedactionPin,
  displayedFades,
  fadeMenuOpen,
  onFadeMenu,
}: Props) {
  const { t } = useTranslation()
  const delayed = React.useMemo(
    () =>
      !displayProvider && provider && clip.delays?.length
        ? delayWaveform(provider, clip)
        : undefined,
    [clip, provider, displayProvider],
  )
  displayProvider ??= delayed
  const showBadge = !readOnly && hasEnabledClipFade(clip.fades)
  const showGroup = !readOnly && clip.group
  const showLock = !readOnly && clip.locked
  const showProtection = clipLength(clip) * pxPerSec >= (showGroup && showLock ? 58 : 37)
  const groupLabel = clip.group?.name
    ? t('clipProtection.namedGroupBadge', { name: clip.group.name })
    : t('clipProtection.groupBadge')
  const visible =
    (displayProvider ?? provider)
      ? calculateVisibleWaveformRange({
          outputStart: clip.outputStart,
          sourceStart: displayProvider ? clip.outputStart : clip.sourceStart,
          sourceEnd: displayProvider ? clipFinish(clip) : clip.sourceEnd,
          pxPerSec,
          viewportStartPx: viewport.scrollLeft,
          viewportWidthPx: viewport.width,
        })
      : null
  return (
    <div
      className="waveform-clip"
      data-linked-child={readOnly}
      data-selected={selected}
      data-muted={!readOnly && clip.muted}
      data-locked={showLock || undefined}
      data-clip-id={clip.id}
      data-clip-fade-badge={showBadge || undefined}
      data-audio-source-id={clip.audioSourceId}
      data-source-start={clip.sourceStart}
      data-source-end={clip.sourceEnd}
      data-redaction-layered={layeredRedactions || undefined}
      onPointerDown={(event) => {
        if (!readOnly) onBegin(event, clip)
      }}
      onClick={(event) => {
        if (!readOnly) onClick(event, clip)
      }}
      style={
        {
          position: 'absolute',
          left: clip.outputStart * pxPerSec,
          width: clipLength(clip) * pxPerSec,
          top: readOnly ? 6 : REDACTION_CLIP_INSET,
          bottom: readOnly ? 6 : REDACTION_CLIP_INSET,
          borderRadius: REDACTION_CLIP_RADIUS,
          '--track-color': color,
          [REDACTION_PIXEL_SCALE]: `${pxPerSec}px`,
          opacity: dimmed ? 0.28 : undefined,
          cursor: readOnly || showLock ? 'default' : 'grab',
          pointerEvents: readOnly ? 'none' : undefined,
          touchAction: 'none',
          zIndex: layeredRedactions ? undefined : 5,
          boxSizing: 'border-box',
          overflow: 'hidden',
        } as React.CSSProperties
      }
    >
      <div
        data-waveform-region="true"
        data-waveform-updating={waveformUpdating || undefined}
        style={{
          position: 'absolute',
          top: readOnly ? 2 : waveform ? 19 : 0,
          bottom: readOnly || waveform ? 3 : 0,
          left: 0,
          right: 0,
        }}
      >
        {waveform ??
          ((displayProvider ?? provider) && visible && (
            <CanvasWaveform
              provider={(displayProvider ?? provider)!}
              sourceStartSeconds={visible.sourceStartSeconds}
              sourceEndSeconds={visible.sourceEndSeconds}
              leftInClipPx={visible.leftInClipPx}
              widthPx={visible.widthPx}
              amplitudeScale={waveformScale}
              gain={waveformGain}
              color={color}
              muted={clip.muted}
            />
          ))}
      </div>
      {!readOnly && displayedFades && hasEnabledClipFade(displayedFades) && (
        <ClipFadeOverlay
          clip={clip}
          fades={displayedFades}
          pxPerSec={pxPerSec}
          viewport={viewport}
        />
      )}
      {!readOnly && (
        <span className="clip-label" style={{ color }}>
          {track.name}
        </span>
      )}
      {!readOnly && detailedRedactions?.length ? (
        <ClipRedactions
          clip={clip}
          detailedRedactions={detailedRedactions}
          onFocusTimeline={onFocusTimeline}
          onEditingDrag={onEditingDrag}
          onRedactionPin={onRedactionPin}
        />
      ) : null}
      {showBadge && onFadeMenu && (
        <button
          type="button"
          className="clip-fade-badge clip-fade-symbol"
          aria-label={t('clipFades.effectsFor', { name: track.name })}
          title={t('clipFades.effectsFor', { name: track.name })}
          aria-haspopup="menu"
          aria-expanded={Boolean(fadeMenuOpen)}
          onKeyDown={(event) =>
            openWithArrow(event, (last) => onFadeMenu(event.currentTarget, last))
          }
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onFadeMenu(event.currentTarget)
          }}
        >
          fx
        </button>
      )}
      {showProtection && (showGroup || showLock) && (
        <div className="clip-protection-badges">
          {showGroup && (
            <span
              className="clip-protection-badge clip-group-badge"
              role="img"
              aria-label={groupLabel}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2" />
              </svg>
              {clip.group?.name && <span>{clip.group.name}</span>}
            </span>
          )}
          {showLock && (
            <span
              className="clip-protection-badge clip-lock-badge"
              role="img"
              aria-label={t('clipProtection.lockBadge')}
            >
              <Icon name="lock" size={11} />
            </span>
          )}
        </div>
      )}
      {!readOnly &&
        !showLock &&
        (['start', 'end'] as const).map((edge) => (
          <button
            key={edge}
            type="button"
            className={`clip-trim-handle clip-trim-${edge}`}
            aria-label={t(edge === 'start' ? 'waveform.trimStart' : 'waveform.trimEnd')}
            title={t(edge === 'start' ? 'waveform.trimStart' : 'waveform.trimEnd')}
            onKeyDown={(event) => onTrimKey(event, clip, edge)}
            onPointerDown={(event) => onBegin(event, clip, edge)}
            onClick={(event) => event.stopPropagation()}
          />
        ))}
    </div>
  )
}

const ClipRedactions = React.memo(function ClipRedactions({
  clip,
  onFocusTimeline,
  onEditingDrag,
  detailedRedactions,
  onRedactionPin,
}: Pick<
  Props,
  'clip' | 'onFocusTimeline' | 'onEditingDrag' | 'detailedRedactions' | 'onRedactionPin'
>) {
  return detailedRedactions?.map((redaction) => (
    <ClipRedactionOverlay
      key={redaction.id}
      clip={clip}
      redaction={redaction}
      onFocusTimeline={onFocusTimeline}
      onEditingDrag={onEditingDrag}
      onPin={onRedactionPin}
    />
  ))
})
