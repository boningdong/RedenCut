import { useEffect, useId, useRef, useState } from 'react'
type Control = 'follow' | 'jump'
export function usePlaybackTooltip() {
  const [tooltip, setTooltip] = useState<Control | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const id = useId()
  useEffect(
    () => () => {
      clearTimeout(hoverTimer.current)
    },
    [],
  )
  const hide = () => {
    clearTimeout(hoverTimer.current)
    setTooltip(null)
  }
  const hint = (control: Control) => {
    clearTimeout(hoverTimer.current)
    hoverTimer.current = setTimeout(() => setTooltip(control), 600)
  }
  return { tooltip, id, hide, hint }
}
