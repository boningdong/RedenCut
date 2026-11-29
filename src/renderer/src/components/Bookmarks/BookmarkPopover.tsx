import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPopover } from '../Waveform/UseAnchoredPopover'

export function BookmarkPopover({
  anchor,
  label,
  onClose,
  children,
  keepOpenForBookmarkMenus = false,
}: {
  anchor: RefObject<HTMLElement | null>
  label: string
  onClose(): void
  children: ReactNode
  keepOpenForBookmarkMenus?: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  const position = useAnchoredPopover(anchor, panel, onClose)
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target
      if (
        target instanceof Element &&
        !anchor.current?.contains(target) &&
        !panel.current?.contains(target) &&
        !(
          keepOpenForBookmarkMenus && target.closest('.editor-context-menu, [data-bookmark-editor]')
        )
      )
        onClose()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [anchor, onClose, keepOpenForBookmarkMenus])
  useEffect(() => {
    const first = panel.current?.querySelector<HTMLElement>('input, button')
    ;(first ?? panel.current)?.focus({ preventScroll: true })
  }, [])
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className="bookmark-popover"
      style={position}
      data-bookmark-editor={keepOpenForBookmarkMenus ? undefined : true}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
    >
      {children}
    </div>,
    document.body,
  )
}
