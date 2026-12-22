import { clipFinish } from '@shared/ClipTime'
import { HINT_DURATION_MS } from '../../FeedbackDuration'
import { WaveformPreparationStatus } from './WaveformPreparationStatus'
import { TimelineScrollbar } from './TimelineScrollbar'
import { TimelinePlaybackControls } from './TimelinePlaybackControls'
import { getMixRangeState, isExactMixReplacement } from './MixRangeState'
import { runMixDialogEdit } from './MixEditResult'
import { RangeSelectionHandles } from './RangeSelectionHandles'
import { LinkedClipWaveform } from './LinkedClipWaveform'
import { MixLinkDialog } from './MixLinkDialog'
import { SourceOverridePopover } from './SourceOverridePopover'
import { MixClipWaveform } from './MixClipWaveform'
import { useCommandMenu, openWithArrow } from '../ui/MenuTrigger'
import { EditorContextMenu } from '../ui/EditorContextMenu'
import { useTimelineContextMenu } from './UseTimelineContextMenu'
import { useClipFadeEditor } from './UseClipFadeEditor'
import './ClipFades.css'
import { TimelineRuler } from './TimelineRuler'
import { useDelayEditor } from './UseDelayEditor'
import { DelayControls, DelayFlag } from './DelayControls'
import { FindPauses } from '../Pauses/FindPauses'
import { DelayLayer } from './DelayLayer'
import { resolveTrackThemeColors } from '../../themes/TrackThemeColors'
import { useThemeStore } from '../../stores/theme.store'
import { useRangeSelection } from './UseRangeSelection'
import { TimelineSelectionOverlay } from './TimelineSelectionOverlay'
import { useTranslation } from '../../i18n/useTranslation'
import { SnapControl } from './SnapControl'
// ─────────────────────────────────────────────────────────────────────────────
// WaveformView — multi-track
//
// Layout:
//   ┌─ [90px headers column] ─ [scrollable timeline viewport] ──────────────┐
//   │  zoom controls           ruler (#waveform-timeline)                    │
//   │  TrackHeader 1           clip lane 1                                   │
//   │  TrackHeader 2           clip lane 2                                   │
//   │                          global playhead (abs, inside content)         │
//   └──────────────────────────────────────────────────────────────────────── ┘
//   └─ + Add Track ─────────────────────────────────────────────────────────── ┘
//
// Zoom:
//   At zoomLevel=1 the audio extent fills the viewport.
//   Overview fits the current timeline plus a fixed source-based margin; trailing scroll space remains.
//
// Architecture:
//   • One shared binary waveform provider for each AudioSourceId.
//   • Only the source interval intersecting the viewport is drawn to canvas.
//   • Clips, ruler and previews share pixel-per-second geometry.
//   • Gesture previews remain transient until one guarded timeline commit.
//   • The playhead overlay remains independent from static waveform pixels.
//
// Log prefix: [WaveformView]
// ─────────────────────────────────────────────────────────────────────────────

import { splitAtPlayhead, muteSelection, deleteSelection } from '../../actions/timelineActions'
import { Icon } from '../ui/Icon'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AudioSourceId, Clip } from '@shared/ProjectTypes'
import { getAudioPlayerInstance } from '@shared/PlayerTypes'
import { useEditorStore } from '../../stores/editor.store'
import { useConfirmation } from '../ui/UseConfirmation'
import { reportClipEditBlock, useTimelineStore } from '../../stores/TimelineStore'
import { lockedMixClipId } from '../../domain/MixLinkEdits'
import { useTranscriptStore } from '../../stores/transcript.store'
import { usePlaybackStore } from '../../stores/PlaybackStore'
import { ClipView } from './ClipView'
import { ClipDragPreview } from './ClipDragPreview'
import { useClipInteraction } from './UseClipInteraction'
import { useTimelineClipboardStore } from '../../stores/TimelineClipboardStore'
import { copyClips, cutClips, pasteClips, duplicateClips } from '../../actions/ClipClipboardActions'
import './ClipEditing.css'
import type { WaveformDataProvider } from './WaveformDataProvider'
import { TrackHeader } from './TrackHeader'
import { useTrackWaveformDisplays } from './UseTrackWaveformDisplays'
import { useWaveformDisplayStore, fittedWaveformScale } from './WaveformDisplayState'
import { getTimelineContentWidth } from './TimelineViewportGeometry'
import { RulerBookmarks } from '../Bookmarks/BookmarkList'
import { useBookmarks } from '../../hooks/UseBookmarks'
import { useTimelineZoom } from './UseTimelineZoom'
import { useTimelinePlaybackNavigation } from './UseTimelinePlaybackNavigation'
import { useRedactionPresentation } from './UseRedactionPresentation'
import { buildRedactionOverview } from './RedactionOverviewGeometry'
import { OVERVIEW_BAND_INSET, RedactionOverview } from './RedactionOverview'
import { useAudioDrop, type WaveformAudioDrop } from './UseAudioDrop'

interface WaveformViewProps {
  workspaceControls?: React.ReactNode
  audioDetails?: React.ReactNode
  duration: number
  providersBySource: ReadonlyMap<AudioSourceId, WaveformDataProvider>
  isImporting?: boolean
  onAddTrack(): void
  onAudioDrop?: (drop: WaveformAudioDrop) => Promise<boolean>
}

// Layout constants
const HEADER_WIDTH = 190 // px — header column width
const RULER_HEIGHT = 28 // px — ruler row height
const LANE_HEIGHT = 92 // px — ordinary clip lane height
const MIX_LANE_HEIGHT = 108 // linked master has room for source presentation
const VERTICAL_WHEEL_DRIFT_PX = 5

function TimelinePlayhead({ pxPerSec }: { pxPerSec: number }) {
  const currentTime = usePlaybackStore((state) => state.currentTime)
  return (
    <div
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: currentTime * pxPerSec,
        width: 1,
        backgroundColor: 'var(--color-playhead)',
        pointerEvents: 'none',
        zIndex: 30,
      }}
    />
  )
}

function TimelineSplitButton({
  clip,
  label,
  title,
  onClick,
}: {
  clip?: Clip
  label: string
  title: string
  onClick: () => void
}) {
  const insideClip = usePlaybackStore(({ currentTime }) =>
    Boolean(clip && currentTime > clip.outputStart && currentTime < clipFinish(clip)),
  )
  return (
    <button
      aria-label={label}
      title={title}
      disabled={!insideClip || !getAudioPlayerInstance()}
      onClick={onClick}
    >
      <Icon name="split" />
    </button>
  )
}

