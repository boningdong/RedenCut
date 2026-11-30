import { usePlaybackStore } from '../../stores/PlaybackStore'
import type { TrackContent } from '@shared/ProjectTypes'
import { useTranslation } from '../../i18n/useTranslation'
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { transcriptWordKey, type TranscriptOccurrence } from '../../domain/transcriptProjection'
import {
  buildDialogueBlocks,
  dialogueScopes,
  layoutOverlapColumns,
  type DialogueBlock,
} from '../../domain/transcriptDialogue'
import { trackPresentationColor } from '../../themes/trackColors'
import { useSpeakerColors } from '../../hooks/useSpeakerColors'
import { useEditorStore } from '../../stores/editor.store'
import {
  linkedSpeakerPresentation,
  speakerName,
  speakerKey,
} from '../../domain/speakerPresentation'

function timestamp(time: number): string {
  return `${Math.floor(time / 60)
    .toString()
    .padStart(2, '0')}:${(time % 60).toFixed(2).padStart(5, '0')}`
}
type RenderWords = (units: TranscriptOccurrence[]) => ReactNode
type SpeakerPresentation = {
  colors: ReadonlyMap<string, string>
  catalog: Parameters<typeof linkedSpeakerPresentation>[0]
}
function lanes(units: TranscriptOccurrence[], tracks?: TrackContent[]) {
  const scopes = dialogueScopes(units, tracks)
  const rows = new Map<string, TranscriptOccurrence[]>()
  for (const unit of units) {
    const id = `${scopes.get(unit.scopeId)}:${unit.speakerId ?? unit.contextSpeakerId ?? 'unknown'}`
    const row = rows.get(id) ?? []
    row.push(unit)
    rows.set(id, row)
  }
  return [...rows.values()]
}
const Speaker = memo(
  function Speaker({
    unit,
    color,
    catalog,
  }: {
    unit: TranscriptOccurrence
    color?: string
    catalog: SpeakerPresentation['catalog']
  }) {
    const { t } = useTranslation()
    const speaker = unit.speakerId ?? unit.contextSpeakerId
    const display = linkedSpeakerPresentation(catalog, unit.analysis, speaker)
    return (
      <div className="transcript-speaker" contentEditable={false}>
        <span
          className="transcript-speaker-dot"
          style={{
            background: display?.background ?? color,
            outline: display?.associated ? '1px solid var(--color-text-muted)' : undefined,
            outlineOffset: display?.associated ? 2 : undefined,
          }}
        />
        <div>
          <span>
            {display?.name ??
              speakerName(unit.analysis, unit.speakerId ?? unit.contextSpeakerId, (number) =>
                t('transcript.speakerNumber', { number }),
              ) ??
              (unit.analysis.diarizationStatus === 'completed'
                ? t('transcript.unassignedSpeaker')
                : unit.track.name)}
          </span>
          <small>
            {timestamp(unit.orderTime)} · {unit.track.name}
          </small>
          {unit.ambiguous && <small>{t('transcript.uncertain')}</small>}
        </div>
      </div>
    )
  },
  (a, b) =>
    a.catalog === b.catalog &&
    a.color === b.color &&
    a.unit.analysis === b.unit.analysis &&
    a.unit.track.name === b.unit.track.name &&
    a.unit.orderTime === b.unit.orderTime &&
    a.unit.speakerId === b.unit.speakerId &&
    a.unit.contextSpeakerId === b.unit.contextSpeakerId &&
    a.unit.ambiguous === b.unit.ambiguous,
)

function speakerHeader(unit: TranscriptOccurrence, { colors, catalog }: SpeakerPresentation) {
  const speaker = unit.speakerId ?? unit.contextSpeakerId
  const color = speaker
    ? colors.get(speakerKey(unit.analysis, speaker))
    : trackPresentationColor(unit.track.color)
  return <Speaker unit={unit} color={color} catalog={catalog} />
}
function ReadRow({
  units,
  renderWords,
  presentation,
}: {
  units: TranscriptOccurrence[]
  renderWords: RenderWords
  presentation: SpeakerPresentation
}) {
  return (
    <div className="transcript-paragraph">
      {speakerHeader(units[0], presentation)}
      <div className="transcript-words">{renderWords(units)}</div>
    </div>
  )
}

