import { clipLength, atSource, sourceAt } from '@shared/ClipTime'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { RedactionCrossfadeOverlay } from './RedactionCrossfadeOverlay'
import { RedactionContextMenu } from './RedactionContextMenu'
import type { Clip, ClipRedaction } from '@shared/ProjectTypes'
import { reportClipEditBlock, useTimelineStore } from '../../stores/TimelineStore'
import { useTranslation } from '../../i18n/useTranslation'
import { redactionSecondsForPixels } from './RedactionGeometry'
import { redactionOverlapGroups } from './RedactionOverlap'
import { pendingEdit, isActiveRedaction } from '@shared/ClipRedactions'
import { ReviewActions } from '../Pauses/ReviewActions'
import { Icon } from '../ui/Icon'

interface Props {
  clip: Clip
  redaction: ClipRedaction
  pxPerSec?: number
  onFocusTimeline(): void
  onEditingDrag?(): void
  onPin?(kind: 'focus' | 'gesture', clipId: string, redactionId: string, active: boolean): void
}

export const ClipRedactionOverlay = React.memo(function ClipRedactionOverlay({
  clip,
  redaction,
  pxPerSec,
  onFocusTimeline,
  onEditingDrag,
  onPin,
}: Props) {
  const { t } = useTranslation()
  const selection = useTimelineStore((s) => {
    const current = s.timelineSelection
    return current?.kind === 'redaction' &&
      current.clipId === clip.id &&
      current.redactionId === redaction.id
      ? current
      : null
  })
  const selected = selection !== null
  const anchor = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const editing = !clip.locked && !!selection?.editingCrossfade
  const closeEditor = useCallback(() => {
    useTimelineStore.getState().setCrossfadeEditing(clip.id, redaction.id, false)
    if (body.current?.isConnected) body.current.focus({ preventScroll: true })
    else onFocusTimeline()
  }, [clip.id, redaction.id, onFocusTimeline])
  const closeMenu = useCallback(() => {
    setMenu(null)
    body.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (!selected) setMenu(null)
  }, [selected])
  useEffect(() => {
    if (!editing) return
    return () => {
      const exists = useTimelineStore
        .getState()
        .tracks.some((track) =>
          track.clips.some(
            (c) => c.id === clip.id && c.redactions?.some((r) => r.id === redaction.id),
          ),
        )
      if (!exists) onFocusTimeline()
    }
  }, [editing, clip.id, redaction.id, onFocusTimeline])
  const [preview, setPreview] = useState<ClipRedaction | null>(null)
  const drag = useRef<{
    edge: 'sourceStart' | 'sourceEnd' | 'move'
    moved?: boolean
    x: number
    clip: Clip
    original: ClipRedaction
    value: ClipRedaction
  } | null>(null)
  const ownsClick = useRef(false)
  const setGesturePin = useCallback(
    (active: boolean) => onPin?.('gesture', clip.id, redaction.id, active),
    [clip.id, redaction.id, onPin],
  )
  useEffect(() => {
    const blur = () => {
      drag.current = null
      ownsClick.current = false
      setPreview(null)
      setGesturePin(false)
    }
    window.addEventListener('blur', blur)
    return () => window.removeEventListener('blur', blur)
  }, [setGesturePin])
  useEffect(
    () => () => {
      onPin?.('focus', clip.id, redaction.id, false)
      setGesturePin(false)
    },
    [clip.id, redaction.id, onPin, setGesturePin],
  )
  const range = preview ?? redaction
  const pending = pendingEdit(redaction)
  const start = Math.max(clip.sourceStart, range.sourceStart)
  const end = Math.min(clip.sourceEnd, range.sourceEnd)
  const overlapping = redactionOverlapGroups(clip).get(redaction.id) ?? [redaction]
  if (end <= start) return null
  const select = () => {
    onFocusTimeline()
    useTimelineStore.getState().selectRedaction(clip.id, redaction.id)
  }
  const cancel = () => {
    drag.current = null
    setPreview(null)
    setGesturePin(false)
  }
  const finish = (pointerTarget: HTMLElement) => {
    if (!drag.current) return
    const { value, original, edge, clip: originalClip } = drag.current
    cancel()
    const timeline = useTimelineStore.getState()
    if (timeline.tracks.some((track) => track.clips.includes(originalClip))) {
      timeline.updateRedaction(clip.id, redaction.id, value, edge === 'move' ? 'move' : 'resize')
      if (
        edge !== 'move' &&
        (value.sourceStart !== original.sourceStart || value.sourceEnd !== original.sourceEnd)
      ) {
        timeline.setSelectedClipId(null)
        onFocusTimeline()
        pointerTarget.blur()
      }
    }
  }
  const label = t('waveform.redaction', { start: start.toFixed(2), end: end.toFixed(2) })
  return (
    <div
      ref={anchor}
      className="clip-redaction"
      data-pending={pending?.state}
      data-crossfade-editing={editing}
      onContextMenu={(e) => {
        if (e.altKey) return
        e.preventDefault()
        e.stopPropagation()
        cancel()
        select()
        setMenu({ x: e.clientX, y: e.clientY })
      }}
      data-redaction-id={redaction.id}
      data-selected={selected}
      data-source-start={start}
      data-source-end={end}
      onFocus={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget))
          onPin?.('focus', clip.id, redaction.id, true)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget))
          onPin?.('focus', clip.id, redaction.id, false)
      }}
      onClick={(e) => {
        if (!e.altKey || ownsClick.current) e.stopPropagation()
        ownsClick.current = false
      }}
      onPointerDown={(e) => {
        if (!e.altKey) e.stopPropagation()
      }}
      onPointerMove={(e) => {
        if (!drag.current) return
        e.stopPropagation()
        if (
          !useTimelineStore
            .getState()
            .tracks.some((track) => track.clips.includes(drag.current!.clip))
        ) {
          cancel()
          return
        }
        const { edge, original, x, moved } = drag.current
        const deltaX = e.clientX - x
        const deltaTime = redactionSecondsForPixels(e.currentTarget, deltaX, pxPerSec)
        if (!moved) {
          if (edge === 'move' ? Math.abs(deltaX) < 3 : deltaX === 0) return
          drag.current.moved = true
          if (clip.locked) {
            reportClipEditBlock('lockedClip', clip.id)
            return
          }
          onEditingDrag?.()
        }
        if (clip.locked) return
        if (edge === 'move') {
          const visibleStart = Math.max(clip.sourceStart, original.sourceStart)
          const visibleEnd = Math.min(clip.sourceEnd, original.sourceEnd)
          const delta = Math.max(
            clip.sourceStart - visibleStart,
            Math.min(
              clip.sourceEnd - visibleEnd,
              sourceAt(clip, atSource(clip, visibleStart) + deltaTime) - visibleStart,
            ),
          )
          drag.current.value = {
            ...original,
            sourceStart: original.sourceStart + delta,
            sourceEnd: original.sourceEnd + delta,
          }
          setPreview(drag.current.value)
          return
        }
        const visibleEdge =
          edge === 'sourceStart'
            ? Math.max(clip.sourceStart, original.sourceStart)
            : Math.min(clip.sourceEnd, original.sourceEnd)
        const seconds = sourceAt(
          clip,
          atSource(clip, visibleEdge, edge === 'sourceEnd') + deltaTime,
        )
        const bounded =
          edge === 'sourceStart'
            ? Math.max(
                clip.sourceStart,
                Math.min(Math.min(original.sourceEnd, clip.sourceEnd) - 1 / 48000, seconds),
              )
            : Math.min(
                clip.sourceEnd,
                Math.max(Math.max(original.sourceStart, clip.sourceStart) + 1 / 48000, seconds),
              )
        drag.current.value = {
          ...original,
          [edge]: bounded,
        }
        setPreview(drag.current.value)
      }}
      onPointerUp={(e) => {
        if (!drag.current) return
        e.stopPropagation()
        finish(e.target as HTMLElement)
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={(e) => {
        if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
          e.preventDefault()
          e.stopPropagation()
          select()
          const rect = anchor.current!.getBoundingClientRect()
          setMenu({ x: Math.max(8, rect.left), y: Math.max(8, rect.top) })
        }
        if (e.key === 'Escape' && drag.current) {
          e.preventDefault()
          e.stopPropagation()
          cancel()
        } else if (e.key === 'Escape' && editing) {
          e.preventDefault()
          e.stopPropagation()
          closeEditor()
        }
      }}
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: `${((atSource(clip, start) - clip.outputStart) / clipLength(clip)) * 100}%`,
        width: `${((atSource(clip, end, true) - atSource(clip, start)) / clipLength(clip)) * 100}%`,
        boxSizing: 'border-box',
        zIndex: selected ? 12 : 10,
      }}
    >
      <RedactionCrossfadeOverlay
        key={editing ? 'editing' : 'idle'}
        clip={clip}
        redaction={range}
        pxPerSec={pxPerSec}
        editing={editing}
        anchor={anchor}
        onClose={closeEditor}
        onEditingDrag={onEditingDrag}
        onGesturePin={setGesturePin}
      />
      {menu && selected && (
        <RedactionContextMenu
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
          locked={clip.locked}
          pending={pending}
          onRemove={() => useTimelineStore.getState().removeRedaction(clip.id, redaction.id)}
          onEdit={() => {
            setMenu(null)
            useTimelineStore.getState().setCrossfadeEditing(clip.id, redaction.id, true)
          }}
        />
      )}
      <button
        ref={body}
        type="button"
        aria-label={label}
        aria-pressed={selected}
        title={label}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.altKey || editing) return
          e.preventDefault()
          e.stopPropagation()
          ownsClick.current = true
          select()
          e.currentTarget.focus({ preventScroll: true })
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { edge: 'move', x: e.clientX, clip, original: redaction, value: redaction }
          setGesturePin(true)
        }}
        onClick={(e) => {
          if (e.altKey && !ownsClick.current) return
          ownsClick.current = false
          e.stopPropagation()
          if (!editing) select()
          e.currentTarget.focus({ preventScroll: true })
        }}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          padding: 0,
          border: 0,
          borderRadius: 0,
          background: 'transparent',
          cursor: clip.locked ? 'default' : 'grab',
          touchAction: 'none',
        }}
      />
      {pending && (
        <span className="pause-origin" title={t('pauses.origin')} aria-label={t('pauses.origin')}>
          <Icon name="sparkles" size={12} />
        </span>
      )}
      {pending && !preview && !editing && selected && (
        <ReviewActions
          active={isActiveRedaction(redaction)}
          eventId={pending.eventId}
          onFinish={onFocusTimeline}
        />
      )}
      {!editing &&
        !clip.locked &&
        (['sourceStart', 'sourceEnd'] as const).map((edge) => (
          <button
            key={edge}
            className="redaction-edge"
            type="button"
            aria-label={t(
              edge === 'sourceStart' ? 'waveform.redactionStart' : 'waveform.redactionEnd',
            )}
            title={t(edge === 'sourceStart' ? 'waveform.redactionStart' : 'waveform.redactionEnd')}
            onPointerDown={(e) => {
              if (e.button !== 0 || e.altKey || editing) return
              e.preventDefault()
              e.stopPropagation()
              ownsClick.current = true
              select()
              e.currentTarget.focus({ preventScroll: true })
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { edge, x: e.clientX, clip, original: redaction, value: redaction }
              setGesturePin(true)
            }}
            onKeyDown={(e) => {
              if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
              e.preventDefault()
              e.stopPropagation()
              select()
              e.currentTarget.focus({ preventScroll: true })
              const delta = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.1 : 0.01)
              const value =
                edge === 'sourceStart'
                  ? Math.max(clip.sourceStart, Math.min(end - 1 / 48000, start + delta))
                  : Math.min(clip.sourceEnd, Math.max(start + 1 / 48000, end + delta))
              useTimelineStore.getState().updateRedaction(clip.id, redaction.id, {
                sourceStart: redaction.sourceStart,
                sourceEnd: redaction.sourceEnd,
                [edge]: value,
              })
            }}
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              [edge === 'sourceStart' ? 'left' : 'right']: -3,
              width: 7,
              padding: 0,
              minWidth: 0,
              border: 0,
              borderRadius: 2,
              background: 'transparent',
              cursor: 'ew-resize',
              touchAction: 'none',
            }}
          />
        ))}
      {overlapping.length > 1 && (
        <button
          className="redaction-cycle"
          aria-label={t('waveform.redactionCycle')}
          title={t('waveform.redactionCycle')}
          onPointerDown={(e) => {
            if (!e.altKey) {
              e.preventDefault()
              e.stopPropagation()
            }
          }}
          onClick={(e) => {
            if (e.altKey) return
            e.stopPropagation()
            const current = useTimelineStore.getState().timelineSelection
            const currentId =
              current?.kind === 'redaction' && current.clipId === clip.id
                ? current.redactionId
                : redaction.id
            const index = overlapping.findIndex((item) => item.id === currentId)
            onFocusTimeline()
            useTimelineStore
              .getState()
              .selectRedaction(clip.id, overlapping[(index + 1) % overlapping.length].id)
            e.currentTarget.focus({ preventScroll: true })
          }}
        >
          {overlapping.length}
        </button>
      )}
    </div>
  )
})