export function WaveformView({
  workspaceControls,
  audioDetails,
  duration: sourceDuration,
  providersBySource,
  onAddTrack,
  onAudioDrop,
  isImporting = false,
}: WaveformViewProps) {
  const { t } = useTranslation()
  const clipboardAvailable = useTimelineClipboardStore((state) => state.contents !== null)
  const [effectsRequest, requestEffects] = useState<{ trackId: string }>()
  const [mixFeedback, setMixFeedback] = useState<{ text: string }>()
  const showMixFeedback = (text: string) => setMixFeedback({ text })
  useEffect(() => {
    if (!mixFeedback) return
    const timer = window.setTimeout(() => {
      setMixFeedback((current) => (current === mixFeedback ? undefined : current))
    }, HINT_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [mixFeedback])
  const [actionFailed, setActionFailed] = useState(false)
  const block = useTimelineStore((s) => s.clipEditBlock)
  const baseTracks = useTimelineStore((s) => s.tracks)
  const delay = useDelayEditor(baseTracks)
  const tracks = delay.tracks
  const themeTrackColors = useThemeStore((state) => state.theme.trackColors)
  const trackColors = useMemo(
    () => resolveTrackThemeColors(tracks, themeTrackColors),
    [tracks, themeTrackColors],
  )
  const waveformDisplays = useTrackWaveformDisplays(baseTracks, providersBySource)
  const waveformScales = useWaveformDisplayStore((s) => s.scales)
  const waveformGainPreviews = useWaveformDisplayStore((s) => s.gainPreviews)
  const fitWaveform = async (trackId: string) => {
    const track = tracks.find((item) => item.id === trackId)
    if (!track) return
    const workspace = useEditorStore.getState().session?.workspaceToken
    const display = waveformDisplays.get(trackId)
    const peaks =
      display?.peak !== undefined
        ? [display.peak]
        : await Promise.all(
            track.clips.map(async (clip) => {
              const peak = await (providersBySource.get(clip.audioSourceId)?.getPeak?.() ??
                Promise.resolve(1))
              return peak * Math.abs(clip.gain)
            }),
          )
    if (useEditorStore.getState().session?.workspaceToken !== workspace) return
    const child = tracks.some((item) => item.mixLink?.stemTrackIds.includes(trackId))
    const gain = child ? 1 : 10 ** ((waveformGainPreviews[trackId] ?? track.gainDb ?? 0) / 20)
    useWaveformDisplayStore
      .getState()
      .setScale(trackId, fittedWaveformScale(Math.max(0, ...peaks) * gain))
  }
  const [mixDialogId, setMixDialogId] = useState<string | null>(null)
  const [collapsedMixes, setCollapsedMixes] = useState<string[]>([])
  const [editingReplacement, setEditingReplacementState] = useState<
    { start: number; end: number; trackId: string } | undefined
  >()
  const editingReplacementRef = useRef(editingReplacement)
  const setEditingReplacement = useCallback((next: typeof editingReplacement) => {
    editingReplacementRef.current = next
    setEditingReplacementState(next)
  }, [])
  const [replacementOpen, setReplacementOpen] = useState(false)
  const replacementAnchor = useRef<HTMLButtonElement>(null)
  const closeReplacement = useCallback(() => {
    setReplacementOpen(false)
    replacementAnchor.current?.focus({ preventScroll: true })
    const applied = editingReplacementRef.current
    const selected = useEditorStore.getState().selection
    if (applied && selected?.trackId === applied.trackId)
      useEditorStore
        .getState()
        .setSelection({ ...selected, start: applied.start, end: applied.end })
    replacementAnchor.current?.focus({ preventScroll: true })
  }, [])
  const childIds = new Set(tracks.flatMap((track) => track.mixLink?.stemTrackIds ?? []))
  const visibleTracks = tracks
    .filter((track) => !childIds.has(track.id))
    .flatMap((track) => [
      track,
      ...(collapsedMixes.includes(track.id)
        ? []
        : tracks.filter((child) => track.mixLink?.stemTrackIds.includes(child.id))),
    ])
  const mixDialogTrack = tracks.find((track) => track.id === mixDialogId)
  const projectGeneration = useTimelineStore((s) => s.projectGeneration)
  const audioSources = useTimelineStore((s) => s.audioSources)
  const removeTrack = useTimelineStore((s) => s.removeTrack)
  const selectedClipIds = useTimelineStore((s) => s.selectedClipIds)
  const insertMode = useTimelineStore((s) => s.insertMode)
  const selectedClipId = useTimelineStore((s) => s.selectedClipId)
  const timelineSelection = useTimelineStore((s) => s.timelineSelection)
  const setSelectedTrackId = useTimelineStore((s) => s.setSelectedTrackId)

  // Duration = furthest output end across all clips on all tracks.
  // Falls back to the source duration when there are no clips.
  // This ensures the ruler and seek mapping always cover the full timeline,
  // even after the original track is removed or a longer clip is added.
  const maxClipEnd = tracks
    .flatMap((t) => t.clips)
    .reduce((max, c) => Math.max(max, clipFinish(c)), 0)
  const duration = Math.max(sourceDuration, maxClipEnd)
  const bookmarks = useBookmarks()
  const rulerExtent = Math.max(duration, bookmarks[bookmarks.length - 1]?.time ?? 0)
  const fitKey = `${projectGeneration}:${audioSources.map((source) => source.id).join(',')}`
  const initialExtent = duration
  const [fitBasis, setFitBasis] = useState({ key: fitKey, duration: initialExtent })
  if (fitBasis.key !== fitKey || (fitBasis.duration === 0 && initialExtent > 0)) {
    setFitBasis({ key: fitKey, duration: initialExtent })
  }

  const hasTranscriptSelection = useTranscriptStore(
    (state) => state.selectedTranscriptUnitIds.size > 0,
  )
  const transcriptEditHint = t('waveform.transcriptHint')
  const audioPanel = useRef<HTMLDivElement>(null)
  const mixToolbarAction = useRef<HTMLButtonElement>(null)
  const hasMixToolbar = tracks.some((track) => track.mixLink)
  useLayoutEffect(() => {
    const panel = audioPanel.current
    const action = mixToolbarAction.current
    if (!hasMixToolbar || !panel || !action) return

    const updateInset = () =>
      panel.style.setProperty(
        '--timeline-mix-action-inset',
        `${panel.getBoundingClientRect().right - action.getBoundingClientRect().left}px`,
      )
    updateInset()
    const observer = new ResizeObserver(updateInset)
    observer.observe(action)
    return () => {
      observer.disconnect()
      panel.style.removeProperty('--timeline-mix-action-inset')
    }
  }, [hasMixToolbar])
  const focusTimeline = useCallback(() => {
    window.getSelection()?.removeAllRanges()
    useTranscriptStore.getState().setSelectedTranscriptUnitIds(new Set())
    useEditorStore.getState().setSelection(null)
    audioPanel.current?.focus({ preventScroll: true })
  }, [])
  const clipFades = useClipFadeEditor(audioPanel, tracks, projectGeneration)
  const clipActions = useCommandMenu()
  const contextMenu = useTimelineContextMenu(
    focusTimeline,
    () => setActionFailed(true),
    clipFades.menuFor,
  )
  const selection = useEditorStore((s) => s.selection)
  const replacementTrack =
    selection?.origin === 'timeline'
      ? tracks.find((track) => track.id === selection.trackId && track.mixLink)
      : undefined
  useEffect(() => {
    if (
      !selection ||
      !replacementTrack ||
      (editingReplacement && selection.trackId !== editingReplacement.trackId)
    ) {
      setEditingReplacement(undefined)
      setReplacementOpen(false)
    } else if (
      editingReplacement &&
      !isExactMixReplacement(replacementTrack, editingReplacement.start, editingReplacement.end)
    ) {
      setEditingReplacement(undefined)
      setReplacementOpen(false)
      useEditorStore.getState().setSelection(null)
    }
  }, [selection, replacementTrack, editingReplacement, setEditingReplacement])
  const replacementLabel = t(
    editingReplacement ? 'waveform.editReplacement' : 'waveform.replaceAudio',
  )
  const hasTrackRange = Boolean(
    selection?.trackId && tracks.some((track) => track.id === selection.trackId),
  )
  const clips = tracks.flatMap((track) => track.clips)
  const selectedClip = clips.find((clip) => clip.id === selectedClipId)
  const hasClipSelection =
    timelineSelection?.kind === 'clip' &&
    (!selection || selection.origin === 'clip') &&
    !hasTranscriptSelection
  const lockSelection = new Set(hasClipSelection ? selectedClipIds : [])
  const lockTargets = lockSelection.size
    ? clips.filter((clip) => lockSelection.has(clip.id) && !childIds.has(clip.trackId))
    : []
  const allTargetsLocked = lockTargets.length > 0 && lockTargets.every((clip) => clip.locked)
  const lockLabel = allTargetsLocked
    ? t(lockTargets.length > 1 ? 'clipProtection.unlockClips' : 'clipProtection.unlockClip')
    : t(lockTargets.length > 1 ? 'clipProtection.lockClips' : 'clipProtection.lockClip')

  const rulerHover = useRef<HTMLDivElement>(null)
  const setRulerHoverX = useCallback((x: number | null) => {
    const guide = rulerHover.current
    if (!guide) return
    guide.hidden = x === null
    guide.toggleAttribute('data-ruler-hover', x !== null)
    if (x !== null) guide.style.left = `${x}px`
  }, [])
  const [altPressed, setAltPressed] = useState(false)
  const [pointerOwner, setPointerOwner] = useState<'clip' | 'redaction' | null>(null)
  const suppressEdgeClick = useRef(false)
  const mixHandlePointer = useRef<number | null>(null)
  useEffect(() => {
    const key = (event: KeyboardEvent) => setAltPressed(event.altKey)
    const blur = () => {
      setRulerHoverX(null)
      setAltPressed(false)
      setPointerOwner(null)
    }
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', key)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', key)
      window.removeEventListener('blur', blur)
    }
  }, [setRulerHoverX])

  // ── Zoom ──────────────────────────────────────────────────────────────────
  const [viewport, setViewport] = useState({ scrollLeft: 0, width: 800 })
  const scrollViewportRef = useRef<HTMLDivElement>(null)
  const scrollBodyRef = useRef<HTMLDivElement>(null)
  const newTrackDropRef = useRef<HTMLDivElement>(null)

  // Keep waveform requests bounded to the scrolling viewport. Scroll events are
  // coalesced so they can trigger at most one React update per browser frame.
  useEffect(() => {
    const el = scrollViewportRef.current
    if (!el) return
    let scrollFrame: number | null = null
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? el.clientWidth
      setViewport((current) => {
        const next = { scrollLeft: el.scrollLeft, width }
        return current.scrollLeft === next.scrollLeft && current.width === next.width
          ? current
          : next
      })
    })
    const onScroll = () => {
      if (scrollFrame !== null) return
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = null
        setViewport((current) => {
          const next = { scrollLeft: el.scrollLeft, width: current.width }
          return current.scrollLeft === next.scrollLeft ? current : next
        })
      })
    }
    ro.observe(el)
    el.addEventListener('scroll', onScroll)
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', onScroll)
      if (scrollFrame !== null) cancelAnimationFrame(scrollFrame)
    }
  }, [])

  // basePxPerSec: fills viewport at zoom=1. Falls back to 100 when duration unknown.
  const basePxPerSec =
    fitBasis.duration > 0 && viewport.width > 0 ? viewport.width / fitBasis.duration : 100
  const updateViewportScroll = useCallback((scrollLeft: number) => {
    setViewport((current) =>
      current.scrollLeft === scrollLeft ? current : { ...current, scrollLeft },
    )
  }, [])
  const { zoomLevel, zoomBy, canZoomIn, canZoomOut } = useTimelineZoom({
    viewportRef: scrollViewportRef,
    basePxPerSec,
    duration: rulerExtent,
    audioDuration: audioSources.reduce(
      (longest, source) => Math.max(longest, source.metadata.durationSeconds),
      0,
    ),
    viewportWidth: viewport.width,
    onScrollChange: updateViewportScroll,
  })
  const pxPerSec = basePxPerSec * zoomLevel
  const rulerScale = rulerExtent ? pxPerSec : (viewport.width || 900) / 60
  const audioDrop = useAudioDrop({
    body: scrollBodyRef,
    viewport: scrollViewportRef,
    newTrack: newTrackDropRef,
    pxPerSec: rulerScale,
    tracks,
    projectGeneration,
    disabled: isImporting,
    onDrop: onAudioDrop,
  })
  const droppingNewTrack = audioDrop?.placement.kind === 'new-track'
  const redactionPresentation = useRedactionPresentation(
    tracks,
    pxPerSec,
    projectGeneration,
    timelineSelection?.kind === 'redaction' ? timelineSelection : null,
    viewport,
  )
  const {
    details: redactionDetails,
    overlaps: overlappingClips,
    onPin: onRedactionPin,
  } = redactionPresentation
  const redactionOverviews = useMemo(() => {
    const children = new Set(tracks.flatMap((track) => track.mixLink?.stemTrackIds ?? []))
    return new Map(
      tracks
        .filter(
          (track) =>
            !children.has(track.id) &&
            track.clips.some(
              (clip) =>
                clip.redactions?.length &&
                redactionDetails.get(clip.id)?.ids.size !== clip.redactions.length,
            ),
        )
        .map((track) => [
          track.id,
          buildRedactionOverview({
            clips: track.clips,
            details: redactionDetails,
            overlappingClips: !!overlappingClips.get(track.id),
            scale: pxPerSec,
            scrollLeft: viewport.scrollLeft,
            width: viewport.width,
          }),
        ]),
    )
  }, [tracks, redactionDetails, overlappingClips, pxPerSec, viewport])

  const navigation = useTimelinePlaybackNavigation(
    scrollViewportRef,
    pxPerSec,
    projectGeneration,
    maxClipEnd > 0,
    updateViewportScroll,
  )
  const { stopFollowing } = navigation

  const interaction = useClipInteraction({
    containerRef: audioPanel,
    viewportRef: scrollViewportRef,
    pxPerSec,
    focusTimeline,
    onEditingDrag: stopFollowing,
  })
  const rangeInteraction = useRangeSelection({
    pxPerSec,
    duration,
    focusTimeline,
    onEditingDrag: stopFollowing,
  })
  const isClipActive = interaction.isActive
  const isRangeActive = rangeInteraction.isActive
  const isInteracting = useCallback(
    () => isClipActive() || isRangeActive(),
    [isClipActive, isRangeActive],
  )

  const handleZoomIn = useCallback(() => {
    if (!isInteracting()) zoomBy(2)
  }, [isInteracting, zoomBy])
  const handleZoomOut = useCallback(() => {
    if (!isInteracting()) zoomBy(1 / 2)
  }, [isInteracting, zoomBy])

  // ── Scroll-to-zoom (imperative — must be non-passive to call preventDefault) ──
  useEffect(() => {
    const el = scrollViewportRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (isInteracting()) {
        e.preventDefault()
        return
      }
      const isPixelWheel = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL
      const horizontal = Math.abs(e.deltaX)
      const vertical = Math.abs(e.deltaY)
      const isPinch = e.ctrlKey && vertical > 0
      const isVerticalDrift = isPixelWheel && vertical <= VERTICAL_WHEEL_DRIFT_PX
      if (!isPinch && horizontal > 0 && (horizontal > vertical || isVerticalDrift)) {
        // For mixed trackpad input, apply only X so Y cannot scroll the surrounding track list.
        if (isPixelWheel && vertical > 0) {
          e.preventDefault()
          el.scrollLeft += e.deltaX
        }
        stopFollowing()
        return
      }
      // Vertical scroll / pinch → zoom
      e.preventDefault()
      if (e.deltaY === 0) return
      const factor = e.deltaY > 0 ? 1 / 1.2 : 1.2
      zoomBy(factor, e.clientX)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [isInteracting, stopFollowing, zoomBy])

  // ── Shared playhead position ──────────────────────────────────────────────

  // ── Seek on lane/ruler click ───────────────────────────────────────────────
  const handleLaneClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, trackId?: string) => {
      focusTimeline()
      if (trackId) setSelectedTrackId(trackId)
      const rect = e.currentTarget.getBoundingClientRect()
      const t = Math.min(duration, Math.max(0, (e.clientX - rect.left) / pxPerSec))
      getAudioPlayerInstance()?.seekTo(t)
    },
    [duration, focusTimeline, pxPerSec, setSelectedTrackId],
  )

  // ── Remove track ─────────────────────────────────────────────────────────
  const { confirmAction, confirmation } = useConfirmation()
  const handleRemoveTrack = useCallback(
    async (trackId: string) => {
      const affected = tracks.some((track) =>
        track.clips.some((clip) =>
          clip.sourceOverrides?.some((override) => override.stemTrackIds.includes(trackId)),
        ),
      )
      if (
        affected &&
        (!(await confirmAction('remove')) || useTimelineStore.getState().tracks !== tracks)
      )
        return
      if (removeTrack(trackId)) useTranscriptStore.getState().removeWordsForTrack(trackId)
    },
    [removeTrack, tracks, confirmAction],
  )

  const previewClips = new Map(
    interaction.preview?.tracks.flatMap((track) =>
      track.clips.map((clip) => [clip.id, clip] as const),
    ) ?? [],
  )
  const previewEnd =
    interaction.preview?.tracks
      .flatMap((track) => track.clips)
      .reduce((end, clip) => Math.max(end, clipFinish(clip)), duration) ?? duration

  const contentWidth = getTimelineContentWidth(
    Math.max(previewEnd, rulerExtent),
    pxPerSec,
    viewport.width,
  )
  const rulerDuration = rulerExtent > 0 ? contentWidth / pxPerSec : 60

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div
      className="audio-panel-view"
      ref={audioPanel}
      tabIndex={-1}
      data-redaction-bypass={pointerOwner ? pointerOwner === 'clip' : altPressed}
      onPointerDownCapture={(e) => {
        setActionFailed(false)
        if (e.button !== 0) return
        suppressEdgeClick.current = false
        const target = e.target as HTMLElement
        mixHandlePointer.current = target.closest('[data-range-handle]') ? e.pointerId : null
        if (target.closest('.waveform-clip'))
          setPointerOwner(!e.altKey && target.closest('.clip-redaction') ? 'redaction' : 'clip')
      }}
      onPointerUpCapture={(e) => {
        suppressEdgeClick.current =
          pointerOwner === 'redaction' && (e.target as Element).matches('.redaction-edge')
        setPointerOwner(null)
      }}
      onClickCapture={(e) => {
        if (e.detail === 0) return
        // A release outside a resize grip can send its click to the common ancestor (the lane).
        // Consume that click even when the resize was disabled, cancelled, or already committed.
        const pointerId = 'pointerId' in e.nativeEvent ? e.nativeEvent.pointerId : undefined
        if (
          mixHandlePointer.current !== null &&
          (pointerId === undefined || mixHandlePointer.current === pointerId)
        ) {
          mixHandlePointer.current = null
          e.preventDefault()
          e.stopPropagation()
          return
        }
        if (!suppressEdgeClick.current) return
        suppressEdgeClick.current = false
        if (!(e.target as Element).closest('.clip-redaction')) e.stopPropagation()
      }}
      onPointerCancelCapture={() => setPointerOwner(null)}
      onLostPointerCapture={() => setPointerOwner(null)}
    >
      {contextMenu.menu}
      {contextMenu.renameDialog}
      {clipFades.surface}
      <div className="feature-toolbar">
        {workspaceControls}
        <span className="feature-title">{t('waveform.audio')}</span>
        <span className="panel-count">{t('common.trackCount', { count: tracks.length })}</span>
        <span className="transport-separator" />
        <TimelineSplitButton
          label={t('waveform.split')}
          title={hasTranscriptSelection ? transcriptEditHint : t('waveform.splitHint')}
          clip={selectedClipIds.length === 1 && !hasTranscriptSelection ? selectedClip : undefined}
          onClick={splitAtPlayhead}
        />
        <button
          aria-label={t(selectedClipId ? 'waveform.mute' : 'waveform.redact')}
          title={
            hasTranscriptSelection
              ? transcriptEditHint
              : t(selectedClipId ? 'waveform.mute' : 'waveform.redactHint')
          }
          disabled={hasTranscriptSelection || (!hasTrackRange && !selectedClipId)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={muteSelection}
        >
          {selectedClipId ? (
            <Icon name="mute" />
          ) : (
            <svg
              width="17"
              height="17"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <rect x="2" y="4" width="16" height="12" rx="1" />
              <path d="M2 10l6-6M2 16 14 4M8 16 18 6m-4 10 4-4" />
            </svg>
          )}
        </button>
        <DelayControls editor={delay} disabled={hasTranscriptSelection} />
        <FindPauses disabled={!!delay.active} />
        <button
          aria-label={t('waveform.delete')}
          title={hasTranscriptSelection ? transcriptEditHint : t('waveform.deleteHint')}
          disabled={
            hasTranscriptSelection || (!timelineSelection && !selectedClipId && !hasTrackRange)
          }
          onMouseDown={(event) => event.preventDefault()}
          onClick={deleteSelection}
        >
          <Icon name="trash" />
        </button>
        <button
          {...clipActions.trigger}
          aria-label={t('waveform.clipActions')}
          title={t('waveform.clipActions')}
        >
          ···
        </button>
        {clipActions.menu && (
          <EditorContextMenu
            {...clipActions.menu}
            label={t('waveform.clipActions')}
            onClose={clipActions.close}
            items={(
              [
                ['copyClips', copyClips, 'copy'],
                ['cutClips', cutClips, 'split'],
                ['pasteClips', pasteClips, 'paste'],
                ['duplicateClips', duplicateClips, 'duplicate'],
              ] as const
            ).map(([key, action, icon]) => ({
              id: key,
              label: t(`waveform.${key}`),
              icon,
              disabled:
                hasTranscriptSelection ||
                (key === 'pasteClips' ? !clipboardAvailable : !selectedClipIds.length),
              action: () => {
                const before = useTimelineStore.getState().clipEditBlock
                setActionFailed(!action() && useTimelineStore.getState().clipEditBlock === before)
                audioPanel.current?.focus()
              },
            }))}
          />
        )}
        <span className="transport-separator" />
        <button
          type="button"
          className="clip-fade-symbol clip-fade-toolbar"
          aria-label={t('clipFades.effects')}
          title={t('clipFades.effects')}
          aria-haspopup="menu"
          aria-expanded={clipFades.toolbarMenuOpen}
          onKeyDown={(event) =>
            openWithArrow(event, (last) => {
              if (selectedClip) clipFades.openMenu(selectedClip, event.currentTarget, false, last)
            })
          }
          disabled={
            !selectedClip ||
            selectedClipIds.length !== 1 ||
            childIds.has(selectedClip.trackId) ||
            hasTranscriptSelection
          }
          onClick={(event) => {
            if (selectedClip) clipFades.openMenu(selectedClip, event.currentTarget)
          }}
        >
          fx
        </button>
        <button
          type="button"
          aria-label={lockLabel}
          title={lockLabel}
          disabled={!lockTargets.length}
          onClick={() =>
            useTimelineStore.getState().setClipsLocked(
              lockTargets.map((clip) => clip.id),
              !allTargetsLocked,
            )
          }
        >
          <Icon name={allTargetsLocked ? 'lock' : 'lockOpen'} />
        </button>
        <span className="transport-separator" />
        <SnapControl key={projectGeneration} />
        <button
          className="clip-mode"
          aria-label={t('waveform.insertMode')}
          title={t('waveform.insertModeHint')}
          aria-pressed={insertMode}
          onClick={() => useTimelineStore.getState().setInsertMode(!insertMode)}
        >
          <Icon name="insert" />
        </button>
        <div className="toolbar-spacer" />
        <button
          onClick={handleZoomOut}
          disabled={!canZoomOut}
          aria-label={t('waveform.zoomOut')}
          title={t('waveform.zoomOut')}
        >
          −
        </button>
        <span className="zoom-level">{Math.round(zoomLevel * 100)}%</span>
        <button
          onClick={handleZoomIn}
          disabled={!canZoomIn}
          aria-label={t('waveform.zoomIn')}
          title={t('waveform.zoomIn')}
        >
          +
        </button>
      </div>
      {hasMixToolbar && (
        <div className="mix-range-toolbar">
          <span>
            {replacementTrack && selection
              ? `${replacementTrack.name} · ${t('waveform.mixRangeReadout', { start: selection.start.toFixed(2), end: selection.end.toFixed(2), duration: (selection.end - selection.start).toFixed(2) })}`
              : t('waveform.mixRangeHint')}
          </span>
          <button
            ref={mixToolbarAction}
            disabled={!replacementTrack}
            onClick={() => {
              replacementAnchor.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
              setReplacementOpen(true)
            }}
          >
            {replacementLabel}
          </button>
        </div>
      )}
      <div className="audio-editing-body">
        {/* Main area: fixed headers column + scrollable timeline */}
        <div className="audio-scroll-body" ref={scrollBodyRef}>
          <div style={{ display: 'flex', flexDirection: 'row' }}>
            {/* ── Fixed headers column ──────────────────────────────────────── */}
            <div
              style={{
                width: HEADER_WIDTH,
                flexShrink: 0,
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div className="ruler-caption" style={{ height: RULER_HEIGHT }}>
                {t('waveform.volume')}
              </div>

              {/* Track headers */}
              {visibleTracks.map((track) => (
                <div
                  key={track.id}
                  style={{
                    height: childIds.has(track.id)
                      ? 44
                      : track.mixLink
                        ? MIX_LANE_HEIGHT
                        : LANE_HEIGHT,
                    display: 'flex',
                    alignItems: 'stretch',
                  }}
                >
                  <TrackHeader
                    effectsRequest={
                      effectsRequest?.trackId === track.id ? effectsRequest : undefined
                    }
                    track={track}
                    color={trackColors.get(track.id)}
                    onRemove={(id) => void handleRemoveTrack(id)}
                    onFitWaveform={() => {
                      void fitWaveform(track.id).catch(() => setActionFailed(true))
                    }}
                    onResetWaveform={() => useWaveformDisplayStore.getState().setScale(track.id, 1)}
                    readOnly={childIds.has(track.id)}
                    parentName={
                      tracks.find((master) => master.mixLink?.stemTrackIds.includes(track.id))?.name
                    }
                    linkedNames={track.mixLink?.stemTrackIds
                      .map((id) => tracks.find((item) => item.id === id)?.name)
                      .join(' / ')}
                    onMixSources={() => setMixDialogId(track.id)}
                    collapsed={collapsedMixes.includes(track.id)}
                    onToggleChildren={() =>
                      setCollapsedMixes((ids) =>
                        ids.includes(track.id)
                          ? ids.filter((id) => id !== track.id)
                          : [...ids, track.id],
                      )
                    }
                  />
                </div>
              ))}
            </div>

            {/* ── Scrollable timeline viewport ──────────────────────────────── */}
            <div
              ref={scrollViewportRef}
              className="audio-timeline-viewport"
              onScroll={() => setRulerHoverX(null)}
              style={{ flex: 1, overflowX: 'auto', overflowY: 'hidden' }}
            >
              {/* Audio extent plus one viewport of scrollable trailing time. */}
              <div
                style={{
                  minWidth: '100%',
                  width: rulerExtent > 0 ? `${contentWidth}px` : '100%',
                  position: 'relative',
                }}
              >
                {/* Ruler row */}
                <div
                  id="waveform-timeline"
                  onPointerMove={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect()
                    setRulerHoverX(
                      event.clientY >= rect.top &&
                        event.clientY < rect.bottom &&
                        event.clientX >= rect.left &&
                        event.clientX < rect.right
                        ? event.clientX - rect.left
                        : null,
                    )
                  }}
                  onPointerLeave={() => setRulerHoverX(null)}
                  onPointerCancel={() => setRulerHoverX(null)}
                  onContextMenu={(event) => contextMenu.open(event, null)}
                  onPointerDown={(event) => {
                    setEditingReplacement(undefined)
                    setReplacementOpen(false)
                    rangeInteraction.begin(event)
                  }}
                  onClick={(event) => {
                    if (!rangeInteraction.consumeClick()) handleLaneClick(event)
                  }}
                  style={{
                    height: RULER_HEIGHT,
                    width: '100%',
                    position: 'relative',
                    boxSizing: 'border-box',
                    borderBottom: '1px solid var(--color-border-subtle)',
                    cursor: 'crosshair',
                    overflow: 'hidden',
                  }}
                >
                  <TimelineRuler
                    scrollLeft={viewport.scrollLeft}
                    viewportWidth={viewport.width}
                    duration={rulerDuration}
                    pxPerSec={rulerScale}
                    empty={rulerExtent === 0}
                  />
                  {delay.active && (
                    <DelayFlag
                      start={delay.active.start}
                      scale={pxPerSec}
                      right={viewport.scrollLeft + viewport.width}
                    />
                  )}
                  <RulerBookmarks
                    key={projectGeneration}
                    items={bookmarks}
                    pixelsPerSecond={pxPerSec}
                    contentWidth={contentWidth}
                  />
                </div>

                {/* Track lanes */}
                {visibleTracks.map((track) => {
                  const laneHeight = childIds.has(track.id)
                    ? 44
                    : track.mixLink
                      ? MIX_LANE_HEIGHT
                      : LANE_HEIGHT
                  const overview = redactionOverviews.get(track.id)
                  const layeredRedactions =
                    !overlappingClips.get(track.id) &&
                    track.clips.some((clip) => redactionDetails.has(clip.id))
                  const dimmedClips = interaction.preview ? new Set<string>() : undefined
                  return (
                    <div
                      key={track.id}
                      data-lane={track.id}
                      data-trackid={track.id}
                      data-track-name={track.name}
                      data-linked-child={childIds.has(track.id)}
                      style={{
                        height: laneHeight,
                        position: 'relative',
                        cursor: 'crosshair',
                        overflow: 'hidden',
                        borderBottom: '1px solid var(--color-border)',
                      }}
                      data-drop-target={interaction.preview?.targetTrackId === track.id}
                      data-drop-invalid={
                        interaction.preview?.targetTrackId === track.id &&
                        interaction.preview.invalid
                      }
                      onContextMenu={(event) => {
                        if (childIds.has(track.id)) {
                          contextMenu.open(event, null)
                          return
                        }
                        const range = useEditorStore.getState().selection
                        const canReplace =
                          track.mixLink &&
                          range?.origin === 'timeline' &&
                          range.trackId === track.id
                        const applied =
                          (event.target as HTMLElement).closest('.mix-replacement-range') ||
                          editingReplacement
                        contextMenu.open(
                          event,
                          track.id,
                          canReplace
                            ? [
                                {
                                  id: 'replace-audio',
                                  label: t(
                                    applied ? 'waveform.editReplacement' : 'waveform.replaceAudio',
                                  ),
                                  icon: 'replace',
                                  action: () => setReplacementOpen(true),
                                },
                              ]
                            : [],
                        )
                      }}
                      onClick={(e) => {
                        if (!childIds.has(track.id) && !interaction.consumeClick())
                          handleLaneClick(e, track.id)
                      }}
                      onPointerDown={(e) => {
                        if (!childIds.has(track.id)) interaction.begin(e)
                      }}
                    >
                      {(waveformDisplays.get(track.id)?.updating ||
                        waveformDisplays.get(track.id)?.failed) && (
                        <WaveformPreparationStatus
                          onOpenEffects={() => requestEffects({ trackId: track.id })}
                          display={waveformDisplays.get(track.id)!}
                        />
                      )}
                      {!childIds.has(track.id) && (
                        <DelayLayer
                          track={track}
                          editor={delay}
                          scale={pxPerSec}
                          viewport={viewport}
                          onDrag={stopFollowing}
                        />
                      )}
                      {track.clips.map((clip) => {
                        const proposed = previewClips.get(clip.id)
                        const dimmed =
                          !!interaction.preview &&
                          (interaction.preview.clipIds.includes(clip.id) ||
                            proposed?.outputStart !== clip.outputStart)
                        if (dimmed) dimmedClips?.add(clip.id)
                        return (
                          <ClipView
                            key={clip.id}
                            clip={clip}
                            track={track}
                            color={trackColors.get(track.id)}
                            readOnly={childIds.has(track.id)}
                            displayProvider={
                              tracks !== baseTracks
                                ? undefined
                                : waveformDisplays.get(track.id)?.provider
                            }
                            waveformScale={waveformScales[track.id]}
                            waveformGain={
                              (waveformDisplays.get(track.id)?.provider ? 1 : clip.gain) *
                              10 ** ((waveformGainPreviews[track.id] ?? track.gainDb ?? 0) / 20)
                            }
                            waveformUpdating={waveformDisplays.get(track.id)?.updating}
                            waveform={
                              childIds.has(track.id) ? (
                                <LinkedClipWaveform
                                  clip={clip}
                                  track={track}
                                  color={trackColors.get(track.id)}
                                  tracks={tracks}
                                  provider={providersBySource.get(clip.audioSourceId)}
                                  waveformScale={waveformScales[track.id]}
                                  pxPerSec={pxPerSec}
                                  viewport={viewport}
                                />
                              ) : clip.sourceOverrides?.length ? (
                                <MixClipWaveform
                                  clip={clip}
                                  trackColors={trackColors}
                                  onEdit={(start, end) => {
                                    focusTimeline()
                                    setSelectedTrackId(track.id)
                                    useTimelineStore.getState().setSelectedClipIds([])
                                    useEditorStore.getState().setSelection({
                                      origin: 'timeline',
                                      trackId: track.id,
                                      start,
                                      end,
                                    })
                                    setEditingReplacement({ start, end, trackId: track.id })
                                    setReplacementOpen(false)
                                  }}
                                  tracks={tracks}
                                  providers={providersBySource}
                                  displayProvider={waveformDisplays.get(track.id)?.provider}
                                  waveformScale={waveformScales[track.id]}
                                  waveformGain={
                                    (waveformDisplays.get(track.id)?.provider ? 1 : clip.gain) *
                                    10 **
                                      ((waveformGainPreviews[track.id] ?? track.gainDb ?? 0) / 20)
                                  }
                                  waveformUpdating={waveformDisplays.get(track.id)?.updating}
                                  pxPerSec={pxPerSec}
                                  viewport={viewport}
                                />
                              ) : undefined
                            }
                            provider={providersBySource.get(clip.audioSourceId)}
                            pxPerSec={pxPerSec}
                            viewport={viewport}
                            selected={selectedClipIds.includes(clip.id)}
                            dimmed={dimmed}
                            displayedFades={clipFades.draftFor(clip)}
                            fadeMenuOpen={clipFades.badgeMenuOpen === clip.id}
                            onFadeMenu={(opener, last) =>
                              clipFades.openMenu(clip, opener, true, last)
                            }
                            onBegin={interaction.begin}
                            onClick={interaction.clickClip}
                            onTrimKey={interaction.trimKey}
                            onFocusTimeline={focusTimeline}
                            onEditingDrag={stopFollowing}
                            detailedRedactions={redactionDetails.get(clip.id)?.redactions}
                            layeredRedactions={layeredRedactions}
                            onRedactionPin={onRedactionPin}
                          />
                        )
                      })}
                      {!!overview?.clips.length && (
                        <RedactionOverview
                          key={projectGeneration}
                          geometry={overview}
                          width={viewport.width}
                          height={laneHeight - 1 - OVERVIEW_BAND_INSET * 2}
                          scrollLeft={viewport.scrollLeft}
                          dimmedClips={dimmedClips}
                          overlappingClips={!!overlappingClips.get(track.id)}
                        />
                      )}
                      {interaction.preview && (
                        <ClipDragPreview
                          original={track}
                          color={trackColors.get(track.id)}
                          track={
                            interaction.preview.tracks.find((item) => item.id === track.id) ?? track
                          }
                          preview={interaction.preview}
                          pxPerSec={pxPerSec}
                        />
                      )}

                      {selection && selection.trackId === track.id && (
                        <TimelineSelectionOverlay
                          selection={selection}
                          pxPerSec={pxPerSec}
                          trackColor={trackColors.get(track.id)}
                        />
                      )}
                      {replacementTrack?.id === track.id && selection && editingReplacement && (
                        <RangeSelectionHandles
                          selection={selection}
                          pxPerSec={pxPerSec}
                          duration={duration}
                          disabled={
                            !!lockedMixClipId(
                              track,
                              editingReplacement.start,
                              editingReplacement.end,
                            )
                          }
                          blockerFor={(next) => {
                            const current = useTimelineStore
                              .getState()
                              .tracks.find((item) => item.id === track.id)
                            return (
                              current &&
                              (lockedMixClipId(
                                current,
                                editingReplacement.start,
                                editingReplacement.end,
                              ) ||
                                lockedMixClipId(current, next.start, next.end))
                            )
                          }}
                          onBlocked={(id) => reportClipEditBlock('lockedClip', id)}
                          onEditingDrag={stopFollowing}
                          onCommit={(next) => {
                            const original = editingReplacement
                            const state = getMixRangeState(track, original.start, original.end)
                            if (state.kind !== 'uniform') return false
                            const timeline = useTimelineStore.getState()
                            const ok = timeline.replaceMixSources(
                              track.id,
                              next.start,
                              next.end,
                              state.ids,
                              original,
                            )
                            if (ok)
                              setEditingReplacement({
                                start: next.start,
                                end: next.end,
                                trackId: track.id,
                              })
                            else if (
                              useTimelineStore.getState().clipEditBlock === timeline.clipEditBlock
                            )
                              showMixFeedback(t('waveform.mixCoverageFailed'))
                            return ok
                          }}
                        />
                      )}
                      {replacementTrack?.id === track.id && selection && (
                        <button
                          ref={replacementAnchor}
                          className="mix-replace-trigger"
                          aria-label={replacementLabel}
                          title={replacementLabel}
                          style={{
                            left: Math.max(
                              viewport.scrollLeft + 4,
                              Math.min(
                                ((selection.start + selection.end) / 2) * pxPerSec -
                                  ((selection.end - selection.start) * pxPerSec < 140 ? 14 : 60),
                                viewport.scrollLeft + viewport.width - 132,
                              ),
                            ),
                          }}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation()
                            setReplacementOpen(true)
                          }}
                        >
                          {(selection.end - selection.start) * pxPerSec < 140 ? (
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 16 16"
                              aria-hidden="true"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="M2 5h11m-3-3 3 3-3 3M14 11H3m3-3-3 3 3 3" />
                            </svg>
                          ) : (
                            replacementLabel
                          )}
                        </button>
                      )}
                      {/* Gap overlays — cover waveform between clips */}
                      {(() => {
                        const sorted = [...track.clips].sort(
                          (a, b) => a.outputStart - b.outputStart,
                        )
                        return sorted.slice(0, -1).flatMap((clip, i) => {
                          const clipEnd = clipFinish(clip)
                          const nextStart = sorted[i + 1].outputStart
                          if (nextStart <= clipEnd + 0.001) return []
                          const left = clipEnd * pxPerSec
                          const width = (nextStart - clipEnd) * pxPerSec
                          return [
                            <div
                              key={`gap-${clip.id}`}
                              style={{
                                position: 'absolute',
                                left,
                                width,
                                top: 0,
                                bottom: 0,
                                backgroundColor: 'var(--color-bg-secondary)',
                                pointerEvents: 'none',
                                zIndex: 6,
                              }}
                            />,
                          ]
                        })
                      })()}
                      {audioDrop?.placement.kind === 'existing-track' &&
                        audioDrop.placement.trackId === track.id && (
                          <div
                            className="audio-drop-outline"
                            data-valid={audioDrop.valid}
                            style={{
                              left: audioDrop.placement.outputStart * rulerScale,
                              width: audioDrop.duration * rulerScale,
                            }}
                          >
                            <span>{audioDrop.displayName}</span>
                          </div>
                        )}
                    </div>
                  )
                })}

                {selection && (
                  <TimelineSelectionOverlay selection={selection} pxPerSec={pxPerSec} />
                )}
                <div
                  ref={rulerHover}
                  hidden
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    borderLeft:
                      '1px dashed color-mix(in srgb, var(--color-accent) 70%, transparent)',
                    pointerEvents: 'none',
                    zIndex: 28,
                  }}
                />

                {/* Global playhead — inside scrollable content so it scrolls with clips */}
                <TimelinePlayhead pxPerSec={pxPerSec} />
              </div>
            </div>
          </div>
          <div
            className="audio-add-track-row"
            style={{ gridTemplateColumns: `${HEADER_WIDTH}px minmax(0, 1fr)` }}
            data-drop-active={droppingNewTrack}
          >
            <button className="audio-add-track" disabled={isImporting} onClick={onAddTrack}>
              {droppingNewTrack ? t('waveform.dropNewTrack') : t('waveform.addTrack')}
            </button>
            <div className="audio-add-track-lane" ref={newTrackDropRef}>
              {droppingNewTrack && (
                <div
                  className="audio-drop-outline"
                  data-valid="true"
                  style={{
                    left: -(scrollViewportRef.current?.scrollLeft ?? 0),
                    width: audioDrop.duration * rulerScale,
                  }}
                >
                  <span>{audioDrop.displayName}</span>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="timeline-playback-anchor" style={{ marginLeft: HEADER_WIDTH }}>
          <TimelinePlaybackControls {...navigation} />
        </div>
      </div>
      <TimelineScrollbar
        viewport={scrollViewportRef}
        contentWidth={rulerExtent > 0 ? contentWidth : viewport.width}
        viewportWidth={viewport.width}
        headerWidth={HEADER_WIDTH}
        onManualPan={stopFollowing}
      />
      {confirmation}
      {mixDialogTrack && (
        <MixLinkDialog
          key={mixDialogTrack.id}
          track={mixDialogTrack}
          trackColors={trackColors}
          tracks={tracks}
          onApply={(ids) => {
            const result = runMixDialogEdit((onBlocked) =>
              useTimelineStore.getState().setMixLink(mixDialogTrack.id, ids, onBlocked),
            )
            if (result === true) showMixFeedback(t('waveform.mixLinksSaved'))
            return result
          }}
          onClose={() => setMixDialogId(null)}
        />
      )}
      {replacementOpen && replacementTrack && selection && (
        <SourceOverridePopover
          key={replacementTrack.id}
          anchor={replacementAnchor}
          track={replacementTrack}
          trackColors={trackColors}
          tracks={tracks}
          start={selection.start}
          end={selection.end}
          duration={duration}
          onRangeChange={(start, end) =>
            useEditorStore.getState().setSelection({ ...selection, start, end })
          }
          onApply={(ids, start, end) => {
            const result = runMixDialogEdit((onBlocked) =>
              useTimelineStore
                .getState()
                .replaceMixSources(
                  replacementTrack.id,
                  start,
                  end,
                  ids,
                  editingReplacement,
                  onBlocked,
                ),
            )
            if (result === true) {
              setEditingReplacement({ start, end, trackId: replacementTrack.id })
              useEditorStore.getState().setSelection({ ...selection, start, end })
              showMixFeedback(
                t('waveform.mixReplaced', {
                  names: ids.map((id) => tracks.find((track) => track.id === id)?.name).join(' + '),
                }),
              )
            }
            return result
          }}
          onRestore={(start, end) => {
            const result = runMixDialogEdit((onBlocked) =>
              useTimelineStore
                .getState()
                .restoreMixSources(replacementTrack.id, start, end, onBlocked),
            )
            if (result === true) {
              setEditingReplacement(undefined)
              showMixFeedback(t('waveform.mixRestored'))
            }
            return result
          }}
          onClose={closeReplacement}
        />
      )}
      {interaction.marquee && <div className="clip-marquee" style={interaction.marquee} />}
      <div className="audio-footer">
        {block ? (
          <div className="audio-block">
            <span role="status">{t(`clipProtection.${block.reason}`)}</span>
            {block.clipId && (
              <button
                onClick={() => {
                  const state = useTimelineStore.getState()
                  if (
                    state.clipEditBlock === block &&
                    block.clipId &&
                    state.tracks.some((track) =>
                      track.clips.some((clip) => clip.id === block.clipId && clip.locked),
                    )
                  )
                    state.setClipsLocked([block.clipId], false)
                }}
              >
                {t('clipProtection.unlockClip')}
              </button>
            )}
            <button
              aria-label={t('common.dismiss')}
              onClick={() => useTimelineStore.setState({ clipEditBlock: null })}
            >
              ×
            </button>
          </div>
        ) : (
          <>
            <span role="status">
              {timelineSelection?.kind === 'redaction'
                ? t('waveform.redactionSelected')
                : selectedClipId
                  ? t('waveform.clipsSelected', { count: selectedClipIds.length })
                  : selection?.origin === 'timeline'
                    ? t('waveform.mixRangeReadout', {
                        start: selection.start.toFixed(2),
                        end: selection.end.toFixed(2),
                        duration: (selection.end - selection.start).toFixed(2),
                      })
                    : t('waveform.noClipSelected')}
            </span>
            {mixFeedback && (
              <span className="mix-feedback" role="status">
                {mixFeedback.text}
              </span>
            )}
            <span className="audio-footer-hint">
              {interaction.preview?.invalid || actionFailed
                ? t('waveform.invalidDrop')
                : t(
                    timelineSelection?.kind === 'redaction'
                      ? 'waveform.redactionHint'
                      : 'waveform.editHint',
                  )}
            </span>
            {audioDetails}
          </>
        )}
      </div>
    </div>
  )
}
