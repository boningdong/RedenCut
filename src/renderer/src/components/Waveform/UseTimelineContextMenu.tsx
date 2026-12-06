import { useCallback, useEffect, useState, type MouseEvent } from 'react'
import type { Clip, Track } from '@shared/ProjectTypes'
import { getAudioPlayerInstance } from '@shared/PlayerTypes'
import { copyClips, cutClips, duplicateClips, pasteClips } from '../../actions/ClipClipboardActions'
import { useEditorStore } from '../../stores/editor.store'
import { useTimelineStore } from '../../stores/TimelineStore'
import { useTimelineClipboardStore } from '../../stores/TimelineClipboardStore'
import { useTranslation } from '../../i18n/useTranslation'
import { EditorContextMenu, type ContextMenuItem } from '../ui/EditorContextMenu'
import { addBookmarkAtPlayhead, bookmarkPlayhead } from '../../actions/BookmarkActions'
import { clipsAtBookmarkTime } from '../../domain/TimelineBookmarks'
import { ClipGroupNameDialog } from './ClipGroupNameDialog'

export function useTimelineContextMenu(
  focusTimeline: () => void,
  onFailure: () => void,
  clipEffects: (clip: Clip, trackId: string, x: number, opener: HTMLElement) => ContextMenuItem,
) {
  const { t } = useTranslation()
  const [menu, setMenu] = useState<{
    x: number
    y: number
    items: ContextMenuItem[]
    tracks: Track[]
    generation: number
  } | null>(null)
  const [rename, setRename] = useState<{
    group: NonNullable<Clip['group']>
    tracks: Track[]
    generation: number
  } | null>(null)
  const tracks = useTimelineStore((s) => s.tracks)
  const generation = useTimelineStore((s) => s.projectGeneration)
  useEffect(() => {
    setRename((draft) =>
      draft?.tracks === tracks && draft.generation === generation ? draft : null,
    )
  }, [tracks, generation])
  const close = useCallback(() => setMenu(null), [])
  const open = (
    event: MouseEvent<HTMLElement>,
    trackId: string | null,
    additionalItems: ContextMenuItem[] = [],
  ) => {
    event.preventDefault()
    event.stopPropagation()
    const state = useTimelineStore.getState()
    const track = state.tracks.find((track) => track.id === trackId)
    const valid = () =>
      useTimelineStore.getState().tracks === state.tracks &&
      useTimelineStore.getState().projectGeneration === state.projectGeneration
    const items: ContextMenuItem[] = [...additionalItems]
    const protectionItems: ContextMenuItem[] = []
    const session = useEditorStore.getState().session
    if (session) {
      items.push({
        id: 'add-timeline-bookmark',
        label: t('bookmarks.addTimeline'),
        icon: 'bookmark',
        action: () => {
          if (valid()) addBookmarkAtPlayhead('timeline')
        },
      })
      if (state.selectedClipIds.length)
        items.push({
          id: 'add-clip-bookmarks',
          label: t('bookmarks.addClips'),
          icon: 'bookmarkPlus',
          disabled: !clipsAtBookmarkTime(state.tracks, state.selectedClipIds, bookmarkPlayhead())
            .length,
          action: () => {
            if (valid() && useTimelineStore.getState().selectedClipIds === state.selectedClipIds)
              addBookmarkAtPlayhead('clip')
          },
        })
    }
    const position = {
      x: event.clientX,
      y: event.clientY,
      tracks: state.tracks,
      generation: state.projectGeneration,
    }
    if (!track || !trackId) {
      if (items.length) setMenu({ ...position, items })
      return
    }
    const clipId = (event.target as HTMLElement).closest<HTMLElement>('[data-clip-id]')?.dataset
      .clipId
    const clip = track.clips.find((clip) => clip.id === clipId)
    const selectedRange = useEditorStore.getState().selection
    // A context click must not turn an existing range into a whole-clip edit.
    const range =
      selectedRange?.origin === 'timeline' &&
      selectedRange?.trackId === trackId &&
      clip &&
      selectedRange.start < clip.outputStart + clip.sourceEnd - clip.sourceStart &&
      selectedRange.end > clip.outputStart
        ? selectedRange
        : null
    // Keep the menu's return focus in Audio without replacing the current edit selection.
    event.currentTarget.closest<HTMLElement>('.audio-panel-view')?.focus({ preventScroll: true })
    const ids = clip
      ? state.selectedClipIds.includes(clip.id)
        ? state.selectedClipIds
        : [clip.id]
      : []
    const selectContextClips = () => {
      focusTimeline()
      state.setSelectedTrackId(trackId)
      state.setSelectedClipIds(ids, clip?.id)
    }
    const clips = state.tracks.flatMap((track) => track.clips).filter((c) => ids.includes(c.id))
    const runClipboard = (action: () => boolean) => {
      const before = useTimelineStore.getState().clipEditBlock
      if (!action() && useTimelineStore.getState().clipEditBlock === before) onFailure()
    }
    if (range)
      items.push({
        id: 'redact',
        label: t('waveform.redactRange'),
        icon: 'redact',
        action: () => {
          if (!valid()) return
          if (useTimelineStore.getState().redactRange(trackId, range.start, range.end)) {
            focusTimeline()
            state.setSelectedClipIds([])
          }
        },
      })
    if (clip) {
      const group = clip.group
      if (clips.length > 1 && (!group || clips.some((item) => item.group?.id !== group.id)))
        protectionItems.push({
          id: 'group-clips',
          label: t('clipProtection.groupClips'),
          icon: 'groupClips',
          separator: true,
          action: () => {
            if (valid()) state.groupClips(ids)
          },
        })
      if (group)
        protectionItems.push(
          {
            id: 'rename-group',
            label: t('clipProtection.renameGroup'),
            icon: 'rename',
            action: () => {
              if (valid())
                setRename({ group, tracks: state.tracks, generation: state.projectGeneration })
            },
          },
          {
            id: 'ungroup-clips',
            label: t('clipProtection.ungroupClips'),
            icon: 'ungroupClips',
            action: () => {
              if (valid()) state.changeClipGroup(group.id, null)
            },
          },
        )
      const allLocked = clips.every((item) => item.locked)
      protectionItems.push({
        id: 'toggle-lock',
        label: t(
          allLocked
            ? clips.length > 1
              ? 'clipProtection.unlockClips'
              : 'clipProtection.unlockClip'
            : clips.length > 1
              ? 'clipProtection.lockClips'
              : 'clipProtection.lockClip',
        ),
        icon: allLocked ? 'lockOpen' : 'lock',
        action: () => {
          if (valid()) state.setClipsLocked(ids, !allLocked)
        },
      })
      if (clip.locked && !allLocked)
        protectionItems.push({
          id: 'unlock-clicked',
          label: t('clipProtection.unlockClicked'),
          icon: 'lockOpen',
          action: () => {
            if (valid()) state.setClipsLocked([clip.id], false)
          },
        })
      const player = getAudioPlayerInstance()
      const time = player?.getCurrentTime()
      items.push({
        id: 'split',
        label: t('waveform.splitAtPlayhead'),
        icon: 'split',
        disabled:
          !player ||
          clips.length !== 1 ||
          time === undefined ||
          time <= clip.outputStart ||
          time >= clip.outputStart + clip.sourceEnd - clip.sourceStart,
        action: () => {
          if (!valid()) return
          selectContextClips()
          useTimelineStore.getState().splitAt(getAudioPlayerInstance()?.getCurrentTime() ?? -1)
        },
      })
      const opener =
        event.currentTarget.closest<HTMLElement>('.audio-panel-view') ?? event.currentTarget
      const clipBounds = (event.target as HTMLElement)
        .closest<HTMLElement>('[data-clip-id]')
        ?.getBoundingClientRect()
      const effects = clipEffects(
        clip,
        trackId,
        event.clientX || (clipBounds ? (clipBounds.left + clipBounds.right) / 2 : position.x),
        opener,
      )
      if ('submenu' in effects) {
        items.push({
          ...effects,
          submenu: effects.submenu.map((item) => ({
            ...item,
            action: () => {
              if (valid()) item.action()
            },
          })),
        })
      }
      const muted = clips.every((c: Clip) => c.muted)
      items.push({
        id: 'mute',
        label: t(
          `waveform.${muted ? (clips.length > 1 ? 'unmuteClips' : 'unmuteClip') : clips.length > 1 ? 'muteClips' : 'muteClip'}`,
        ),
        icon: muted ? 'unmute' : 'mute',
        action: () => {
          if (!valid()) return
          selectContextClips()
          useTimelineStore.getState().setClipsMuted(ids, !muted)
        },
      })
      for (const [key, action, icon] of [
        ['copyClips', copyClips, 'copy'],
        ['cutClips', cutClips, 'split'],
        ['duplicateClips', duplicateClips, 'duplicate'],
      ] as const) {
        items.push({
          id: key,
          label: t(`waveform.${key}`),
          icon,
          separator: key === 'copyClips',
          action: () => {
            if (!valid()) return
            selectContextClips()
            runClipboard(action)
          },
        })
      }
    }
    items.push({
      id: 'paste',
      label: t('waveform.pasteAtPlayhead'),
      icon: 'paste',
      disabled: !useTimelineClipboardStore.getState().contents,
      action: () => {
        if (!valid()) return
        focusTimeline()
        useTimelineStore.getState().setSelectedTrackId(trackId)
        runClipboard(pasteClips)
      },
    })
    if (clip)
      items.push(...protectionItems, {
        id: 'delete',
        label: t('waveform.deleteClips'),
        icon: 'trash',
        separator: true,
        action: () => {
          if (!valid()) return
          selectContextClips()
          if (useTimelineStore.getState().removeClips(ids))
            useEditorStore.getState().setSelection(null)
        },
      })
    setMenu({ ...position, items })
  }
  return {
    open,
    renameDialog:
      rename && rename.tracks === tracks && rename.generation === generation ? (
        <ClipGroupNameDialog
          name={rename.group.name}
          onClose={() => setRename(null)}
          onSave={(name) => {
            const current = useTimelineStore.getState()
            if (current.tracks === rename.tracks && current.projectGeneration === rename.generation)
              current.changeClipGroup(rename.group.id, name)
            setRename(null)
          }}
        />
      ) : null,
    menu:
      menu && menu.tracks === tracks && menu.generation === generation ? (
        <EditorContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          consumeOutsidePrimaryClick
          onClose={close}
        />
      ) : null,
  }
}
