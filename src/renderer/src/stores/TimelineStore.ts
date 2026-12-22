import { clipFinish, atSource, sourceAt } from '@shared/ClipTime'
import { forgetDelayTrack, partitionDelay, splitClipDelays } from '../domain/DelayOwnership'
import { NORMALIZE_DEFAULTS } from '@shared/TrackEffects'
import { ClipFadeSchema, type ClipFade } from '@shared/ClipFades'
import type { ClipFadeDirection } from '@shared/audio/ClipFadeCurve'
import {
  DEFAULT_CROSSFADE_SETTINGS,
  CrossfadeSettingsSchema,
  type CrossfadeSettings,
} from '@shared/audio/CrossfadeTypes'
// ─────────────────────────────────────────────────────────────────────────────
// Timeline Store (Zustand)
//
// Owns the clip/track model — the authoritative edit state for the project.
// This replaces the flat edits[] array in editor.store with a proper
// multi-track, clip-based representation.
//
// Core concepts:
//   AudioSource — a stable managed source identity
//   Track       — a named lane that holds an ordered list of Clips
//   Clip        — a slice of an AudioSource placed at a position on the timeline
//
// Single-file workflow (the initial common case):
//   Import → initFromAudioSource() creates 1 AudioSource + 1 Track with 1 Clip
//   spanning [0, duration]. All editing operations split/mutate that initial
//   clip. The managed PCM player reads this list to build its playback plan.
//
// Undo model:
//   Completed edits replace changed objects and keep the previous tracks[]
//   as an undo snapshot. Project input is copied once at the store boundary.
//   Transcript coverage is derived from these same clip snapshots.
//
// Relationship to other stores:
//   editor.store   — path-free session, isDirty, waveform selection, preview mode
//   playback.store — currentTime, duration, isPlaying (ephemeral, 60fps)
//   transcript.store — word list and mute state
// ─────────────────────────────────────────────────────────────────────────────

import { create } from 'zustand'
import { useEditorHistoryStore, type DomainHistoryEdit } from './EditorHistoryStore'
import {
  BookmarkDetailsSchema,
  type AudioSourceId,
  type BookmarkDetails,
  type Clip,
  type ClipRedaction,
  type TimelineBookmark,
  type Track,
} from '@shared/ProjectTypes'
import type { RendererAudioSource } from '@shared/session.types'
import { useEditorStore } from './editor.store'
import { pendingEdit, redactionCoverage } from '@shared/ClipRedactions'
import { applyPauses, reviewPauses, type FrameRange, type ReviewAction } from '../domain/PauseEdits'
import {
  changeMixLink,
  changeMixSources,
  isLinkedClip,
  linkedMasterForTrack,
  synchronizeMixEdits,
} from '../domain/MixLinkEdits'
import { planClipPlacement } from '../domain/TimelinePlacement'
import {
  SNAP_TARGETS as DEFAULT_SNAP_TARGETS,
  type SnapTarget,
} from '../domain/TimelineSnapTargets'
import { protectTimelineSnapshot, timelineValuesEqual } from '../domain/TimelineSnapshot'
import {
  changedLockedClip,
  withoutClipProtection,
  changedLockedRoutingClip,
  dissolveGroupsAfterRemoval,
  groupMembers,
} from '../domain/ClipProtection'
import {
  bookmarksInSourceRange,
  clipsAtBookmarkTime,
  newBookmarkDetails,
  type BookmarkKind,
} from '../domain/TimelineBookmarks'

// ── Helpers ───────────────────────────────────────────────────────────────────

let _idCounter = 0
function nextId(prefix: string): string {
  return `${prefix}-${++_idCounter}-${Date.now()}`
}

/** Isolate incoming project metadata before history shares it. */
function cloneTracks(tracks: Track[]): Track[] {
  return protectTimelineSnapshot(structuredClone(tracks))
}

function markTimelineEdited(): void {
  if (useEditorStore.getState().session) {
    useEditorStore.getState().markEdited()
  }
}

function normalizedSelection(tracks: Track[], ids: string[], primaryId?: string) {
  const available = new Set(tracks.flatMap((track) => track.clips.map((clip) => clip.id)))
  const selectedClipIds = [...new Set(ids)].filter((id) => available.has(id))
  const selectedClipId =
    primaryId && selectedClipIds.includes(primaryId) ? primaryId : (selectedClipIds[0] ?? null)
  return {
    selectedClipIds,
    selectedClipId,
    timelineSelection: selectedClipId ? ({ kind: 'clip', clipId: selectedClipId } as const) : null,
  }
}

type TimelineSelectionUpdate = Pick<
  TimelineState,
  'selectedClipIds' | 'selectedClipId' | 'timelineSelection' | 'selectedTrackId'
>

export type ClipEditBlockReason = 'lockedClip' | 'lockedGroup' | 'protectedMixChild'
type ClipEditBlockHandler = (reason: ClipEditBlockReason, clipId?: string) => void

export function reportClipEditBlock(reason: ClipEditBlockReason, clipId?: string): false {
  useTimelineStore.setState({ clipEditBlock: { reason, clipId } })
  return false
}

function updateClipMetadata(
  tracks: Track[],
  ids: ReadonlySet<string>,
  update: (clip: Clip) => Clip,
) {
  return tracks.map((track) =>
    track.clips.some((clip) => ids.has(clip.id))
      ? { ...track, clips: track.clips.map((clip) => (ids.has(clip.id) ? update(clip) : clip)) }
      : track,
  )
}

/** Protect the completed candidate and record the shared undo/redo transition. */
function commitTimelineEdit(
  expected: Track[],
  next: Track[],
  label: string,
  selection?: Partial<TimelineSelectionUpdate>,
  nextBookmarks: TimelineBookmark[] = useTimelineStore.getState().timelineBookmarks,
  changingLock?: ReadonlySet<string>,
): boolean {
  const current = useTimelineStore.getState()
  if (
    audioDropCommitLease ||
    current.tracks !== expected ||
    (timelineValuesEqual(expected, next) &&
      timelineValuesEqual(current.timelineBookmarks, nextBookmarks))
  )
    return false
  const blocker = changedLockedClip(expected, next, changingLock)
  if (blocker) return reportClipEditBlock('lockedClip', blocker.id)
  protectTimelineSnapshot(expected)
  protectTimelineSnapshot(next)
  useTimelineStore.setState((state) => ({
    tracks: next,
    timelineBookmarks: protectTimelineSnapshot(nextBookmarks),
    undoStack: [
      ...state.undoStack,
      { before: expected, bookmarksBefore: state.timelineBookmarks, label },
    ],
    redoStack: [],
    clipEditBlock: null,
    ...selection,
  }))
  markTimelineEdited()
  return true
}

// ── History entry ──────────────────────────────────────────────────────────────

interface HistoryEntry {
  domainEdit?: DomainHistoryEdit
  /** Snapshot of tracks[] BEFORE this operation — restored on undo. */
  before: Track[]
  bookmarksBefore?: TimelineBookmark[]
  /** Human-readable description for debugging. */
  label: string
}

