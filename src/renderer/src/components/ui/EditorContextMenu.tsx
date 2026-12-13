import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './Icon'
import { AudioChoiceMenuRow } from './AudioChoiceMenuRow'

interface ContextMenuRow {
  id: string
  label: string
  icon?: IconName
  disabled?: boolean
  separator?: boolean
  shortcut?: string
}

interface ContextMenuCommand extends ContextMenuRow {
  checked?: boolean
  selected?: boolean
  keepOpen?: boolean
  description?: string
  action(): void
}

export type ContextMenuItem =
  ContextMenuCommand | (ContextMenuRow & { submenu: ContextMenuCommand[] })

function isPrimaryPress(event: PointerEvent) {
  return event.isPrimary && event.button === 0
}

export function consumeDismissalClick(pointerId: number) {
  // The menu unmounts on press, but the same gesture can still release and click underneath it.
  const guard = new AbortController()
  const options = { capture: true, signal: guard.signal }
  window.addEventListener(
    'pointerup',
    (event) => {
      if (event.pointerId !== pointerId || event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
    },
    options,
  )
  window.addEventListener(
    'click',
    (event) => {
      if (event.detail === 0 || event.pointerId !== pointerId) return
      event.preventDefault()
      event.stopPropagation()
      guard.abort()
    },
    options,
  )
  window.addEventListener(
    'pointercancel',
    (event) => {
      if (event.pointerId === pointerId) guard.abort()
    },
    options,
  )
  window.addEventListener(
    'pointerdown',
    (event) => {
      // For example, a disabled control may receive the press but produce no click.
      if (isPrimaryPress(event)) guard.abort()
    },
    options,
  )
}

export function EditorContextMenu({
  x,
  y,
  items,
  label,
  consumeOutsidePrimaryClick = true,
  outsideClickException,
  width,
  focusLast = false,
  onClose,
}: {
  x: number
  y: number
  items: ContextMenuItem[]
  label?: string
  consumeOutsidePrimaryClick?: boolean
  outsideClickException?: HTMLElement
  width?: number
  focusLast?: boolean
  onClose(): void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const rootMenu = useRef<HTMLDivElement>(null)
  const childMenu = useRef<HTMLDivElement>(null)
  const returnFocus = useRef(document.activeElement as HTMLElement | null)
  const [point, setPoint] = useState({ left: x, top: y })
  const [submenu, setSubmenu] = useState<{
    item: Extract<ContextMenuItem, { submenu: ContextMenuCommand[] }>
    button: HTMLButtonElement
    focus: boolean
  } | null>(null)
  const dismiss = useCallback(() => {
    onClose()
    if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true })
  }, [onClose])
  useLayoutEffect(() => {
    const rect = rootMenu.current!.getBoundingClientRect()
    setPoint({
      left: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
    })
    const buttons = rootMenu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
    const initial = buttons?.[focusLast ? buttons.length - 1 : 0]
    ;(initial ?? rootMenu.current)?.focus({ preventScroll: true })
  }, [x, y, focusLast])
  useLayoutEffect(() => {
    const child = childMenu.current
    if (!submenu || !child) return
    const parent = rootMenu.current!.getBoundingClientRect()
    const row = submenu.button.getBoundingClientRect()
    const { width, height } = child.getBoundingClientRect()
    const left =
      parent.right + width <= window.innerWidth - 8 ? parent.right - 3 : parent.left - width + 3
    child.style.left = `${Math.max(8, left)}px`
    child.style.top = `${Math.max(8, Math.min(row.top, window.innerHeight - height - 8))}px`
    if (submenu.focus)
      child.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  }, [submenu])
  useEffect(() => {
    const inside = (event: Event) =>
      ref.current?.contains(event.target as Node) ||
      outsideClickException?.contains(event.target as Node)
    const dismissOutsidePrimaryPress = (event: PointerEvent) => {
      if (!ref.current || !isPrimaryPress(event) || inside(event)) return
      if (
        event.target instanceof Element &&
        event.target.closest('button[aria-haspopup="menu"]:enabled')
      ) {
        onClose()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      consumeDismissalClick(event.pointerId)
      dismiss()
    }
    const outside = (event: PointerEvent) => {
      if (!inside(event)) onClose()
    }
    const scroll = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    if (consumeOutsidePrimaryClick)
      window.addEventListener('pointerdown', dismissOutsidePrimaryPress, true)
    window.addEventListener('pointerdown', outside)
    window.addEventListener('resize', onClose)
    window.addEventListener('scroll', scroll, true)
    return () => {
      window.removeEventListener('pointerdown', dismissOutsidePrimaryPress, true)
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [consumeOutsidePrimaryClick, dismiss, onClose, outsideClickException])
  const command = (item: ContextMenuCommand) => {
    const modified: Record<string, string> = {
      copyClips: 'C',
      copy: 'C',
      pasteClips: 'V',
      paste: 'V',
      cutClips: 'X',
      duplicateClips: 'D',
      'add-clip-bookmarks': 'B',
    }
    const plain: Record<string, string> = {
      split: 'S',
      mute: 'M',
      redact: 'M',
      delete: 'Delete',
      'add-timeline-bookmark': 'B',
    }
    const key = item.shortcut ?? modified[item.id]
    const shortcut = key
      ? navigator.platform.includes('Mac')
        ? '⌘' + key.replace('Shift+', '⇧')
        : 'Ctrl+' + key
      : plain[item.id]
    const selected = item.checked ?? item.selected
    return (
      <button
        type="button"
        role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
        disabled={item.disabled}
        aria-checked={item.checked}
        aria-description={item.description}
        data-has-icon={item.icon ? true : undefined}
        onClick={(event) => {
          if (item.keepOpen) event.currentTarget.focus({ preventScroll: true })
          else dismiss()
          item.action()
        }}
      >
        {item.icon && selected !== undefined ? (
          <AudioChoiceMenuRow icon={item.icon} label={item.label} selected={selected} />
        ) : item.icon ? (
          <>
            <Icon name={item.icon} />
            <span className="editor-context-menu-label">{item.label}</span>
          </>
        ) : (
          item.label
        )}
        {shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
      </button>
    )
  }
  return createPortal(
    <div
      ref={ref}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        const inChild = childMenu.current?.contains(e.target as Node)
        if (inChild && submenu && (e.key === 'Escape' || e.key === 'ArrowLeft')) {
          e.preventDefault()
          submenu.button.focus({ preventScroll: true })
          setSubmenu(null)
          return
        }
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault()
          dismiss()
          return
        }
        const buttons = Array.from(
          (inChild ? childMenu : rootMenu).current?.querySelectorAll<HTMLButtonElement>(
            'button:not(:disabled)',
          ) ?? [],
        )
        if (!buttons.length) return
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const next =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? buttons.length - 1
              : e.key === 'ArrowDown'
                ? (index + 1) % buttons.length
                : e.key === 'ArrowUp'
                  ? (index - 1 + buttons.length) % buttons.length
                  : null
        if (next !== null) {
          e.preventDefault()
          buttons[next].focus()
        }
      }}
    >
      <div
        ref={rootMenu}
        role="menu"
        aria-label={label}
        tabIndex={-1}
        className="editor-context-menu"
        style={{ position: 'fixed', ...point, width, minWidth: width && 0 }}
      >
        {items.map((item) => (
          <div
            key={item.id}
            role="none"
            onPointerEnter={() => {
              if (!('submenu' in item)) setSubmenu(null)
            }}
          >
            {item.separator && <div role="separator" />}
            {'submenu' in item ? (
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={submenu?.item === item}
                className="editor-context-menu-branch"
                data-has-icon={item.icon ? true : undefined}
                disabled={item.disabled}
                onPointerEnter={(e) => setSubmenu({ item, button: e.currentTarget, focus: false })}
                onClick={(e) => setSubmenu({ item, button: e.currentTarget, focus: true })}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowRight') return
                  e.preventDefault()
                  setSubmenu({ item, button: e.currentTarget, focus: true })
                }}
              >
                {item.icon && <Icon name={item.icon} />}
                {item.icon ? (
                  <span className="editor-context-menu-label">{item.label}</span>
                ) : (
                  item.label
                )}
                <span aria-hidden="true">›</span>
              </button>
            ) : (
              command(item)
            )}
          </div>
        ))}
      </div>
      {submenu && (
        <div
          ref={childMenu}
          role="menu"
          aria-label={submenu.item.label}
          className="editor-context-menu"
          style={{ position: 'fixed' }}
        >
          {submenu.item.submenu.map((item) => (
            <div key={item.id} role="none">
              {command(item)}
            </div>
          ))}
        </div>
      )}
    </div>,
    document.body,
  )
}
