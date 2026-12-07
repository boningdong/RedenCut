import { useCallback, useState, type MouseEvent, type KeyboardEvent } from 'react'
import { SNAP_TARGETS, type SnapTarget } from '../../domain/TimelineSnapTargets'
import { useTranslation } from '../../i18n/useTranslation'
import { useTimelineStore } from '../../stores/TimelineStore'
import { EditorContextMenu } from '../ui/EditorContextMenu'
import { Icon, type IconName } from '../ui/Icon'
import './SnapControl.css'

const targetIcons: Record<SnapTarget, IconName> = {
  clipEdges: 'clipEdges',
  bookmarks: 'bookmark',
  playhead: 'playhead',
}

export function SnapControl() {
  const { t } = useTranslation()
  const enabled = useTimelineStore((state) => state.snappingEnabled)
  const targets = useTimelineStore((state) => state.snapTargets)
  const [menu, setMenu] = useState<{
    x: number
    y: number
    controls: HTMLElement
    focusLast: boolean
  } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  const openMenu = (
    event: MouseEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>,
    focusLast = false,
  ) => {
    const trigger = event.currentTarget
    const controls = trigger.parentElement
    if (!controls) return
    trigger.focus({ preventScroll: true })
    const bounds = controls.getBoundingClientRect()
    setMenu({ x: bounds.left, y: bounds.bottom + 4, controls, focusLast })
  }

  return (
    <div className="snap-control">
      <button
        type="button"
        className="snap-magnet"
        aria-label={t('waveform.snapping')}
        title={t('waveform.snapping')}
        aria-pressed={enabled}
        onClick={() => {
          closeMenu()
          useTimelineStore.getState().setSnappingEnabled(!enabled)
        }}
      >
        <Icon name="magnet" />
      </button>
      <button
        type="button"
        className="snap-targets-trigger"
        aria-label={t('waveform.snapTargets')}
        title={t('waveform.snapTargets')}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(event) => (menu ? closeMenu() : openMenu(event))}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          event.stopPropagation()
          openMenu(event, event.key === 'ArrowUp')
        }}
      >
        <Icon name="chevron" size={12} />
      </button>
      {menu && (
        <EditorContextMenu
          x={menu.x}
          y={menu.y}
          width={172}
          label={t('waveform.snapTargets')}
          focusLast={menu.focusLast}
          consumeOutsidePrimaryClick
          outsideClickException={menu.controls}
          onClose={closeMenu}
          items={SNAP_TARGETS.map((target) => ({
            id: target,
            label: t(`waveform.snapTarget.${target}`),
            icon: targetIcons[target],
            checked: targets.includes(target),
            keepOpen: true,
            action: () => useTimelineStore.getState().toggleSnapTarget(target),
          }))}
        />
      )}
    </div>
  )
}