// ── Store shape ────────────────────────────────────────────────────────────────

interface TimelineState {
  applyPauses(expected: Track[], cuts: FrameRange[]): boolean
  reviewPauses(action: ReviewAction, eventId?: string): boolean
  audioSources: RendererAudioSource[]
  tracks: Track[]
  timelineBookmarks: TimelineBookmark[]
  selectedBookmarkId: string | null
  setSelectedBookmarkId(id: string | null): void
  addBookmarks(kind: BookmarkKind, time: number): boolean
  changeBookmark(id: string, details: BookmarkDetails | null): boolean
  undoStack: HistoryEntry[]
  /**
   * Populated by undo(); cleared by any new mutation.
   * Each entry holds a snapshot of tracks[] before the operation was undone,
   */
  redoStack: HistoryEntry[]
  /** Changes whenever the active project timeline is replaced. */
  projectGeneration: number
  clipEditBlock: { reason: ClipEditBlockReason; clipId?: string } | null

  // ── Initialisation ─────────────────────────────────────────────────────────

  /**
   * Bootstrap a single-file project: registers the source file and creates one
   * track with one clip spanning the full duration.
   * Called when the user opens a new audio file.
   */
  initFromAudioSource(audioSource: RendererAudioSource): void

  /**
   * Restore full state from a saved project.
   * Does NOT push to undo stack — loading is not an undoable action.
   */
  loadFromProject(
    audioSources: RendererAudioSource[],
    tracks: Track[],
    bookmarks?: TimelineBookmark[],
  ): void

  /** Refresh authoritative source descriptors without discarding visible edit history. */
  refreshAudioSources(audioSources: RendererAudioSource[]): void

  /** Add imported tracks to the baseline of live state and existing edit history. */
  appendImportedTracks(tracks: Track[]): void

  /** Register a managed source by stable identity. Not undoable. */
  addAudioSource(audioSource: RendererAudioSource): AudioSourceId

  // ── Track operations ───────────────────────────────────────────────────────

  setMixLink(mixTrackId: string, stemTrackIds: string[], onBlocked?: ClipEditBlockHandler): boolean
  replaceMixSources(
    mixTrackId: string,
    start: number,
    end: number,
    stemTrackIds: string[],
    previousRange?: { start: number; end: number },
    onBlocked?: ClipEditBlockHandler,
  ): boolean
  restoreMixSources(
    mixTrackId: string,
    start: number,
    end: number,
    onBlocked?: ClipEditBlockHandler,
  ): boolean

  addTrack(name?: string, audioSourceId?: AudioSourceId): string
  removeTrack(trackId: string): boolean
  updateTrack(trackId: string, patch: Partial<Omit<Track, 'id' | 'clips'>>): void
  setTrackGain(trackId: string, gainDb: number): void
  setTrackVolume(trackId: string, volume: number): void
  toggleTrackNormalize(trackId: string): void

  // ── Clip operations ────────────────────────────────────────────────────────

  /**
   * Add clip-owned redactions within an output-time range on one track.
   *
   * Routes by trackId because one source may be referenced by multiple tracks.
   *
   */
  redactRange(trackId: string, startTime: number, endTime: number): boolean
  redactRanges(ranges: ReadonlyMap<string, { start: number; end: number }>): boolean
  /** Redact source-time ranges in one exact clip occurrence as a single undoable edit. */
  redactClipRanges(
    trackId: string,
    clipId: string,
    ranges: Array<{ start: number; end: number }>,
  ): void

  /** Apply one continuous source selection to an exact, unchanged clip chain. */
  redactTranscriptRange(
    trackId: string,
    expectedClips: Clip[],
    range: { start: number; end: number },
  ): boolean

  /**
   * Remove a specific clip by ID from its track.
   * Clears selectedClipId if it matches the removed clip.
   */
  removeClip(clipId: string): void
  removeClips(ids: string[]): boolean
  setClipsLocked(ids: string[], locked: boolean): boolean
  groupClips(ids: string[]): boolean
  changeClipGroup(groupId: string, name: string | null): boolean

  /**
   * Restore ordinary clip audibility without changing its overlays or boundaries.
   */
  unmuteClip(clipId: string): void

  /**
   * Split the clip that contains `time` into two clips at that point.
   * Used by the S (split) keyboard shortcut.
   */
  splitAt(time: number): void
  updateClipFade(
    expectedClip: Clip,
    generation: number,
    direction: ClipFadeDirection,
    fade: ClipFade,
  ): void

  /**
   * Move a clip to a new outputStart position, optionally changing its track.
   * Clips on the same track after the moved clip are reflowed.
   */
  moveClip(clipId: string, newOutputStart: number, newTrackId?: string): void
  commitStructuralEdit(
    expected: Track[],
    next: Track[],
    label: string,
    selectedIds?: string[],
    synchronized?: boolean,
    onBlocked?: ClipEditBlockHandler,
  ): boolean

  // ── Selection ──────────────────────────────────────────────────────────────

  /** ID of the clip the user has clicked on the waveform. null = none. */
  selectedClipId: string | null
  selectedClipIds: string[]
  timelineSelection:
    | { kind: 'clip'; clipId: string }
    | { kind: 'redaction'; clipId: string; redactionId: string; editingCrossfade?: boolean }
    | null
  selectRedaction(clipId: string, redactionId: string): void
  setCrossfadeEditing(clipId: string, redactionId: string, editing: boolean): void
  updateRedactionCrossfade(clipId: string, redactionId: string, settings: CrossfadeSettings): void
  updateRedaction(
    clipId: string,
    redactionId: string,
    range: Pick<ClipRedaction, 'sourceStart' | 'sourceEnd'>,
    mode?: 'resize' | 'move',
  ): void
  removeRedaction(clipId: string, redactionId: string): void
  setClipMuted(clipId: string, muted: boolean): void
  setClipsMuted(ids: string[], muted: boolean): boolean
  setSelectedClipId(id: string | null): void
  setSelectedClipIds(ids: string[], primaryId?: string): void

  snappingEnabled: boolean
  snapTargets: readonly SnapTarget[]
  setSnappingEnabled(enabled: boolean): void
  toggleSnapTarget(target: SnapTarget): void
  insertMode: boolean
  setInsertMode(enabled: boolean): void

  /** ID of the currently selected track. Used by splitAt to target the right track. */
  selectedTrackId: string | null
  setSelectedTrackId(id: string | null): void

  // ── Undo / Redo ────────────────────────────────────────────────────────────

  recordDomainEdit(edit: DomainHistoryEdit): void
  undo(): void | Promise<void>
  redo(): void | Promise<void>

  // ── Derived ────────────────────────────────────────────────────────────────

  /**
   * Returns all clips across all tracks, sorted by outputStart.
   * Useful for the audio player and export pipeline.
   */
  getAllClips(): Clip[]

