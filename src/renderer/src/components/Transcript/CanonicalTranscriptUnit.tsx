import { memo, useCallback, type CSSProperties } from 'react'
import { trackPresentationColor } from '../../themes/trackColors'
import { transcriptWordKey, type TranscriptOccurrence } from '../../domain/transcriptProjection'
import { hasValidatedTiming } from '../../domain/transcriptReliability'
import { useTranslation } from '../../i18n/useTranslation'

type Translate = ReturnType<typeof useTranslation>['t']
export type BindTranscriptWord = (key: string, element: HTMLSpanElement | null) => void

export function transcriptWordHint(u: TranscriptOccurrence, t: Translate): string {
  if (u.redaction === 'partial') return t('transcript.partiallyRedactedHint')
  if (u.unit.kind === 'punctuation') return t('transcript.punctuationHint')
  if (!hasValidatedTiming(u.analysis)) return t('transcript.unverifiedHint')
  if (u.outputStart === null) return t('transcript.unalignedHint')
  if (u.ambiguous) return t('transcript.uncertainHint')
  return t(
    u.partial
      ? 'transcript.partialUnitHint'
      : u.timingOrigin === 'anchor-inferred' ||
          u.timingOrigin === 'group-fallback' ||
          u.timingOrigin === 'whisper-fallback'
        ? 'transcript.estimatedUnitHint'
        : (u.acousticUnitSize ?? 1) > 1
          ? 'transcript.groupedUnitHint'
          : 'transcript.unitHint',
    { name: u.track.name, seconds: u.outputStart.toFixed(2) },
  )
}

export function sameTranscriptWord(a: TranscriptOccurrence, b: TranscriptOccurrence): boolean {
  return (
    transcriptWordKey(a) === transcriptWordKey(b) &&
    a.unit === b.unit &&
    a.analysis === b.analysis &&
    a.track.id === b.track.id &&
    a.track.color === b.track.color &&
    a.leadingSpace === b.leadingSpace &&
    a.partial === b.partial &&
    a.redaction === b.redaction &&
    a.muted === b.muted &&
    Boolean(a.replacement) === Boolean(b.replacement) &&
    a.speakerId === b.speakerId &&
    a.timingOrigin === b.timingOrigin &&
    a.acousticUnitSize === b.acousticUnitSize &&
    (a.outputStart === null) === (b.outputStart === null)
  )
}

export const CanonicalTranscriptUnit = memo(
  function CanonicalTranscriptUnit({
    unit: u,
    bind,
    color,
    highlighted,
  }: {
    unit: TranscriptOccurrence
    bind: BindTranscriptWord
    color?: string
    highlighted: boolean
  }) {
    const { t } = useTranslation()
    const key = transcriptWordKey(u)
    const editable = u.unit.kind === 'speech' && u.outputStart !== null
    const bindElement = useCallback((node: HTMLSpanElement | null) => bind(key, node), [bind, key])
    return (
      <span
        ref={bindElement}
        data-word-key={key}
        data-unit-id={u.unit.id}
        data-track-id={u.track.id}
        data-unit-kind={u.unit.kind}
        data-acoustic-editable={editable}
        data-timing-origin={u.timingOrigin}
        data-acoustic-unit-size={u.acousticUnitSize}
        data-current={false}
        data-playing={false}
        data-partial={u.partial}
        data-redaction={u.redaction ?? 'none'}
        data-speaker-id={u.speakerId}
        data-has-speaker-color={Boolean(color)}
        title={editable && u.redaction !== 'partial' ? undefined : transcriptWordHint(u, t)}
        className="transcript-unit"
        style={
          {
            textDecoration:
              u.redaction === 'full' && editable
                ? 'line-through'
                : u.redaction === 'partial' && editable
                  ? 'underline dashed'
                  : !editable && u.unit.kind === 'speech'
                    ? 'underline dotted'
                    : undefined,
            opacity: u.muted && editable ? 0.5 : u.unit.kind === 'punctuation' ? 0.65 : 1,
            background: highlighted
              ? 'var(--color-warning-muted)'
              : u.replacement
                ? `color-mix(in srgb, ${trackPresentationColor(u.track.color)} 18%, transparent)`
                : undefined,
            '--track-color': color,
          } as CSSProperties
        }
      >
        {u.leadingSpace ? ' ' : ''}
        {u.unit.text}
        {u.partial && (
          <sup
            contentEditable={false}
            className="transcript-partial-label"
            title={t('transcript.partialHint')}
          >
            {t('transcript.partial')}
          </sup>
        )}
      </span>
    )
  },
  (a, b) =>
    a.bind === b.bind &&
    a.color === b.color &&
    a.highlighted === b.highlighted &&
    sameTranscriptWord(a.unit, b.unit),
)
