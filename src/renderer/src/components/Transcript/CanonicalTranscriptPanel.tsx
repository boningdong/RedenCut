import { useTranscriptContextMenu } from './UseTranscriptContextMenu'
import { useTranscriptTrackContent } from '../../hooks/UseTrackContent'
import { TranscriptPlaybackControls } from './TranscriptPlaybackControls'
import { useTranscriptPlaybackFollow } from './UseTranscriptPlaybackFollow'
import { SpeechTaskPopover } from './SpeechTaskPopover'
import { TranscriptDisplaySwitch } from './TranscriptDisplaySwitch'
import { ContinuousTranscript } from './ContinuousTranscript'
import { hasValidatedTiming } from '../../domain/transcriptReliability'
import { TranscriptStatusFooter } from './TranscriptStatusFooter'
import { useTranslation } from '../../i18n/useTranslation'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RendererSpeechAnalysis } from '@shared/speech.types'
import { useTimelineStore } from '../../stores/TimelineStore'
import { useTranscriptStore } from '../../stores/transcript.store'
import { useEditorStore } from '../../stores/editor.store'
import {
  projectTranscript,
  transcriptWordKey,
  type TranscriptOccurrence,
} from '../../domain/transcriptProjection'
import {
  resolveTranscriptSelection,
  type OccurrenceSelection,
} from '../../domain/transcriptSelection'
import type { TranscriptPanelProps } from './TranscriptPanel'
import { TranscriptDialogue } from './TranscriptDialogue'
import { sameTranscriptWord } from './CanonicalTranscriptUnit'
import { shallow } from 'zustand/shallow'
import { TranscriptWordRow } from './TranscriptWordRow'
import { useTranscriptDocumentWords } from './UseTranscriptDocumentWords'
import { TranscriptBookmarkDocument } from '../Bookmarks/TranscriptBookmarkDocument'
import { preventTranscriptTextEdit } from './TranscriptInputBoundary'
import { handleTranscriptBookmarkShortcut } from '../../actions/BookmarkActions'
import type { PositionedBookmark } from '../../domain/TimelineBookmarks'
import { SpeakerLabels } from './SpeakerLabels'
import { speakerKey, unassignedSpeakerKey } from '../../domain/speakerPresentation'
import { useSpeakerColors } from '../../hooks/useSpeakerColors'
import './transcript.css'

type SessionSelection = OccurrenceSelection & { workspaceToken: string | undefined }

// Only reuse the rendered document. Menus, selection and playback resolve keys
// against the fresh projection in the parent, including visually identical edits.
const DialogueView = React.memo(
  function DialogueView({
    units,
    tracks,
    colors,
    bind,
    inlineBookmarks,
    isHighlighted,
  }: Required<Omit<React.ComponentProps<typeof TranscriptDialogue>, 'renderWords'>> &
    Omit<React.ComponentProps<typeof TranscriptWordRow>, 'color'> & { generation: number }) {
    return (
      <TranscriptDialogue
        units={units}
        tracks={tracks}
        colors={colors}
        renderWords={(row) => {
          if (!row.length) return null
          const first = row[0]
          const speaker = first.speakerId ?? first.contextSpeakerId
          return (
            <TranscriptWordRow
              units={row}
              bind={bind}
              color={speaker ? colors.get(speakerKey(first.analysis, speaker)) : undefined}
              inlineBookmarks={inlineBookmarks}
              isHighlighted={isHighlighted}
            />
          )
        }}
      />
    )
  },
  (a, b) => {
    if (
      a.generation !== b.generation ||
      a.bind !== b.bind ||
      a.isHighlighted ||
      b.isHighlighted ||
      !shallow(a.inlineBookmarks, b.inlineBookmarks) ||
      !shallow(a.colors, b.colors)
    )
      return false
    // Scope continuity also depends on intervening clips with no visible words.
    if (
      a.tracks.length !== b.tracks.length ||
      !a.tracks.every((track, i) => {
        const next = b.tracks[i]
        return (
          shallow({ ...track, clips: undefined }, { ...next, clips: undefined }) &&
          track.clips.length === next.clips.length &&
          track.clips.every((clip, j) => {
            const other = next.clips[j]
            return (
              clip === other ||
              shallow({ ...clip, redactions: undefined }, { ...other, redactions: undefined })
            )
          })
        )
      })
    )
      return false
    return (
      a.units.length === b.units.length &&
      a.units.every((u, i) => {
        const v = b.units[i]
        return (
          sameTranscriptWord(u, v) &&
          u.id === v.id &&
          u.scopeId === v.scopeId &&
          u.orderTime === v.orderTime &&
          u.outputStart === v.outputStart &&
          u.outputEnd === v.outputEnd &&
          u.contextSpeakerId === v.contextSpeakerId &&
          u.ambiguous === v.ambiguous
        )
      })
    )
  },
)