  /** Returns the primary (first) track's clips, sorted by sourceStart. */
  getPrimaryClips(): Clip[]

  // ── Reset ──────────────────────────────────────────────────────────────────
  reset(): void
}

// ── Implementation ─────────────────────────────────────────────────────────────

import { nextTrackColor } from '@shared/trackColors'

const initialState = {
  audioSources: [] as RendererAudioSource[],
  tracks: [] as Track[],
  timelineBookmarks: [] as TimelineBookmark[],
  selectedBookmarkId: null,
  undoStack: [] as HistoryEntry[],
  redoStack: [] as HistoryEntry[],
  projectGeneration: 0,
  clipEditBlock: null as TimelineState['clipEditBlock'],
  selectedClipId: null as string | null,
  selectedClipIds: [] as string[],
  timelineSelection: null as TimelineState['timelineSelection'],
  selectedTrackId: null as string | null,
  snappingEnabled: true,
  snapTargets: DEFAULT_SNAP_TARGETS,
  insertMode: false,
}

let audioDropCommitLease: { jobId: string; tracks: Track[] } | undefined

export function reserveAudioDropCommit(jobId: string): boolean {
  if (audioDropCommitLease || useEditorHistoryStore.getState().busy) return false
  audioDropCommitLease = { jobId, tracks: useTimelineStore.getState().tracks }
  return true
}

export function releaseAudioDropCommit(jobId: string): void {
  if (audioDropCommitLease?.jobId === jobId) audioDropCommitLease = undefined
}

export function applyCommittedAudioDrop(jobId: string, drop: AudioDropDelta): boolean {
  const lease = audioDropCommitLease
  const timeline = useTimelineStore.getState()
  if (lease?.jobId !== jobId || lease.tracks !== timeline.tracks) return false
  const next =
    drop.kind === 'new-track'
      ? [...lease.tracks, drop.track]
      : lease.tracks.map((track) =>
          track.id === drop.clip.trackId
            ? {
                ...track,
                clips: [...track.clips, drop.clip].sort(
                  (left, right) => left.outputStart - right.outputStart,
                ),
              }
            : track,
        )
  const clipId = drop.kind === 'new-track' ? drop.track.clips[0]?.id : drop.clip.id
  releaseAudioDropCommit(jobId)
  const selection = normalizedSelection(next, clipId ? [clipId] : [], clipId)
  const selectedTrackId = drop.kind === 'new-track' ? drop.track.id : drop.clip.trackId
  return commitTimelineEdit(lease.tracks, next, 'Drop audio', { ...selection, selectedTrackId })
}

