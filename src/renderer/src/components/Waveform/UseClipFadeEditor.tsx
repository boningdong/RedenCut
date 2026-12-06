import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { DEFAULT_CLIP_FADE, type ClipFade } from '@shared/ClipFades'
import { CLIP_FADE_DIRECTIONS, type ClipFadeDirection } from '@shared/audio/ClipFadeCurve'
import type { Clip, Track } from '@shared/ProjectTypes'
import { useTranslation } from '../../i18n/useTranslation'
import { useTimelineStore } from '../../stores/TimelineStore'
import { EditorContextMenu } from '../ui/EditorContextMenu'
import type { IconName } from '../ui/Icon'
import { ClipFadePopover } from './ClipFadePopover'

interface Entry {
  clip: Clip
  trackId: string
  generation: number
  opener: HTMLElement
  x: number
}

export function useClipFadeEditor(
  audioPanel: RefObject<HTMLDivElement | null>,
  tracks: Track[],
  generation: number,
) {
  const { t, locale } = useTranslation()
  const [menu, setMenu] = useState<(Entry & { y: number; configuredOnly: boolean }) | null>(null)
  const [edit, setEdit] = useState<
    (Entry & { direction: ClipFadeDirection; draft: ClipFade }) | null
  >(null)
  const anchor = useRef<HTMLElement | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const closeEdit = useCallback(
    (restoreFocus = true) => {
      setEdit(null)
      if (!restoreFocus) return
      const opener = edit?.opener
      if (opener?.isConnected && !opener.matches(':disabled')) opener.focus({ preventScroll: true })
      else audioPanel.current?.focus({ preventScroll: true })
    },
    [audioPanel, edit?.opener],
  )
  const dismissMissing = useCallback(() => closeEdit(), [closeEdit])

  const findTarget = (entry: Entry) =>
    entry.generation === generation &&
    !tracks.some((track) => track.mixLink?.stemTrackIds.includes(entry.trackId)) &&
    tracks.find((track) => track.id === entry.trackId && track.clips.includes(entry.clip))

  const editTrack = edit && findTarget(edit)
  const menuTrack = menu && findTarget(menu)
  useLayoutEffect(() => {
    if (edit && !editTrack) closeEdit()
    if (menu && !menuTrack) closeMenu()
  }, [edit, editTrack, menu, menuTrack, closeEdit, closeMenu])

  const openEdit = (entry: Entry, direction: ClipFadeDirection) => {
    if (entry.clip.locked || !findTarget(entry)) return
    const element = audioPanel.current?.querySelector<HTMLElement>(
      `[data-clip-id="${CSS.escape(entry.clip.id)}"]`,
    )
    if (!element) return
    anchor.current = element
    closeMenu()
    setEdit({ ...entry, direction, draft: entry.clip.fades?.[direction] ?? DEFAULT_CLIP_FADE })
  }
  const formatDuration = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
  const menuItems = (entry: Entry, { configuredOnly = false, showIcons = false } = {}) =>
    CLIP_FADE_DIRECTIONS.filter(
      (direction) => !configuredOnly || entry.clip.fades?.[direction],
    ).map((direction) => {
      const fade = entry.clip.fades?.[direction]
      const icon: IconName | undefined = showIcons
        ? direction === 'in'
          ? 'fadeIn'
          : 'fadeOut'
        : undefined
      return {
        id: `fade-${direction}`,
        label: t(direction === 'in' ? 'clipFades.fadeIn' : 'clipFades.fadeOut'),
        icon,
        checked: Boolean(fade?.enabled),
        disabled: entry.clip.locked,
        description: t(fade?.enabled ? 'clipFades.enabled' : 'clipFades.off'),
        detail: fade?.enabled
          ? t('clipFades.seconds', { value: formatDuration.format(fade.durationSeconds) })
          : fade
            ? t('clipFades.off')
            : undefined,
        action: () => openEdit(entry, direction),
      }
    })
  const openMenu = (clip: Clip, opener: HTMLButtonElement, configuredOnly = false) => {
    if (menu?.opener === opener) {
      closeMenu()
      return
    }
    const bounds = opener.getBoundingClientRect()
    const entry = {
      clip,
      trackId: clip.trackId,
      opener,
      generation,
      x: (bounds.left + bounds.right) / 2,
      y: bounds.bottom + 4,
      configuredOnly,
    }
    if (!findTarget(entry)) return
    closeEdit(false)
    setMenu(entry)
  }
  return {
    openMenu,
    menuFor: (clip: Clip, trackId: string, x: number, opener: HTMLElement) => ({
      id: 'clip-effects',
      label: t('clipFades.effects'),
      icon: 'effects' as const,
      submenu: menuItems({ clip, trackId, x, opener, generation }, { showIcons: true }),
    }),
    toolbarMenuOpen: Boolean(menuTrack && !menu?.configuredOnly),
    badgeMenuOpen: menuTrack && menu?.configuredOnly ? menu.clip.id : undefined,
    draftFor: (clip: Clip) =>
      editTrack && edit?.clip === clip
        ? { ...clip.fades, [edit.direction]: edit.draft }
        : clip.fades,
    surface: (
      <>
        {menu && menuTrack && (
          <EditorContextMenu
            x={menu.x}
            y={menu.y}
            label={t('clipFades.effects')}
            items={menuItems(menu, { configuredOnly: menu.configuredOnly })}
            onClose={closeMenu}
          />
        )}
        {edit && editTrack && (
          <ClipFadePopover
            key={`${edit.clip.id}:${edit.direction}`}
            anchor={anchor}
            track={editTrack}
            x={edit.x}
            direction={edit.direction}
            fade={edit.draft}
            onDraft={(draft) => setEdit((current) => current && { ...current, draft })}
            onDismiss={closeEdit}
            onMissing={dismissMissing}
            onApply={() => {
              useTimelineStore
                .getState()
                .updateClipFade(edit.clip, edit.generation, edit.direction, edit.draft)
              const badgeWillDisappear =
                edit.opener.matches('.clip-fade-badge') &&
                !edit.draft.enabled &&
                !edit.clip.fades?.[edit.direction === 'in' ? 'out' : 'in']?.enabled
              closeEdit(!badgeWillDisappear)
              if (badgeWillDisappear) audioPanel.current?.focus({ preventScroll: true })
            }}
          />
        )}
      </>
    ),
  }
}
