import { useEffect, useRef } from 'react'
import { useTranslation } from '../../i18n/useTranslation'
import { useEditorStore, type EditorSelection } from '../../stores/editor.store'

export function RangeSelectionHandles({
  selection,
  pxPerSec,
  duration,
  disabled = false,
  blockerFor,
  onBlocked,
  onCommit,
  onEditingDrag,
}: {
  selection: EditorSelection
  pxPerSec: number
  duration: number
  disabled?: boolean
  blockerFor?(next: EditorSelection): string | undefined
  onBlocked?(clipId: string): void
  onCommit?(next: EditorSelection, original: EditorSelection): boolean
  onEditingDrag?(): void
}) {
  const { t } = useTranslation()
  const callbacks = useRef({ onCommit, blockerFor, onBlocked })
  callbacks.current = { onCommit, blockerFor, onBlocked }
  const gesture = useRef<{
    pointerId: number
    edge: 'start' | 'end'
    x: number
    moved: boolean
    scale: number
    duration: number
    original: EditorSelection
  } | null>(null)
  function resized(original: EditorSelection, edge: 'start' | 'end', value: number, limit: number) {
    return {
      ...original,
      [edge]:
        edge === 'start'
          ? Math.max(0, Math.min(original.end - 0.001, value))
          : Math.min(limit, Math.max(original.start + 0.001, value)),
    }
  }
  useEffect(() => {
    if (!disabled || !gesture.current) return
    useEditorStore.getState().setSelection(gesture.current.original)
    gesture.current = null
  }, [disabled])
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const active = gesture.current
      if (!active || active.pointerId !== event.pointerId) return
      const deltaX = event.clientX - active.x
      if (!active.moved) {
        if (deltaX === 0) return
        active.moved = true
        onEditingDrag?.()
      }
      const next = resized(
        active.original,
        active.edge,
        active.original[active.edge] + deltaX / active.scale,
        active.duration,
      )
      const protectedRange = callbacks.current.blockerFor?.(next)
      useEditorStore.getState().setSelection(protectedRange ? active.original : next)
      return protectedRange
    }
    const finish = (event: PointerEvent) => {
      const active = gesture.current
      if (!active || active.pointerId !== event.pointerId) return
      const blocker = move(event)
      if (blocker) callbacks.current.onBlocked?.(blocker)
      const next = useEditorStore.getState().selection
      if (
        next &&
        (next.start !== active.original.start || next.end !== active.original.end) &&
        callbacks.current.onCommit?.(next, active.original) === false
      )
        useEditorStore.getState().setSelection(active.original)
      gesture.current = null
    }
    const cancel = () => {
      if (gesture.current) useEditorStore.getState().setSelection(gesture.current.original)
      gesture.current = null
    }
    const pointerCancel = (event: PointerEvent) => {
      if (gesture.current?.pointerId === event.pointerId) cancel()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && gesture.current) {
        event.preventDefault()
        event.stopImmediatePropagation()
        cancel()
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', pointerCancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', key, true)
    return () => {
      gesture.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', pointerCancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key, true)
    }
  }, [onEditingDrag])
  return (
    <>
      {(['start', 'end'] as const).map((edge) => (
        <button
          key={edge}
          type="button"
          data-range-handle={edge}
          className="mix-range-handle"
          // Keep disabled grips in pointer hit testing so presses cannot fall through to the lane.
          aria-disabled={disabled || undefined}
          tabIndex={disabled ? -1 : undefined}
          title={disabled ? t('clipProtection.lockedClip') : undefined}
          style={{ left: selection[edge] * pxPerSec - 4 }}
          aria-label={t(
            edge === 'start' ? 'waveform.mixRangeStartHandle' : 'waveform.mixRangeEndHandle',
          )}
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.stopPropagation()
            if (disabled) return
            gesture.current = {
              pointerId: event.pointerId,
              edge,
              x: event.clientX,
              moved: false,
              scale: pxPerSec,
              duration,
              original: selection,
            }
          }}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (disabled || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
            event.preventDefault()
            const step = (event.shiftKey ? 0.1 : 0.01) * (event.key === 'ArrowLeft' ? -1 : 1)
            const next = resized(selection, edge, selection[edge] + step, duration)
            const blocker = blockerFor?.(next)
            if (blocker) onBlocked?.(blocker)
            else if (onCommit?.(next, selection) !== false)
              useEditorStore.getState().setSelection(next)
          }}
        />
      ))}
    </>
  )
}