export const useTimelineStore = create<TimelineState>()((set, get) => ({
  ...initialState,

  // ── initFromAudioSource ─────────────────────────────────────────────────────
  initFromAudioSource(audioSource) {
    audioDropCommitLease = undefined
    const audioSourceId = audioSource.id
    const duration = audioSource.metadata.durationSeconds
    const trackId = nextId('track')
    const clipId = nextId('clip')

    const clip: Clip = {
      id: clipId,
      trackId,
      audioSourceId,
      sourceStart: 0,
      sourceEnd: duration,
      outputStart: 0,
      gain: 1,
      muted: false,
      effects: [],
    }
    const track: Track = {
      id: trackId,
      name: 'Track 1',
      clips: [clip],
      volume: 1,
      muted: false,
      solo: false,
      color: nextTrackColor(get().tracks.map((track) => track.color)),
      effects: [],
    }

    set({
      audioSources: [audioSource],
      tracks: protectTimelineSnapshot([track]),
      timelineBookmarks: [],
      selectedBookmarkId: null,
      undoStack: [],
      redoStack: [],
      projectGeneration: get().projectGeneration + 1,
      clipEditBlock: null,
      selectedTrackId: null,
      selectedClipId: null,
      selectedClipIds: [],
      timelineSelection: null,
      snappingEnabled: true,
      snapTargets: DEFAULT_SNAP_TARGETS,
      insertMode: false,
    })
  },

  // ── loadFromProject ─────────────────────────────────────────────────────────
  loadFromProject(audioSources, tracks, bookmarks = []) {
    audioDropCommitLease = undefined
    set({
      audioSources,
      tracks: cloneTracks(tracks),
      timelineBookmarks: protectTimelineSnapshot(structuredClone(bookmarks)),
      selectedBookmarkId: null,
      undoStack: [],
      redoStack: [],
      projectGeneration: get().projectGeneration + 1,
      clipEditBlock: null,
      selectedTrackId: null,
      selectedClipId: null,
      selectedClipIds: [],
      timelineSelection: null,
      snappingEnabled: true,
      snapTargets: DEFAULT_SNAP_TARGETS,
      insertMode: false,
    })
  },

  setSelectedBookmarkId(id) {
    set({ selectedBookmarkId: id })
  },

  addBookmarks(kind, time) {
    const { tracks, timelineBookmarks, selectedClipIds } = get()
    if (!Number.isFinite(time) || time < 0) return false
    if (kind === 'timeline')
      return commitTimelineEdit(tracks, tracks, 'Add timeline bookmark', undefined, [
        ...timelineBookmarks,
        { ...newBookmarkDetails(), time },
      ])
    const eligible = new Set(clipsAtBookmarkTime(tracks, selectedClipIds, time))
    if (!eligible.size) return false
    const next = tracks.map((track) =>
      track.clips.some((clip) => eligible.has(clip))
        ? {
            ...track,
            clips: track.clips.map((clip) =>
              eligible.has(clip)
                ? {
                    ...clip,
                    bookmarks: [
                      ...(clip.bookmarks ?? []),
                      {
                        ...newBookmarkDetails(),
                        sourceTime: sourceAt(clip, time),
                      },
                    ],
                  }
                : clip,
            ),
          }
        : track,
    )
    return commitTimelineEdit(tracks, next, 'Add clip bookmarks')
  },

  changeBookmark(id, details) {
    const { tracks, timelineBookmarks } = get()
    if (details && !BookmarkDetailsSchema.safeParse(details).success) return false
    const update = <T extends BookmarkDetails & { id: string }>(bookmarks: T[]) =>
      bookmarks.flatMap((bookmark) =>
        bookmark.id !== id
          ? [bookmark]
          : details
            ? [
                {
                  ...bookmark,
                  color: details.color,
                  label: details.label?.trim() ? details.label : undefined,
                  description: details.description?.trim() ? details.description : undefined,
                },
              ]
            : [],
      )
    const label = details ? 'Edit bookmark' : 'Remove bookmark'
    const changed = timelineBookmarks.some((bookmark) => bookmark.id === id)
      ? commitTimelineEdit(tracks, tracks, label, undefined, update(timelineBookmarks))
      : commitTimelineEdit(
          tracks,
          tracks.map((track) =>
            track.clips.some((clip) => clip.bookmarks?.some((bookmark) => bookmark.id === id))
              ? {
                  ...track,
                  clips: track.clips.map((clip) =>
                    clip.bookmarks?.some((bookmark) => bookmark.id === id)
                      ? { ...clip, bookmarks: update(clip.bookmarks) }
                      : clip,
                  ),
                }
              : track,
          ),
          label,
        )
    if (changed && !details && get().selectedBookmarkId === id) set({ selectedBookmarkId: null })
    return changed
  },

  refreshAudioSources(audioSources) {
    set({ audioSources })
  },

  appendImportedTracks(importedTracks) {
    if (audioDropCommitLease || importedTracks.length === 0) return
    const imported = cloneTracks(importedTracks)
    set((state) => {
      const appendMissing = (tracks: Track[]) => {
        const ids = new Set(tracks.map((track) => track.id))
        const additions = imported.filter((track) => !ids.has(track.id))
        return additions.length ? [...tracks, ...additions] : tracks
      }
      // Import establishes a non-undoable baseline; older clip edits must retain that baseline.
      const rebase = (entry: HistoryEntry): HistoryEntry => ({
        ...entry,
        before: protectTimelineSnapshot(appendMissing(entry.before)),
      })
      return {
        tracks: protectTimelineSnapshot(appendMissing(state.tracks)),
        undoStack: state.undoStack.map(rebase),
        redoStack: state.redoStack.map(rebase),
      }
    })
  },

  // ── addAudioSource ─────────────────────────────────────────────────────────
  addAudioSource(audioSource) {
    const existing = get().audioSources.find((source) => source.id === audioSource.id)
    if (existing) {
      return existing.id
    }
    set((s) => ({ audioSources: [...s.audioSources, audioSource] }))
    return audioSource.id
  },

  // ── addTrack ────────────────────────────────────────────────────────────────
  addTrack(name, audioSourceId) {
    if (audioDropCommitLease) return ''
    const trackId = nextId('track')
    const track: Track = {
      id: trackId,
      name: name ?? `Track ${get().tracks.length + 1}`,
      clips: [],
      volume: 1,
      muted: false,
      solo: false,
      color: nextTrackColor(get().tracks.map((track) => track.color)),
      effects: [],
    }
    if (audioSourceId) {
      const source = get().audioSources.find((item) => item.id === audioSourceId)
      if (source) {
        track.clips.push({
          id: nextId('clip'),
          trackId,
          audioSourceId,
          sourceStart: 0,
          sourceEnd: source.metadata.durationSeconds,
          outputStart: 0,
          gain: 1,
          muted: false,
          effects: [],
        })
      }
    }
    set((s) => ({ tracks: protectTimelineSnapshot([...s.tracks, track]) }))
    markTimelineEdited()
    return trackId
  },

  setMixLink(mixTrackId, stemTrackIds, onBlocked = reportClipEditBlock) {
    const tracks = get().tracks
    const existing = tracks.find((track) => track.id === mixTrackId)?.mixLink?.stemTrackIds ?? []
    if (
      tracks.some(
        (track) =>
          stemTrackIds.includes(track.id) &&
          !existing.includes(track.id) &&
          track.clips.some((clip) => clip.locked || clip.group),
      )
    ) {
      onBlocked('protectedMixChild')
      return false
    }
    const next = changeMixLink(tracks, mixTrackId, stemTrackIds)
    return next
      ? get().commitStructuralEdit(tracks, next, 'Change Mix sources', undefined, false, onBlocked)
      : false
  },
  replaceMixSources(mixTrackId, start, end, stemTrackIds, previousRange, onBlocked) {
    const tracks = get().tracks
    const restored = previousRange
      ? changeMixSources(tracks, mixTrackId, previousRange.start, previousRange.end)
      : tracks
    const next = restored ? changeMixSources(restored, mixTrackId, start, end, stemTrackIds) : null
    return next
      ? get().commitStructuralEdit(tracks, next, 'Replace Mix audio', undefined, false, onBlocked)
      : false
  },
  restoreMixSources(mixTrackId, start, end, onBlocked) {
    const tracks = get().tracks
    const next = changeMixSources(tracks, mixTrackId, start, end)
    return next
      ? get().commitStructuralEdit(tracks, next, 'Restore Mix audio', undefined, false, onBlocked)
      : false
  },
  removeTrack(trackId) {
    const tracks = get().tracks
    const removed = tracks.find((track) => track.id === trackId)
    if (!removed) return false
    let next = tracks
    const master = linkedMasterForTrack(tracks, trackId)
    if (master)
      next = changeMixLink(
        next,
        master.id,
        master.mixLink!.stemTrackIds.filter((id) => id !== trackId),
      )!
    if (removed.mixLink) next = changeMixLink(next, trackId, [])!
    next = forgetDelayTrack(
      next.filter((track) => track.id !== trackId),
      trackId,
    )
    const changed = get().commitStructuralEdit(tracks, next, 'Remove track')
    if (changed && get().selectedTrackId === trackId) set({ selectedTrackId: null })
    return changed
  },

  setTrackGain(trackId, gainDb) {
    if (!Number.isFinite(gainDb) || gainDb < -24 || gainDb > 24) return
    const track = get().tracks.find((entry) => entry.id === trackId)
    if (!track || (track.gainDb ?? 0) === gainDb) return
    commitTrackSettings(trackId, { gainDb }, 'Adjust track gain')
  },

  setTrackVolume(trackId, volume) {
    if (!Number.isFinite(volume) || volume < 0 || volume > 1) return
    const track = get().tracks.find((entry) => entry.id === trackId)
    if (!track || track.volume === volume) return
    commitTrackSettings(trackId, { volume }, 'Adjust track volume')
  },

  toggleTrackNormalize(trackId) {
    const track = get().tracks.find((entry) => entry.id === trackId)
    if (!track) return
    const existing = track.effects.find((effect) => effect.type === 'normalize')
    const effects: Track['effects'] = existing
      ? track.effects.map((effect) =>
          effect === existing ? { ...effect, enabled: !effect.enabled } : effect,
        )
      : [
          ...track.effects,
          {
            id: nextId('normalize'),
            type: 'normalize',
            enabled: true,
            params: { ...NORMALIZE_DEFAULTS },
          },
        ]
    commitTrackSettings(trackId, { effects }, 'Toggle track normalization')
  },

  // ── updateTrack ─────────────────────────────────────────────────────────────
  updateTrack(trackId, patch) {
    if (linkedMasterForTrack(get().tracks, trackId)) return
    if (patch.mixLink !== undefined) return
    // Settings originate outside the store; callers retain ownership of their nested inputs.
    commitTrackSettings(trackId, structuredClone(patch), 'Update track')
  },

  // ── redactRange ───────────────────────────────────────────────────────────────
  redactRange(trackId, startTime, endTime) {
    return get().redactRanges(new Map([[trackId, { start: startTime, end: endTime }]]))
  },

  redactRanges(ranges) {
    const { tracks } = get()
    const next = tracks.map((track) => {
      const range = ranges.get(track.id)
      if (!range || linkedMasterForTrack(tracks, track.id)) return track
      const clips = addRedactions(track.clips, range.start, range.end, track.id)
      return clips.every((clip, index) => clip === track.clips[index]) ? track : { ...track, clips }
    })
    return (
      next.every((track, index) => track === tracks[index]) ||
      commitTimelineEdit(tracks, next, 'Redact selection')
    )
  },

  redactClipRanges(trackId, clipId, ranges) {
    if (linkedMasterForTrack(get().tracks, trackId)) return
    const { tracks } = get()
    const track = tracks.find((item) => item.id === trackId)
    const clip = track?.clips.find((item) => item.id === clipId)
    if (!track || !clip || ranges.length === 0) return
    if (
      ranges.some(
        (range) =>
          !Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end <= range.start,
      )
    )
      return
    const bounded = ranges
      .map((range) => ({
        start: Math.max(clip.sourceStart, range.start),
        end: Math.min(clip.sourceEnd, range.end),
      }))
      .filter((range) => range.end > range.start)
      .sort((left, right) => left.start - right.start)
    const merged: Array<{ start: number; end: number }> = []
    for (const range of bounded) {
      const last = merged[merged.length - 1]
      if (last && range.start <= last.end) last.end = Math.max(last.end, range.end)
      else merged.push({ ...range })
    }
    if (!merged.length) return
    let replacement = [clip]
    for (const range of merged) {
      replacement = addRedactions(
        replacement,
        atSource(clip, range.start),
        atSource(clip, range.end, true),
        trackId,
      )
    }
    if (replacement[0] === clip) return
    const next = tracks.map((item) =>
      item.id === trackId
        ? {
            ...item,
            clips: item.clips.flatMap((candidate) =>
              candidate.id === clipId ? replacement : [candidate],
            ),
          }
        : item,
    )
    commitTimelineEdit(tracks, next, 'Redact transcript selection')
  },

  redactTranscriptRange(trackId, expectedClips, range) {
    if (linkedMasterForTrack(get().tracks, trackId)) return false
    const { tracks } = get()
    const track = tracks.find((t) => t.id === trackId)
    const expected = [...expectedClips].sort((a, b) => a.outputStart - b.outputStart)
    if (
      !track ||
      !expected.length ||
      !Number.isFinite(range.start) ||
      !Number.isFinite(range.end) ||
      range.end <= range.start
    )
      return false
    const liveById = new Map(track.clips.map((clip) => [clip.id, clip]))
    if (
      expected.some((clip) => {
        const current = liveById.get(clip.id)
        return (
          !current ||
          !timelineValuesEqual(withoutClipProtection(current), withoutClipProtection(clip))
        )
      })
    )
      return false
    const clips = expected.map((clip) => liveById.get(clip.id)!)
    if (
      new Set(clips.map((c) => c.id)).size !== clips.length ||
      clips.some((c, i) => {
        return (
          c.audioSourceId !== clips[0].audioSourceId ||
          (i > 0 &&
            (Math.abs(clips[i - 1].sourceEnd - c.sourceStart) > 1e-7 ||
              Math.abs(clipFinish(clips[i - 1]) - c.outputStart) > 1e-7))
        )
      })
    )
      return false
    if (range.start < clips[0].sourceStart || range.end > clips[clips.length - 1].sourceEnd)
      return false
    const targeted = new Set(clips.map((c) => c.id))
    const start = atSource(clips[0], range.start)
    const end = atSource(clips[clips.length - 1], range.end, true)
    // Never include a second overlapping occurrence merely because its source time matches.
    if (
      clips.length > 1 &&
      track.clips.some((c) => !targeted.has(c.id) && c.outputStart < end && clipFinish(c) > start)
    )
      return false
    if (!clips.some((c) => c.sourceStart < range.end && c.sourceEnd > range.start)) return true
    const pieces = addRedactions(clips, start, end, trackId)
    if (pieces.every((clip, index) => clip === clips[index])) return true
    const next = tracks.map((item) =>
      item.id === trackId
        ? {
            ...item,
            clips: item.clips.flatMap((candidate) =>
              candidate.id === clips[0].id ? pieces : targeted.has(candidate.id) ? [] : [candidate],
            ),
          }
        : item,
    )
    return commitTimelineEdit(tracks, next, 'Redact transcript selection')
  },

  // ── removeClip ──────────────────────────────────────────────────────────────
  removeClip(clipId) {
    get().removeClips([clipId])
  },

  removeClips(ids) {
    const { tracks, selectedClipIds } = get()
    const removed = new Set(ids.filter((id) => !isLinkedClip(tracks, id)))
    if (!tracks.some((track) => track.clips.some((clip) => removed.has(clip.id)))) return false
    const next = tracks.map((track) => {
      const clips = track.clips.filter((clip) => !removed.has(clip.id))
      return clips.length === track.clips.length ? track : { ...track, clips }
    })
    return get().commitStructuralEdit(
      tracks,
      next,
      ids.length === 1 ? `remove clip ${ids[0]}` : 'Remove clips',
      selectedClipIds.filter((id) => !removed.has(id)),
    )
  },

  setClipsLocked(ids, locked) {
    const { tracks } = get()
    const targets = new Set(ids.filter((id) => !isLinkedClip(tracks, id)))
    const next = updateClipMetadata(tracks, targets, (clip) => ({
      ...clip,
      locked: locked || undefined,
    }))
    return commitTimelineEdit(
      tracks,
      next,
      locked ? 'Lock clips' : 'Unlock clips',
      undefined,
      undefined,
      targets,
    )
  },

  groupClips(ids) {
    const { tracks } = get()
    const selected = new Set(ids)
    const groupIds = new Set(
      tracks.flatMap((track) =>
        track.clips.flatMap((clip) => (selected.has(clip.id) && clip.group ? [clip.group.id] : [])),
      ),
    )
    const targets = new Set(
      tracks.flatMap((track) =>
        track.clips
          .filter((clip) => selected.has(clip.id) || (clip.group && groupIds.has(clip.group.id)))
          .map((clip) => clip.id),
      ),
    )
    if (targets.size < 2 || [...targets].some((id) => isLinkedClip(tracks, id))) return false
    const group = { id: crypto.randomUUID() }
    const next = updateClipMetadata(tracks, targets, (clip) => ({ ...clip, group }))
    const selection = normalizedSelection(next, [...targets], get().selectedClipId ?? undefined)
    return commitTimelineEdit(tracks, next, 'Group clips', selection)
  },

  changeClipGroup(groupId, name) {
    const { tracks } = get()
    const ids = new Set(groupMembers(tracks, groupId).map((clip) => clip.id))
    const group = name === null ? undefined : { id: groupId, name: name.trim() || undefined }
    const next = updateClipMetadata(tracks, ids, (clip) => ({ ...clip, group }))
    return commitTimelineEdit(tracks, next, name === null ? 'Ungroup clips' : 'Rename group')
  },

  // ── unmuteClip ──────────────────────────────────────────────────────────────
  unmuteClip(clipId) {
    get().setClipMuted(clipId, false)
  },

  // ── splitAt ─────────────────────────────────────────────────────────────────
  splitAt(time) {
    const { tracks, selectedClipId } = get()

    if (!selectedClipId || isLinkedClip(tracks, selectedClipId)) return

    let targetTrackId: string | null = null
    let targetClip: Clip | null = null

    for (const track of tracks) {
      const clip = track.clips.find((c) => c.id === selectedClipId)
      if (clip) {
        targetTrackId = track.id
        targetClip = clip
        break
      }
    }

    if (!targetTrackId || !targetClip) return

    // Only split if the playhead is inside the selected clip's output range
    const clipOutputEnd = clipFinish(targetClip)
    if (time <= targetClip.outputStart || time >= clipOutputEnd) return

    const splitSource = sourceAt(targetClip, time)
    if (splitSource <= targetClip.sourceStart || splitSource >= targetClip.sourceEnd) return
    const partitioned = partitionDelay(tracks, targetClip, time)
    const owner = partitioned
      .find((t) => t.id === targetTrackId)!
      .clips.find((c) => c.id === selectedClipId)!
    const left: Clip = {
      ...targetClip,
      id: nextId('clip'),
      sourceEnd: splitSource,
      fades: targetClip.fades?.in ? { in: targetClip.fades.in } : undefined,
      redactions: (targetClip.redactions ?? [])
        .filter((r) => r.sourceStart < splitSource)
        .map((r) => ({
          ...r,
          crossfade: r.crossfade ? { ...r.crossfade } : undefined,
          id: nextId('redaction'),
          sourceEnd: Math.min(r.sourceEnd, splitSource),
        })),
      // outputStart unchanged — left clip starts where it always started
    }
    const right: Clip = {
      ...targetClip,
      id: nextId('clip'),
      sourceStart: splitSource,
      outputStart: time,
      fades: targetClip.fades?.out ? { out: targetClip.fades.out } : undefined,
      redactions: (targetClip.redactions ?? [])
        .filter((r) => r.sourceEnd > splitSource)
        .map((r) => ({
          ...r,
          crossfade: r.crossfade ? { ...r.crossfade } : undefined,
          id: nextId('redaction'),
          sourceStart: Math.max(r.sourceStart, splitSource),
        })),
    }

    for (const piece of [left, right]) {
      piece.delays = splitClipDelays(owner, time, splitSource, piece === left)
      piece.bookmarks = bookmarksInSourceRange(
        targetClip.bookmarks,
        piece.sourceStart,
        piece.sourceEnd,
      )
      piece.sourceOverrides = targetClip.sourceOverrides
        ?.filter((override) =>
          piece === left
            ? override.sourceStart < right.sourceStart
            : override.sourceEnd > right.sourceStart,
        )
        .map((override) => ({
          ...override,
          id: nextId('override'),
          sourceStart:
            piece === right
              ? Math.max(override.sourceStart, right.sourceStart)
              : override.sourceStart,
          sourceEnd:
            piece === left ? Math.min(override.sourceEnd, right.sourceStart) : override.sourceEnd,
          stemTrackIds: [...override.stemTrackIds],
        }))
    }
    const next = partitioned.map((t) =>
      t.id === targetTrackId
        ? { ...t, clips: t.clips.flatMap((c) => (c.id === targetClip!.id ? [left, right] : [c])) }
        : t,
    )
    get().commitStructuralEdit(
      tracks,
      synchronizeMixEdits(partitioned, next),
      `split at ${time.toFixed(1)}`,
      [],
      true,
    )
  },

  // ── moveClip ────────────────────────────────────────────────────────────────
  moveClip(clipId, newOutputStart, newTrackId) {
    const { tracks } = get()
    const srcTrack = tracks.find((t) => t.clips.some((c) => c.id === clipId))
    if (!srcTrack) return
    const destId = newTrackId ?? srcTrack.id
    if (!tracks.some((track) => track.id === destId)) return
    const placement = planClipPlacement(tracks, [clipId], clipId, newOutputStart, destId, {
      insert: false,
    })
    if (placement)
      get().commitStructuralEdit(tracks, placement.tracks, `move clip ${clipId}`, [clipId])
  },

  commitStructuralEdit(
    expected,
    next,
    label,
    selectedIds,
    synchronized = false,
    onBlocked = reportClipEditBlock,
  ) {
    const state = get()
    if (state.tracks !== expected || timelineValuesEqual(expected, next)) return false
    if (!synchronized) {
      if (
        expected.some(
          (track) =>
            linkedMasterForTrack(next, track.id) &&
            linkedMasterForTrack(expected, track.id) &&
            !timelineValuesEqual(
              track,
              next.find((item) => item.id === track.id),
            ),
        )
      )
        return false
      next = synchronizeMixEdits(expected, next)
    }
    next = dissolveGroupsAfterRemoval(expected, next)
    const locked = changedLockedClip(expected, next) ?? changedLockedRoutingClip(expected, next)
    if (locked) {
      onBlocked('lockedClip', locked.id)
      return false
    }
    // Active substitutions cannot become ambiguous or lose their raw source coverage.
    for (const track of next)
      for (const clip of track.clips)
        for (const override of clip.sourceOverrides ?? []) {
          const start = Math.max(clip.sourceStart, override.sourceStart)
          const end = Math.min(clip.sourceEnd, override.sourceEnd)
          if (
            end > start &&
            !changeMixSources(
              next,
              track.id,
              atSource(clip, start),
              atSource(clip, end, true),
              override.stemTrackIds,
            )
          )
            return false
        }
    for (const track of next.filter((track) => linkedMasterForTrack(next, track.id)))
      for (const clip of track.clips) {
        const source = state.audioSources.find((source) => source.id === clip.audioSourceId)
        if (
          clip.sourceStart < 0 ||
          (source && clip.sourceEnd > source.metadata.durationSeconds + 1e-8)
        )
          return false
      }
    const ids = selectedIds ?? state.selectedClipIds
    const primary =
      selectedIds === undefined && state.selectedClipId ? state.selectedClipId : selectedIds?.[0]
    const selection = normalizedSelection(next, ids, primary)
    const selectedTrackId = selection.selectedClipId
      ? (next.find((track) => track.clips.some((clip) => clip.id === selection.selectedClipId))
          ?.id ?? state.selectedTrackId)
      : state.selectedTrackId
    return commitTimelineEdit(expected, next, label, { ...selection, selectedTrackId })
  },

  // ── selectedClipId ──────────────────────────────────────────────────────────
  setSelectedClipId(id) {
    get().setSelectedClipIds(id ? [id] : [], id ?? undefined)
  },

  setSelectedClipIds(ids, primaryId) {
    set((state) => normalizedSelection(state.tracks, ids, primaryId))
  },

  selectRedaction(clipId, redactionId) {
    const track = get().tracks.find((t) =>
      t.clips.some((c) => c.id === clipId && c.redactions?.some((r) => r.id === redactionId)),
    )
    if (!track) return
    set({
      selectedClipId: null,
      selectedClipIds: [],
      selectedTrackId: track.id,
      timelineSelection: { kind: 'redaction', clipId, redactionId },
    })
  },

  setCrossfadeEditing(clipId, redactionId, editing) {
    if (
      editing &&
      get().tracks.some((track) => track.clips.some((clip) => clip.id === clipId && clip.locked))
    ) {
      reportClipEditBlock('lockedClip', clipId)
      return
    }
    const selection = get().timelineSelection
    if (
      !editing &&
      (selection?.kind !== 'redaction' ||
        selection.clipId !== clipId ||
        selection.redactionId !== redactionId)
    )
      return
    if (editing) get().selectRedaction(clipId, redactionId)
    const current = get().timelineSelection
    if (
      current?.kind === 'redaction' &&
      current.clipId === clipId &&
      current.redactionId === redactionId
    ) {
      set({ timelineSelection: { ...current, editingCrossfade: editing } })
    }
  },

  updateClipFade(expectedClip, generation, direction, fade) {
    const { tracks, projectGeneration } = get()
    if (generation !== projectGeneration || isLinkedClip(tracks, expectedClip.id)) return
    const track = tracks.find((track) => track.clips.includes(expectedClip))
    if (!track) return
    const parsed = ClipFadeSchema.safeParse(fade)
    if (!parsed.success || (!parsed.data.enabled && !expectedClip.fades?.[direction])) return
    if (timelineValuesEqual(expectedClip.fades?.[direction], parsed.data)) return
    const next = tracks.map((item) =>
      item === track
        ? {
            ...item,
            clips: item.clips.map((clip) =>
              clip === expectedClip
                ? { ...clip, fades: { ...clip.fades, [direction]: parsed.data } }
                : clip,
            ),
          }
        : item,
    )
    commitTimelineEdit(tracks, next, direction === 'in' ? 'Edit fade in' : 'Edit fade out')
  },

  updateRedactionCrossfade(clipId, redactionId, settings) {
    if (isLinkedClip(get().tracks, clipId)) return
    const parsed = CrossfadeSettingsSchema.safeParse(settings)
    if (!parsed.success) return
    const { tracks } = get()
    const redaction = tracks
      .flatMap((t) => t.clips)
      .find((c) => c.id === clipId)
      ?.redactions?.find((r) => r.id === redactionId)
    if (!redaction || timelineValuesEqual(redaction.crossfade, parsed.data)) return
    const next = tracks.map((track) =>
      track.clips.some((clip) => clip.id === clipId)
        ? {
            ...track,
            clips: track.clips.map((clip) =>
              clip.id === clipId
                ? {
                    ...clip,
                    redactions: clip.redactions?.map((item) =>
                      item.id === redactionId ? { ...item, crossfade: { ...parsed.data } } : item,
                    ),
                  }
                : clip,
            ),
          }
        : track,
    )
    commitTimelineEdit(tracks, next, 'Edit crossfade')
  },

  applyPauses(expected, cuts) {
    return (
      cuts.length > 0 && commitTimelineEdit(expected, applyPauses(expected, cuts), 'Shorten pauses')
    )
  },
  reviewPauses(action, eventId) {
    const { tracks } = get()
    return commitTimelineEdit(
      tracks,
      reviewPauses(tracks, action, eventId),
      'Review pauses',
      action === 'remove' ? { timelineSelection: null } : undefined,
    )
  },
  updateRedaction(clipId, redactionId, range, mode = 'resize') {
    if (isLinkedClip(get().tracks, clipId)) return
    const { tracks } = get()
    const clip = tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)
    const redaction = clip?.redactions?.find((r) => r.id === redactionId)
    // A translation keeps hidden trim metadata and the original duration.
    // It cannot move the visible part beyond the clip or extend hidden overhang.
    const delta = redaction ? range.sourceStart - redaction.sourceStart : 0
    const validMove =
      clip &&
      redaction &&
      mode === 'move' &&
      Math.abs(range.sourceEnd - redaction.sourceEnd - delta) < 1e-9 &&
      range.sourceStart >= Math.min(clip.sourceStart, redaction.sourceStart) &&
      range.sourceEnd <= Math.max(clip.sourceEnd, redaction.sourceEnd)
    if (
      !clip ||
      !redaction ||
      !Number.isFinite(range.sourceStart) ||
      !Number.isFinite(range.sourceEnd) ||
      (mode === 'move' && !validMove) ||
      (!validMove &&
        range.sourceStart !== redaction.sourceStart &&
        (range.sourceStart < clip.sourceStart || range.sourceStart >= clip.sourceEnd)) ||
      (!validMove &&
        range.sourceEnd !== redaction.sourceEnd &&
        (range.sourceEnd > clip.sourceEnd || range.sourceEnd <= clip.sourceStart)) ||
      range.sourceEnd <= range.sourceStart ||
      (range.sourceStart === redaction.sourceStart && range.sourceEnd === redaction.sourceEnd)
    )
      return
    const next = tracks.map((track) =>
      track.clips.some((candidate) => candidate.id === clipId)
        ? {
            ...track,
            clips: track.clips.map((candidate) =>
              candidate.id === clipId
                ? {
                    ...candidate,
                    redactions: candidate.redactions?.map((item) =>
                      item.id === redactionId ? { ...item, ...range } : item,
                    ),
                  }
                : candidate,
            ),
          }
        : track,
    )
    const pending = pendingEdit(redaction)
    commitTimelineEdit(
      tracks,
      pending ? reviewPauses(next, 'approve', pending.eventId) : next,
      'Edit redaction',
    )
  },

  removeRedaction(clipId, redactionId) {
    if (isLinkedClip(get().tracks, clipId)) return
    const { tracks } = get()
    const edit = tracks
      .flatMap((t) => t.clips)
      .find((c) => c.id === clipId)
      ?.redactions?.find((r) => r.id === redactionId)
    const automatic = edit && pendingEdit(edit)
    if (automatic) {
      get().reviewPauses('remove', automatic.eventId)
      return
    }
    if (
      !tracks.some((t) =>
        t.clips.some((c) => c.id === clipId && c.redactions?.some((r) => r.id === redactionId)),
      )
    )
      return
    const next = tracks.map((track) =>
      track.clips.some((clip) => clip.id === clipId)
        ? {
            ...track,
            clips: track.clips.map((clip) =>
              clip.id === clipId
                ? {
                    ...clip,
                    redactions: clip.redactions?.filter((item) => item.id !== redactionId),
                  }
                : clip,
            ),
          }
        : track,
    )
    commitTimelineEdit(tracks, next, 'Remove redaction', { timelineSelection: null })
  },

  setClipMuted(clipId, muted) {
    get().setClipsMuted([clipId], muted)
  },

  setClipsMuted(ids, muted) {
    const { tracks } = get()
    const selected = new Set(ids.filter((id) => !isLinkedClip(tracks, id)))
    if (
      !tracks.some((track) =>
        track.clips.some((clip) => selected.has(clip.id) && clip.muted !== muted),
      )
    )
      return false
    const next = tracks.map((track) => {
      if (!track.clips.some((clip) => selected.has(clip.id) && clip.muted !== muted)) return track
      return {
        ...track,
        clips: track.clips.map((clip) =>
          selected.has(clip.id) && clip.muted !== muted ? { ...clip, muted } : clip,
        ),
      }
    })
    return get().commitStructuralEdit(tracks, next, muted ? 'Mute clips' : 'Unmute clips')
  },

  setSnappingEnabled(enabled) {
    set(({ snapTargets }) => ({
      snappingEnabled: enabled,
      snapTargets: enabled && !snapTargets.length ? DEFAULT_SNAP_TARGETS : snapTargets,
    }))
  },

  toggleSnapTarget(target) {
    set((state) => {
      const snapTargets = state.snapTargets.includes(target)
        ? state.snapTargets.filter((choice) => choice !== target)
        : [...state.snapTargets, target]
      return { snapTargets, snappingEnabled: state.snappingEnabled && snapTargets.length > 0 }
    })
  },

  setInsertMode(enabled) {
    set({ insertMode: enabled })
  },

  // ── selectedTrackId ─────────────────────────────────────────────────────────
  setSelectedTrackId(id) {
    set({ selectedTrackId: id })
  },

  // ── undo ────────────────────────────────────────────────────────────────────
  recordDomainEdit(edit) {
    set((state) => ({
      undoStack: [
        ...state.undoStack,
        {
          before: protectTimelineSnapshot(state.tracks),
          bookmarksBefore: state.timelineBookmarks,
          label: edit.label,
          domainEdit: edit,
        },
      ],
      redoStack: [],
    }))
  },

  undo() {
    if (audioDropCommitLease || useEditorHistoryStore.getState().busy) return
    const { undoStack, tracks, timelineBookmarks } = get()
    if (undoStack.length === 0) return
    const entry = undoStack[undoStack.length - 1]
    if (entry.domainEdit) return useEditorHistoryStore.getState().perform(entry.domainEdit, 'undo')

    // Capture current state as a redo entry so we can re-apply this op.
    // The redo entry's `before` is the state we are about to revert FROM (i.e. current tracks),
    const redoEntry: HistoryEntry = {
      before: protectTimelineSnapshot(tracks),
      bookmarksBefore: timelineBookmarks,
      label: entry.label,
    }

    set((s) => ({
      tracks: entry.before,
      timelineBookmarks: entry.bookmarksBefore ?? timelineBookmarks,
      selectedBookmarkId: null,
      undoStack: s.undoStack.slice(0, -1),
      redoStack: [...s.redoStack, redoEntry],
      selectedClipId: null,
      selectedClipIds: [],
      timelineSelection: null,
      clipEditBlock: null,
    }))
    markTimelineEdited()
  },

  // ── redo ────────────────────────────────────────────────────────────────────
  redo() {
    if (audioDropCommitLease || useEditorHistoryStore.getState().busy) return
    const { redoStack, tracks, timelineBookmarks } = get()
    if (redoStack.length === 0) return
    const entry = redoStack[redoStack.length - 1]
    if (entry.domainEdit) return useEditorHistoryStore.getState().perform(entry.domainEdit, 'redo')

    // Capture current (pre-redo) state as an undo entry so the user can undo again.
    const undoEntry: HistoryEntry = {
      before: protectTimelineSnapshot(tracks),
      bookmarksBefore: timelineBookmarks,
      label: entry.label,
    }

    set((s) => ({
      tracks: entry.before,
      timelineBookmarks: entry.bookmarksBefore ?? timelineBookmarks,
      selectedBookmarkId: null,
      redoStack: s.redoStack.slice(0, -1),
      undoStack: [...s.undoStack, undoEntry],
      selectedClipId: null,
      selectedClipIds: [],
      timelineSelection: null,
      clipEditBlock: null,
    }))
    markTimelineEdited()
  },

  // ── getAllClips / getPrimaryClips ────────────────────────────────────────────
  getAllClips() {
    return get()
      .tracks.flatMap((t) => t.clips)
      .sort((a, b) => a.outputStart - b.outputStart)
  },

  getPrimaryClips() {
    const { tracks } = get()
    if (tracks.length === 0) return []
    return [...tracks[0].clips].sort((a, b) => a.sourceStart - b.sourceStart)
  },

  // ── reset ────────────────────────────────────────────────────────────────────
  reset() {
    audioDropCommitLease = undefined
    set((state) => ({ ...initialState, projectGeneration: state.projectGeneration + 1 }))
  },
}))