export function CanonicalTranscriptPanel({
  onSaveSpeakerIdentities,
  workspaceControls,
  onGenerate,
  onRun,
  isGenerating,
  generatingStatus,
  onCancel,
  onOpenSettings,
  onOpenDiagnostics,
  analyses,
}: TranscriptPanelProps & { analyses: RendererSpeechAnalysis[] }) {
  const { t } = useTranslation()
  const tracks = useTranscriptTrackContent()
  const generation = useTimelineStore((s) => s.projectGeneration)
  const setSelection = useEditorStore((s) => s.setSelection)
  const colors = useSpeakerColors()
  const displayMode = useTranscriptStore((s) => s.displayMode)
  const hidden = useTranscriptStore((s) => s.hiddenSpeakerKeys)
  const { units: allUnits, wordsByKey: allWordsByKey } = useMemo(
    () => projectTranscript(analyses, tracks),
    [analyses, tracks],
  )
  const unassignedSourceIds = useMemo(
    () => [
      ...new Set(
        allUnits
          .filter((u) => !u.speakerId && !u.contextSpeakerId)
          .map((u) => u.analysis.audioSourceId),
      ),
    ],
    [allUnits],
  )
  const units = useMemo(
    () =>
      displayMode === 'continuous' || !hidden.length
        ? allUnits
        : allUnits.filter((u) => {
            const speaker = u.speakerId ?? u.contextSpeakerId
            return !hidden.includes(
              speaker ? speakerKey(u.analysis, speaker) : unassignedSpeakerKey(u.analysis),
            )
          }),
    [allUnits, hidden, displayMode],
  )
  const container = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const byKey = useMemo(
    () =>
      units === allUnits
        ? allWordsByKey
        : new Map(units.map((unit) => [transcriptWordKey(unit), unit])),
    [allUnits, allWordsByKey, units],
  )
  const { elements, playback, bind, events } = useTranscriptDocumentWords(units, byKey)
  const jumpToPlayhead = useTranscriptPlaybackFollow(playback, byKey, scroll, elements, displayMode)
  const bookmarkSpeech = useCallback(
    () =>
      units.flatMap((unit) =>
        unit.unit.kind === 'speech' && unit.outputStart !== null && unit.outputEnd !== null
          ? [
              {
                id: transcriptWordKey(unit),
                start: unit.outputStart,
                end: unit.outputEnd,
                clipIds: unit.replacement
                  ? [unit.clip.id, unit.replacement.clip.id]
                  : [unit.clip.id],
              },
            ]
          : [],
      ),
    [units],
  )
  const [pending, setPending] = useState<SessionSelection | null>(null)
  useEffect(() => {
    setPending(null)
  }, [displayMode])
  const [scopeMessage, setScopeMessage] = useState<'hiddenSpeaker' | 'changedClip' | null>(null)
  const resolveNative = useCallback(() => {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null
    const range = selection.getRangeAt(0)
    if (!container.current?.contains(range.commonAncestorContainer)) return null
    const resolved = resolveTranscriptSelection(
      units.filter((u) => {
        const element = elements.current.get(transcriptWordKey(u))
        return element ? range.intersectsNode(element) : false
      }),
      tracks,
    )
    return resolved
      ? { ...resolved, workspaceToken: useEditorStore.getState().session?.workspaceToken }
      : null
  }, [elements, units, tracks])
  useEffect(() => {
    const change = () => {
      const selected = resolveNative()
      const ownedSelection = useTranscriptStore.getState().selectedTranscriptUnitIds.size > 0
      useTranscriptStore
        .getState()
        .setSelectedTranscriptUnitIds(new Set(selected?.requestedUnitIds ?? []))
      if (!selected?.editable || !selected.sourceRanges.length) {
        if (
          (selected || ownedSelection) &&
          useEditorStore.getState().selection?.origin === 'transcript'
        )
          setSelection(null)
        return
      }
      const { clip, track } = selected.occurrence
      setSelection({
        origin: 'transcript',
        trackId: track.id,
        start:
          clip.outputStart +
          Math.min(...selected.sourceRanges.map((r) => r.start)) -
          clip.sourceStart,
        end:
          clip.outputStart +
          Math.max(...selected.sourceRanges.map((r) => r.end)) -
          clip.sourceStart,
      })
      useTimelineStore.getState().setSelectedTrackId(track.id)
    }
    // After structural edits, refresh an owned range against the new snapshot.
    // Reading the browser selection with no owned range can force transcript layout.
    if (
      useTranscriptStore.getState().selectedTranscriptUnitIds.size ||
      useEditorStore.getState().selection?.origin === 'transcript'
    )
      change()
    document.addEventListener('selectionchange', change)
    return () => document.removeEventListener('selectionchange', change)
  }, [resolveNative, setSelection])
  const apply = useCallback(
    (selected: SessionSelection) => {
      if (!selected.editable) return
      const { track, clip, analysis } = selected.occurrence
      if (
        useTranscriptStore.getState().displayMode === 'speakers' &&
        selected.occurrences.some((u) => {
          const speaker = u.speakerId ?? u.contextSpeakerId
          return useTranscriptStore
            .getState()
            .hiddenSpeakerKeys.includes(
              speaker ? speakerKey(u.analysis, speaker) : unassignedSpeakerKey(u.analysis),
            )
        })
      ) {
        setPending(null)
        setScopeMessage('hiddenSpeaker')
        return
      }
      const current = useTimelineStore
        .getState()
        .tracks.find((t) => t.id === track.id)
        ?.clips.find((c) => c.id === clip.id)
      const revision = useTranscriptStore
        .getState()
        .analyses.find((a) => a.audioSourceId === analysis.audioSourceId)?.analysisRevisionId
      if (
        selected.workspaceToken !== useEditorStore.getState().session?.workspaceToken ||
        !current ||
        current.audioSourceId !== clip.audioSourceId ||
        current.sourceStart !== clip.sourceStart ||
        current.sourceEnd !== clip.sourceEnd ||
        current.outputStart !== clip.outputStart ||
        JSON.stringify(current.sourceOverrides) !== JSON.stringify(clip.sourceOverrides) ||
        revision !== analysis.analysisRevisionId
      ) {
        setPending(null)
        setScopeMessage('changedClip')
        return
      }
      const timeline = useTimelineStore.getState()
      if (!timeline.redactTranscriptRange(track.id, selected.clips, selected.sourceRanges[0])) {
        setPending(null)
        setScopeMessage(
          useTimelineStore.getState().clipEditBlock === timeline.clipEditBlock
            ? 'changedClip'
            : null,
        )
        return
      }
      window.getSelection()?.removeAllRanges()
      setSelection(null)
      setPending(null)
      setScopeMessage(null)
    },
    [setSelection],
  )
  const contextMenu = useTranscriptContextMenu(byKey, () => {
    const selected = resolveNative()
    return selected
      ? () => {
          if (selected.expanded || !selected.editable) setPending(selected)
          else apply(selected)
        }
      : null
  })
  const keyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return
    const target = event.target as HTMLElement
    if (
      target.closest('button, input, select, textarea') ||
      target.closest('[contenteditable]') !== event.currentTarget
    )
      return
    if (event.metaKey || event.ctrlKey) return
    if (handleTranscriptBookmarkShortcut(event)) return
    if (event.code === 'Space') {
      event.preventDefault()
      return
    }
    if (['KeyM', 'Delete', 'Backspace'].includes(event.code)) {
      event.preventDefault()
      event.stopPropagation()
      const selected = resolveNative()
      if (!selected) return
      if (selected.expanded || !selected.editable) setPending(selected)
      else apply(selected)
    } else if (event.key.length === 1) event.preventDefault()
  }
  const isHighlighted = useCallback(
    (unit: TranscriptOccurrence) =>
      Boolean(
        pending?.occurrence.track.id === (unit.replacement?.track.id ?? unit.track.id) &&
        pending.clips.some((clip) => clip.id === (unit.replacement?.clip.id ?? unit.clip.id)) &&
        pending.resolvedUnitIds.includes(unit.unit.id),
      ),
    [pending],
  )
  const renderWords =
    (inlineBookmarks: ReadonlyMap<string, PositionedBookmark[]>) =>
    (row: TranscriptOccurrence[]) => {
      if (!row.length) return null
      return (
        <TranscriptWordRow
          units={row}
          bind={bind}
          inlineBookmarks={inlineBookmarks}
          isHighlighted={pending ? isHighlighted : undefined}
        />
      )
    }
  const pendingText = (ids: string[]) =>
    pending?.occurrence.analysis.transcript.units
      .filter((u) => ids.includes(u.id))
      .map((u) => u.text)
      .join('') ?? ''
  return (
    <div className="canonical-transcript-panel">
      <div className="transcript-controls">
        {workspaceControls}
        <span className="feature-title">{t('transcript.title')}</span>
        <span className="panel-count">{t('common.trackCount', { count: tracks.length })}</span>
        <span className="transport-separator" aria-hidden="true" />
        <SpeakerLabels
          toolbarActions={<TranscriptDisplaySwitch />}
          showTags={displayMode === 'speakers'}
          onSave={onSaveSpeakerIdentities}
          analyses={analyses}
          isGenerating={isGenerating}
          unassignedSourceIds={unassignedSourceIds}
        />
        <SpeechTaskPopover
          tracks={tracks}
          analyses={analyses}
          isGenerating={isGenerating}
          onRun={
            onRun ?? ((scope) => onGenerate(scope.kind === 'track' ? scope.trackId : undefined))
          }
        />
      </div>
      <div className="transcript-viewport">
        <TranscriptBookmarkDocument
          tracks={tracks}
          speech={bookmarkSpeech}
          elements={elements}
          documentRef={container}
          scrollRef={scroll}
        >
          {(inlineBookmarks) => {
            const render = renderWords(inlineBookmarks)
            return (
              <div
                ref={container}
                contentEditable
                suppressContentEditableWarning
                role="region"
                aria-label={t('transcript.title')}
                data-testid="canonical-transcript"
                onBeforeInput={preventTranscriptTextEdit}
                onPaste={preventTranscriptTextEdit}
                onDrop={preventTranscriptTextEdit}
                onKeyDown={keyDown}
                onContextMenu={contextMenu.open}
                {...events}
                className="transcript-document"
              >
                {displayMode === 'continuous' ? (
                  <ContinuousTranscript units={units} tracks={tracks} renderWords={render} />
                ) : (
                  <DialogueView
                    units={units}
                    tracks={tracks}
                    generation={generation}
                    colors={colors}
                    bind={bind}
                    inlineBookmarks={inlineBookmarks}
                    isHighlighted={pending ? isHighlighted : undefined}
                  />
                )}
                {!units.length && (
                  <p>
                    {t(
                      allUnits.length ? 'transcript.allSpeakersHidden' : 'transcript.emptyTimeline',
                    )}
                  </p>
                )}
              </div>
            )
          }}
        </TranscriptBookmarkDocument>
        <TranscriptPlaybackControls onJump={jumpToPlayhead} />
      </div>
      <TranscriptStatusFooter
        isGenerating={isGenerating}
        status={generatingStatus}
        textReady={allUnits.some((u) => u.unit.kind === 'speech' && u.outputStart !== null)}
        onCancel={onCancel}
        onOpenSettings={onOpenSettings}
        onOpenDiagnostics={onOpenDiagnostics}
        needsTimingReview={allUnits.some((u) => u.unit.kind === 'speech' && u.outputStart === null)}
      >
        {!isGenerating && analyses.some((analysis) => analysis.diarizationStatus === 'pending') && (
          <div role="status">{t('transcript.pendingSpeakers')}</div>
        )}
      </TranscriptStatusFooter>
      {contextMenu.menu}
      {contextMenu.error}
      {scopeMessage && (
        <div role="status" className="transcript-confirmation">
          {t(`transcript.${scopeMessage}`)}
        </div>
      )}
      {pending && (
        <div role="status" className="transcript-confirmation">
          {pending.scopeConflict
            ? t('transcript.scopeConflict')
            : !hasValidatedTiming(pending.occurrence.analysis)
              ? t('transcript.unverifiedHint')
              : pending.expanded
                ? t('transcript.expandedRedaction', {
                    requested: pendingText(pending.requestedUnitIds),
                    resolved: pendingText(pending.resolvedUnitIds),
                  })
                : pending.unalignedUnitIds.length
                  ? t('transcript.unalignedSelection')
                  : t('transcript.punctuationSelection')}
          <div>
            {pending.editable && (
              <button onClick={() => apply(pending)}>{t('transcript.confirmRedaction')}</button>
            )}
            <button onClick={() => setPending(null)}>{t('common.cancel')}</button>
          </div>
        </div>
      )}
    </div>
  )
}
