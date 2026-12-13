import { useState, type KeyboardEvent } from 'react'
export function openWithArrow(
  event: KeyboardEvent<HTMLButtonElement>,
  open: (last: boolean) => void,
) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  event.preventDefault()
  event.stopPropagation()
  open(event.key === 'ArrowUp')
}
export function useCommandMenu() {
  const [menu, setMenu] = useState<{
    x: number
    y: number
    focusLast: boolean
    outsideClickException: HTMLButtonElement
  } | null>(null)
  function open(button: HTMLButtonElement, focusLast = false) {
    const rect = button.getBoundingClientRect()
    button.focus({ preventScroll: true })
    setMenu({ x: rect.left, y: rect.bottom + 4, focusLast, outsideClickException: button })
  }
  const close = () => setMenu(null)
  return {
    menu,
    close,
    trigger: {
      'aria-haspopup': 'menu' as const,
      'aria-expanded': !!menu,
      onClick: (event: React.MouseEvent<HTMLButtonElement>) =>
        menu ? close() : open(event.currentTarget),
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) =>
        openWithArrow(event, (last) => open(event.currentTarget, last)),
    },
  }
}