// ── Clip surgery helpers ───────────────────────────────────────────────────────

/** Add source-relative overlays, preserving the underlying clip occurrences. */
function addRedactions(clips: Clip[], startTime: number, endTime: number, trackId: string): Clip[] {
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) return clips
  const result: Clip[] = []

  for (const clip of clips) {
    const clipOutputEnd = clipFinish(clip)
    // Clip entirely outside the mute range — keep as-is
    if (clipOutputEnd <= startTime || clip.outputStart >= endTime) {
      result.push(clip)
      continue
    }

    const muteOutputStart = Math.max(clip.outputStart, startTime)
    const muteOutputEnd = Math.min(clipOutputEnd, endTime)
    const effectiveMuteStart = sourceAt(clip, muteOutputStart)
    const effectiveMuteEnd = sourceAt(clip, muteOutputEnd)
    if (
      effectiveMuteStart >= effectiveMuteEnd ||
      redactionCoverage(clip, effectiveMuteStart, effectiveMuteEnd) === 'full'
    ) {
      result.push(clip)
      continue
    }

    result.push({
      ...clip,
      trackId,
      redactions: [
        ...(clip.redactions ?? []),
        {
          id: nextId('redaction'),
          sourceStart: effectiveMuteStart,
          sourceEnd: effectiveMuteEnd,
          crossfade: { ...DEFAULT_CROSSFADE_SETTINGS },
        },
      ],
    })
  }

  return result
}

/** Level gestures submit a single completed value so history is independent of pointer event count. */
function commitTrackSettings(
  trackId: string,
  patch: Partial<Omit<Track, 'id' | 'clips'>>,
  label: string,
): void {
  const state = useTimelineStore.getState()
  if (linkedMasterForTrack(state.tracks, trackId)) return
  if (!state.tracks.some((track) => track.id === trackId)) return
  const tracks = state.tracks.map((track) =>
    track.id === trackId ? { ...track, ...patch } : track,
  )
  commitTimelineEdit(state.tracks, tracks, label)
}
import type { AudioDropDelta } from '@shared/import.types'
