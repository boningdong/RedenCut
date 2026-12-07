import { beforeEach, describe, expect, it } from 'vitest'
import type { Clip, Track } from '@shared/ProjectTypes'
import type { WorkspaceToken } from '@shared/session.types'
import { useTimelineStore } from './TimelineStore'
import { useEditorStore } from './editor.store'
import { planClipPlacement } from '../domain/TimelinePlacement'

const clip = (id: string, trackId = 'track', outputStart = 0): Clip => ({
  id,
  trackId,
  audioSourceId: '00000000-0000-4000-8000-000000000001' as Clip['audioSourceId'],
  sourceStart: 0,
  sourceEnd: 2,
  outputStart,
  gain: 1,
  muted: false,
  effects: [],
})

const makeTracks = (): Track[] => [
  {
    id: 'track',
    name: 'Track',
    clips: [clip('one'), clip('two', 'track', 3)],
    volume: 1,
    muted: false,
    solo: false,
    color: '#fff',
    effects: [],
  },
]

const state = () => useTimelineStore.getState()

beforeEach(() => {
  useEditorStore.getState().reset()
  state().reset()
  useTimelineStore.setState({ tracks: makeTracks() })
})

describe('timeline editing state', () => {
  it('protects mixed mutations and indirect Insert shifts without consuming Undo or Redo', () => {
    state().setClipsLocked(['two'], true)
    state().setTrackVolume('track', 0.7)
    void state().undo()
    const { tracks, undoStack, redoStack } = state()
    useEditorStore.getState().loadSession({
      workspaceToken: 'clip-protection-test' as WorkspaceToken,
      revision: 1,
      workspace: { kind: 'temporary', displayName: 'Untitled', portable: true },
      sources: [],
      speechAnalyses: [],
      draft: {
        tracks,
        export: { format: 'mp3', targetLUFS: -16, truePeakDbTP: -1.5, sampleRate: 48_000 },
      },
    })
    const plan = planClipPlacement(tracks, ['one'], 'one', 3, 'track', { insert: true })!
    expect(plan.tracks[0].clips.find(({ id }) => id === 'two')?.outputStart).toBe(5)
    expect(state().commitStructuralEdit(tracks, plan.tracks, 'Insert clip')).toBe(false)
    expect(state().redactRange('track', 1, 4)).toBe(false)
    expect(state().removeClips(['one', 'two'])).toBe(false)
    expect(state().setClipsMuted(['one', 'two'], true)).toBe(false)
    state().setSelectedClipId('two')
    state().splitAt(4)
    expect(state().removeTrack('track')).toBe(false)
    expect(state().tracks).toBe(tracks)
    expect(state().undoStack).toBe(undoStack)
    expect(state().redoStack).toBe(redoStack)
    expect(state().clipEditBlock?.reason).toBe('lockedClip')
    expect(useEditorStore.getState()).toMatchObject({ localEditRevision: 0, isDirty: false })

    state().setClipsLocked(['two'], false)
    const unlocked = state().tracks
    const unlockedPlan = planClipPlacement(unlocked, ['one'], 'one', 3, 'track', { insert: true })!
    expect(state().commitStructuralEdit(unlocked, unlockedPlan.tracks, 'Insert clip')).toBe(true)
    expect(state().tracks[0].clips.find(({ id }) => id === 'two')?.outputStart).toBe(5)
  })

  it('shares an optional group name and protects the locked member through history', () => {
    expect(state().groupClips(['one', 'two'])).toBe(true)
    const group = state().tracks[0].clips[0].group!
    expect(group.name).toBeUndefined()
    expect(state().changeClipGroup(group.id, ' Intro ')).toBe(true)
    expect(state().tracks[0].clips.map((item) => item.group?.name)).toEqual(['Intro', 'Intro'])
    state().setClipsLocked(['two'], true)
    expect(state().changeClipGroup(group.id, 'Outro')).toBe(false)
    expect(state().changeClipGroup(group.id, null)).toBe(false)
    expect(state().removeClips(['one'])).toBe(true)
    expect(state().tracks[0].clips[0]).toMatchObject({
      id: 'two',
      locked: true,
      group: { name: 'Intro' },
    })
    void state().undo()
    expect(state().tracks[0].clips.map((item) => item.id)).toEqual(['one', 'two'])
    void state().redo()
    expect(state().tracks[0].clips).toHaveLength(1)
    state().setClipsLocked(['two'], false)
    expect(state().changeClipGroup(group.id, null)).toBe(true)
    expect(state().tracks[0].clips[0].group).toBeUndefined()
  })

  it('protects clip bookmarks and fades while permitting fixed bookmarks', () => {
    state().setSelectedClipId('one')
    expect(state().addBookmarks('clip', 1)).toBe(true)
    const bookmark = state().tracks[0].clips[0].bookmarks![0]
    const expectedClip = state().tracks[0].clips[0]
    const fade = { enabled: true, durationSeconds: 0.5, curve: 's' } as const
    state().setClipsLocked(['one'], true)
    expect(state().changeBookmark(bookmark.id, null)).toBe(false)
    expect(state().addBookmarks('clip', 1.5)).toBe(false)
    expect(state().addBookmarks('timeline', 1.5)).toBe(true)
    const { projectGeneration, tracks } = state()
    state().updateClipFade(expectedClip, projectGeneration, 'in', fade)
    state().updateClipFade(tracks[0].clips[0], projectGeneration, 'in', fade)
    expect(state().tracks).toBe(tracks)
    expect(state().clipEditBlock?.reason).toBe('lockedClip')
  })
  it('normalizes unique valid selection IDs and a valid primary clip', () => {
    state().setSelectedClipIds(['two', 'missing', 'one', 'two'], 'one')
    expect(state().selectedClipIds).toEqual(['two', 'one'])
    expect(state().selectedClipId).toBe('one')
    expect(state().timelineSelection).toEqual({ kind: 'clip', clipId: 'one' })

    state().setSelectedClipId('two')
    expect(state().selectedClipIds).toEqual(['two'])
    expect(state().selectedClipId).toBe('two')
  })

  it('guardedly commits one history entry and rejects stale or no-op snapshots', () => {
    const expected = state().tracks
    const next = [
      { ...expected[0], clips: expected[0].clips.map((item) => ({ ...item, muted: true })) },
    ]
    expect(state().commitStructuralEdit(expected, next, 'Mute selection', ['one', 'two'])).toBe(
      true,
    )
    expect(state().undoStack).toHaveLength(1)
    expect(state().selectedClipIds).toEqual(['one', 'two'])
    expect(state().commitStructuralEdit(expected, makeTracks(), 'stale')).toBe(false)
    expect(state().commitStructuralEdit(state().tracks, state().tracks, 'same')).toBe(false)
    expect(state().undoStack).toHaveLength(1)
  })

  it('invalidates redo after either a redaction or a track setting edit', () => {
    state().setClipsMuted(['one'], true)
    void state().undo()
    expect(state().redoStack).toHaveLength(1)

    state().redactRange('track', 0.25, 0.75)
    expect(state().undoStack).toHaveLength(1)
    expect(state().redoStack).toHaveLength(0)
    void state().undo()
    expect(state().tracks[0].clips[0].redactions).toBeUndefined()
    expect(state().redoStack).toHaveLength(1)

    state().setTrackVolume('track', 0.5)
    expect(state().undoStack).toHaveLength(1)
    expect(state().redoStack).toHaveLength(0)
    void state().undo()
    expect(state().tracks[0].volume).toBe(1)
  })

  it('syncs the selected track to the primary clip after a guarded cross-track commit', () => {
    const expected = [
      ...state().tracks,
      {
        ...state().tracks[0],
        id: 'other',
        name: 'Other',
        clips: [] as Clip[],
      },
    ]
    useTimelineStore.setState({ tracks: expected, selectedTrackId: 'track' })
    const moving = expected[0].clips[0]
    const next = [
      { ...expected[0], clips: expected[0].clips.slice(1) },
      { ...expected[1], clips: [{ ...moving, trackId: 'other', outputStart: 8 }] },
    ]
    expect(state().commitStructuralEdit(expected, next, 'Move clip', ['one'])).toBe(true)
    expect(state().selectedTrackId).toBe('other')
  })

  it('removes and mutes batches atomically with normalized selection and one undo each', () => {
    state().setSelectedClipIds(['one', 'two'], 'two')
    state().setClipsMuted(['one', 'two'], true)
    expect(state().tracks[0].clips.every((item) => item.muted)).toBe(true)
    expect(state().undoStack).toHaveLength(1)

    state().removeClips(['one', 'missing'])
    expect(state().tracks[0].clips.map((item) => item.id)).toEqual(['two'])
    expect(state().selectedClipIds).toEqual(['two'])
    expect(state().selectedClipId).toBe('two')
    expect(state().undoStack).toHaveLength(2)
  })

  it('promotes the next selected clip when the primary clip is removed', () => {
    state().setSelectedClipIds(['one', 'two'], 'one')
    state().removeClips(['one'])
    expect(state().selectedClipIds).toEqual(['two'])
    expect(state().selectedClipId).toBe('two')
    expect(state().timelineSelection).toEqual({ kind: 'clip', clipId: 'two' })
  })

  it('clears multi-selection on undo, redo, load, and reset', () => {
    state().setSelectedClipIds(['one', 'two'])
    state().removeClips(['one'])
    void state().undo()
    expect(state().selectedClipIds).toEqual([])
    expect(state().selectedClipId).toBeNull()
    void state().redo()
    expect(state().selectedClipIds).toEqual([])

    state().setSelectedClipIds(['two'])
    state().loadFromProject([], makeTracks())
    expect(state().selectedClipIds).toEqual([])
    state().setSelectedClipIds(['one'])
    state().reset()
    expect(state().selectedClipIds).toEqual([])
  })

  it('resets interaction preferences on project replacement', () => {
    for (const replaceProject of [() => state().loadFromProject([], makeTracks()), state().reset]) {
      state().setSnappingEnabled(false)
      state().toggleSnapTarget('playhead')
      state().setInsertMode(true)
      replaceProject()
      expect(state()).toMatchObject({
        snappingEnabled: true,
        snapTargets: ['clipEdges', 'bookmarks', 'playhead'],
        insertMode: false,
      })
    }
  })

  it('edits Snap choices independently of the master switch without timeline history', () => {
    state().toggleSnapTarget('clipEdges')
    state().toggleSnapTarget('bookmarks')
    expect(state().snappingEnabled).toBe(true)
    state().toggleSnapTarget('playhead')
    expect(state().snappingEnabled).toBe(false)
    expect(state().snapTargets).toEqual([])

    state().toggleSnapTarget('bookmarks')
    state().toggleSnapTarget('playhead')
    expect(state().snappingEnabled).toBe(false)
    state().setSnappingEnabled(true)
    expect(state()).toMatchObject({ snappingEnabled: true, snapTargets: ['bookmarks', 'playhead'] })
    state().setSnappingEnabled(false)
    expect(state().snapTargets).toEqual(['bookmarks', 'playhead'])

    state().toggleSnapTarget('bookmarks')
    state().toggleSnapTarget('playhead')
    state().setSnappingEnabled(true)
    expect(state().snappingEnabled).toBe(true)
    expect(state().snapTargets).toEqual(['clipEdges', 'bookmarks', 'playhead'])
    expect(state().undoStack).toHaveLength(0)
  })

  it('advances project generation only when project state is replaced', () => {
    const generation = state().projectGeneration
    state().setClipsMuted(['one'], true)
    expect(state().projectGeneration).toBe(generation)
    state().loadFromProject([], makeTracks())
    expect(state().projectGeneration).toBe(generation + 1)
    state().reset()
    expect(state().projectGeneration).toBe(generation + 2)
  })

  it('does not delete a clip when moveClip receives a missing destination', () => {
    state().moveClip('one', 10, 'missing')
    expect(state().tracks).toEqual(makeTracks())
    expect(state().undoStack).toHaveLength(0)
  })
})
