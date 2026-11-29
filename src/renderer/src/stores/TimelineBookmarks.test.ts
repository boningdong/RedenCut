import { afterEach, expect, it } from 'vitest'
import type { Track } from '@shared/ProjectTypes'
import { DEFAULT_BOOKMARK_COLOR } from '@shared/ProjectTypes'
import { trimClip } from '../domain/TimelineEdits'
import { useTimelineStore } from './TimelineStore'

const timeline = useTimelineStore.getState
const track = (id: string, outputStart = 0): Track => ({
  id,
  name: id,
  color: '#fff',
  effects: [],
  volume: 1,
  muted: false,
  solo: false,
  clips: [
    {
      id: `${id}-clip`,
      trackId: id,
      audioSourceId: `source-${id}` as Track['clips'][number]['audioSourceId'],
      sourceStart: 0,
      sourceEnd: 10,
      outputStart,
      muted: false,
      gain: 1,
      effects: [],
    },
  ],
})

const times = (index: number) =>
  timeline().tracks[index].clips.map(
    (clip) => clip.bookmarks?.map((bookmark) => bookmark.sourceTime) ?? [],
  )

afterEach(() => timeline().reset())

it('adds selected containing clip bookmarks in one history step and keeps fixed marks independent', async () => {
  timeline().loadFromProject([], [track('a'), track('b', 2), track('c', 20)])
  timeline().setSelectedClipIds(['a-clip', 'b-clip', 'c-clip'])
  expect(timeline().addBookmarks('timeline', 5)).toBe(true)
  expect(timeline().addBookmarks('clip', 5)).toBe(true)
  expect([times(0), times(1), times(2)]).toEqual([[[5]], [[3]], [[]]])
  const fixed = timeline().timelineBookmarks[0]
  expect(fixed).toMatchObject({ color: DEFAULT_BOOKMARK_COLOR, time: 5 })
  expect(timeline().selectedClipIds).toEqual(['a-clip', 'b-clip', 'c-clip'])
  await timeline().undo()
  expect([times(0), times(1)]).toEqual([[[]], [[]]])
  expect(timeline().timelineBookmarks).toEqual([fixed])
  await timeline().redo()
  expect([times(0), times(1)]).toEqual([[[5]], [[3]]])
  expect(timeline().changeBookmark(fixed.id, { color: DEFAULT_BOOKMARK_COLOR, label: '' })).toBe(
    false,
  )
  expect(timeline().changeBookmark(fixed.id, null)).toBe(true)
  await timeline().undo()
  expect(timeline().timelineBookmarks).toEqual([fixed])
})

it('partitions split points, trims both layers without hiding bookmarks, and restores via Undo', async () => {
  timeline().loadFromProject([], [track('master'), track('backup')])
  timeline().setSelectedClipIds(['master-clip', 'backup-clip'], 'master-clip')
  for (const time of [2, 4, 6]) expect(timeline().addBookmarks('clip', time)).toBe(true)
  expect(timeline().setMixLink('master', ['backup'])).toBe(true)
  timeline().splitAt(4)
  expect(times(0)).toEqual([[2], [4, 6]])
  expect(times(1)).toEqual([[2], [4, 6]])

  const right = timeline().tracks[0].clips[1]
  const trim = (edge: 'start' | 'end', time: number) => {
    const before = timeline().tracks
    const next = trimClip(before, right.id, edge, time, 10)
    expect(next).not.toBeNull()
    expect(timeline().commitStructuralEdit(before, next!, 'Trim clip')).toBe(true)
  }
  trim('end', 6)
  expect(times(0)).toEqual([[2], [4]])
  expect(times(1)).toEqual([[2], [4]])
  expect(
    timeline().tracks[0].mixLink?.hiddenSegments?.flatMap(({ clip }) => clip.bookmarks ?? []),
  ).toEqual([])
  await timeline().undo()
  expect(times(1)).toEqual([[2], [4, 6]])
  await timeline().redo()
  trim('end', 9)
  expect(times(0)).toEqual([[2], [4]])
  expect(times(1)).toEqual([[2], [4]])
  timeline().removeClip(right.id)
  expect(times(1)).toEqual([[2]])
  await timeline().undo()
  expect(times(1)).toEqual([[2], [4]])
})

it('does not lose a surviving backup bookmark when revealing a hidden leading fragment', () => {
  timeline().loadFromProject([], [track('master'), track('backup')])
  timeline().setSelectedClipIds(['master-clip', 'backup-clip'])
  for (const time of [1, 5]) expect(timeline().addBookmarks('clip', time)).toBe(true)
  expect(timeline().setMixLink('master', ['backup'])).toBe(true)
  for (const time of [3, 0]) {
    const before = timeline().tracks
    const next = trimClip(before, 'master-clip', 'start', time, 10)
    expect(next).not.toBeNull()
    expect(timeline().commitStructuralEdit(before, next!, 'Trim clip')).toBe(true)
    expect(times(1)).toEqual([[5]])
  }
})
