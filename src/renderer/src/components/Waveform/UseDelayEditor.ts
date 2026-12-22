import { useEffect, useMemo, useRef, useState } from 'react'
import { frame, rate, type Pause } from '@shared/ClipTime'
import { getAudioPlayerInstance } from '@shared/PlayerTypes'
import type { Clip, Track } from '@shared/ProjectTypes'
import { beginDelay, planDelay, type DelayEdit } from '../../domain/DelayEdit'
import { reportClipEditBlock, useTimelineStore } from '../../stores/TimelineStore'
import { usePlaybackStore } from '../../stores/PlaybackStore'

type Edge = 'left' | 'right' | 'body'
function unchanged(edit: DelayEdit) {
  return edit.previous && edit.start === edit.previous.start && edit.frames === edit.previous.frames
}
export type DelayEditor = ReturnType<typeof useDelayEditor>
export function useDelayEditor(base: Track[]) {
  const [draft, setDraft] = useState<DelayEdit>()
  const [text, setText] = useState('')
  const active = draft?.base === base ? draft : undefined
  const plan = useMemo(() => {
    if (!active) return {}
    // Selecting a saved event needs handles, but no new timing indexes or waveform plan.
    if (unchanged(active)) return { tracks: base }
    return planDelay(active)
  }, [active, base])
  const last = useRef(rate / 2)
  const generation = useTimelineStore((s) => s.projectGeneration)
  const drag = useRef<AbortController | null>(null)
  const audition = useRef<(() => void) | null>(null)
  const stop = () => {
    audition.current?.()
    audition.current = null
  }
  function cancel() {
    drag.current?.abort()
    drag.current = null
    stop()
    setDraft(undefined)
  }
  useEffect(() => {
    last.current = rate / 2
  }, [generation])
  useEffect(
    () => () => {
      drag.current?.abort()
      stop()
    },
    [base],
  )
  useEffect(() => {
    if (draft && !active) setDraft(undefined)
  }, [active, draft])
  function update(next: DelayEdit, value = String(Number((next.frames / rate).toFixed(6)))) {
    stop()
    setDraft(next)
    setText(value)
  }
  function open() {
    const { selectedTrackId, selectedClipId } = useTimelineStore.getState()
    const edit = beginDelay(
      base,
      selectedTrackId,
      selectedClipId,
      frame(usePlaybackStore.getState().currentTime),
      last.current,
      crypto.randomUUID(),
    )
    if (edit) update(edit, last.current % 480 === 0 ? (last.current / rate).toFixed(2) : undefined)
  }
  function commit(edit = active, remove = false) {
    if (!edit || edit.base !== useTimelineStore.getState().tracks) return
    if (!remove && unchanged(edit)) return cancel()
    const { tracks, blocker } = planDelay(edit, remove)
    if (blocker) return reportClipEditBlock('lockedClip', blocker.id)
    if (!tracks) return
    stop()
    if (
      useTimelineStore
        .getState()
        .commitStructuralEdit(
          base,
          tracks,
          remove ? 'Remove delay' : edit.previous ? 'Edit delay' : 'Insert delay',
          [edit.clipId],
          true,
        )
    ) {
      if (!remove) last.current = edit.frames
      cancel()
    }
  }
  function preview() {
    const player = getAudioPlayerInstance()
    if (!player || !active || !plan.tracks) return
    stop()
    player.pause()
    const previous = player.getCurrentTime()
    player.setTracks(plan.tracks)
    player.seekTo(Math.max(0, active.start / rate - 1))
    const unsubscribe = usePlaybackStore.subscribe((s) => {
      if (s.currentTime >= (active.start + active.frames) / rate + 1) stop()
    })
    audition.current = () => {
      unsubscribe()
      player.pause()
      player.setTracks(useTimelineStore.getState().tracks)
      player.seekTo(previous)
    }
    void player.play().catch(stop)
  }
  function select(clip: Clip, gap: Pause) {
    if (active?.id === gap.id) return active
    const family = base.find((t) => t.id === clip.trackId)?.mixLink?.stemTrackIds ?? []
    const edit = {
      base,
      trackId: clip.trackId,
      clipId: clip.id,
      id: gap.id,
      start: gap.start,
      frames: gap.frames,
      previous: gap,
      all: !!gap.trackIds?.some((t) => t !== clip.trackId && !family.includes(t)),
    }
    update(edit)
    return edit
  }
  function begin(
    event: React.PointerEvent<HTMLButtonElement>,
    clip: Clip,
    gap: Pause,
    edge: Edge,
    scale: number,
    onDrag: () => void,
  ) {
    if (event.button !== 0 || event.altKey) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    const edit = select(clip, gap)
    const x = event.clientX
    const controller = new AbortController()
    drag.current?.abort()
    drag.current = controller
    const { signal } = controller
    let current = edit
    const move = (e: PointerEvent) => {
      const delta = frame((e.clientX - x) / scale)
      if (current === edit && Math.abs(e.clientX - x) < 2) return
      if (current === edit) onDrag()
      current = {
        ...edit,
        start: edit.start + (edge === 'right' ? 0 : delta),
        frames: edit.frames + (edge === 'body' ? 0 : edge === 'left' ? -delta : delta),
      }
      update(current)
    }
    window.addEventListener('pointermove', move, { signal })
    window.addEventListener(
      'pointerup',
      (e) => {
        move(e)
        controller.abort()
        drag.current = null
        if (current !== edit && edit.previous) commit(current)
      },
      { signal },
    )
    window.addEventListener('pointercancel', cancel, { signal })
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!active || event.isComposing || !(event.target instanceof HTMLElement)) return
      const target = event.target
      const onRegion = target.closest('.delay-region')?.getAttribute('data-delay-id') === active.id
      if (event.key === 'Escape') cancel()
      else if (
        event.key === 'Enter' &&
        (target.matches('.delay-field input') || onRegion || target === document.body)
      )
        commit()
      else if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        (onRegion || target === document.body)
      ) {
        if (active.previous) commit(active, true)
      } else return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const outside = (event: PointerEvent) => {
      if (active && !(event.target as HTMLElement).closest('[data-delay-editor],.feature-toolbar'))
        cancel()
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('pointerdown', outside, true)
    }
  })
  return {
    active,
    text,
    tracks: plan.tracks ?? base,
    valid: !!plan.tracks,
    blocker: plan.blocker,
    open,
    select,
    begin,
    update,
    cancel,
    commit,
    preview,
  }
}