function OverlapCard({
  block,
  tracks,
  renderWords,
  presentation,
}: {
  block: DialogueBlock
  tracks?: TrackContent[]
  renderWords: RenderWords
  presentation: SpeakerPresentation
}) {
  const { t } = useTranslation()
  const [aligned, setAligned] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width
      if (next) setWidth(next)
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  const active = usePlaybackStore((state) =>
    block.overlaps.some((o) => state.currentTime >= o.start && state.currentTime < o.end),
  )
  const start = block.overlaps[0].start,
    end = block.overlaps[block.overlaps.length - 1].end
  const lines = useMemo(() => {
    const canvas = document.createElement('canvas')
    // jsdom has no canvas; actual browsers measure in the transcript's computed font.
    const context = typeof CanvasRenderingContext2D === 'undefined' ? null : canvas.getContext('2d')
    if (context)
      context.font = ref.current
        ? getComputedStyle(ref.current.querySelector('.transcript-words') ?? ref.current).font
        : '15px sans-serif'
    return layoutOverlapColumns(
      block,
      Math.max(40, width - 155),
      (text) => (context ? context.measureText(text).width : text.length * 8),
      tracks,
    )
  }, [block, width, tracks])
  return (
    <section
      className={`transcript-overlap${active ? ' is-live' : ''}`}
      aria-label={t('transcript.simultaneous')}
      data-overlap-start={start}
      data-overlap-end={end}
      ref={ref}
    >
      <div className="transcript-overlap-header" contentEditable={false}>
        <span>
          {t('transcript.simultaneous')}{' '}
          <small>
            {timestamp(start)}–{timestamp(end)}
          </small>
        </span>
        <div className="transcript-local-switch">
          <button aria-pressed={!aligned} onClick={() => setAligned(false)}>
            {t('transcript.read')}
          </button>
          <button aria-pressed={aligned} onClick={() => setAligned(true)}>
            {t('transcript.align')}
          </button>
        </div>
      </div>
      {aligned ? (
        <div className="transcript-aligned">
          {lanes(block.units, tracks).map((row) => (
            <div
              className="transcript-paragraph transcript-aligned-speaker"
              key={transcriptWordKey(row[0])}
              data-aligned-track={row[0].track.id}
            >
              {speakerHeader(row[0], presentation)}
              <div className="transcript-aligned-lane">
                {lines.map((line, lineIndex) => (
                  <div
                    className="transcript-content-line"
                    key={lineIndex}
                    style={{
                      gridTemplateColumns: line.columns
                        .map((column) => `${column.width}px`)
                        .join(' '),
                    }}
                  >
                    {line.columns.map((column) => {
                      const selected = column.units.filter((unit) =>
                        row.some((item) => item.id === unit.id),
                      )
                      const boundary = selected.some(
                        (unit) =>
                          unit.outputStart !== null &&
                          !block.overlaps.some(
                            (interval) =>
                              unit.outputStart! >= interval.start &&
                              unit.outputEnd! <= interval.end,
                          ),
                      )
                      return (
                        <div
                          className="transcript-alignment-cell transcript-words"
                          key={column.units[0] ? transcriptWordKey(column.units[0]) : column.start}
                          data-anchor-start={column.start}
                          data-anchor-end={column.end}
                        >
                          <small
                            className="transcript-column-time"
                            contentEditable={false}
                            title={timestamp(column.start)}
                          >
                            ·
                          </small>
                          {renderWords(selected)}
                          {boundary && (
                            <small className="transcript-boundary-note" contentEditable={false}>
                              {t('transcript.spansBoundary')}
                            </small>
                          )}
                          {!selected.length &&
                            column.continuingTrackIds.includes(row[0].track.id) && (
                              <span
                                className="transcript-continuation"
                                contentEditable={false}
                                title={t('transcript.continuesHint')}
                                aria-label={t('transcript.continues')}
                              >
                                ···
                              </span>
                            )}
                        </div>
                      )
                    })}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        lanes(block.units, tracks).map((row) => (
          <ReadRow
            key={transcriptWordKey(row[0])}
            units={row}
            renderWords={renderWords}
            presentation={presentation}
          />
        ))
      )}
    </section>
  )
}
export function TranscriptDialogue({
  units,
  tracks,
  renderWords,
}: {
  units: TranscriptOccurrence[]
  tracks?: TrackContent[]
  renderWords: RenderWords
}) {
  const blocks = useMemo(() => buildDialogueBlocks(units, tracks), [units, tracks])
  const colors = useSpeakerColors()
  const catalog = useEditorStore((s) => s.session?.speakerIdentities)
  const presentation = { colors, catalog }
  return (
    <div className="transcript-dialogue">
      {blocks.map((block) =>
        block.overlaps.length ? (
          <OverlapCard
            key={block.id}
            block={block}
            tracks={tracks}
            renderWords={renderWords}
            presentation={presentation}
          />
        ) : (
          <ReadRow
            key={transcriptWordKey(block.units[0])}
            units={block.units}
            renderWords={renderWords}
            presentation={presentation}
          />
        ),
      )}
    </div>
  )
}
