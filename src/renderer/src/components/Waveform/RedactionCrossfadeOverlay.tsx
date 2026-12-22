import { atSource } from '@shared/ClipTime'
import { hasSamePlaybackStructure } from '../../audio/PlaybackStructure'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Clip, ClipRedaction, Track } from '@shared/ProjectTypes'
import {
  DEFAULT_CROSSFADE_SETTINGS,
  MAX_CROSSFADE_DURATION_MS,
  type CrossfadeSettings,
} from '@shared/audio/CrossfadeTypes'
import { resolveRedactionTransitions } from '@shared/audio/RedactionTransitionResolver'
import { useTimelineStore } from '../../stores/TimelineStore'
import { useTranslation } from '../../i18n/useTranslation'
import { CrossfadePopover } from './CrossfadePopover'
import { redactionPixelLength, redactionSecondsForPixels } from './RedactionGeometry'

type Resolution = ReturnType<typeof resolveRedactionTransitions>[number]
type ResolutionIndex = Map<string, Map<string, Resolution>>

const resolutionCache = new WeakMap<Track[], ResolutionIndex>()
let latestResolution: { tracks: Track[]; result: ResolutionIndex } | undefined

function indexTransitions(tracks: Track[]): ResolutionIndex {
  const result: ResolutionIndex = new Map()
  for (const resolution of resolveRedactionTransitions(tracks)) {
    const { clipId, redactionIds } = resolution.owner
    let clipResolutions = result.get(clipId)
    if (!clipResolutions) result.set(clipId, (clipResolutions = new Map()))
    for (const id of redactionIds) {
      if (!clipResolutions.has(id)) clipResolutions.set(id, resolution)
    }
  }
  return result
}

function transitionsFor(tracks: Track[]) {
  let result = resolutionCache.get(tracks)
  if (!result) {
    result =
      latestResolution && hasSamePlaybackStructure(latestResolution.tracks, tracks)
        ? latestResolution.result
        : indexTransitions(tracks)
    resolutionCache.set(tracks, result)
  }
  latestResolution = { tracks, result }
  return result
}

export function RedactionCrossfadeOverlay({
  clip,
  redaction,
  pxPerSec,
  editing,
  anchor,
  onClose,
  onEditingDrag,
  onGesturePin,
}: {
  clip: Clip
  redaction: ClipRedaction
  pxPerSec?: number
  editing: boolean
  anchor: RefObject<HTMLElement | null>
  onClose(): void
  onEditingDrag?(): void
  onGesturePin?(active: boolean): void
}) {
  const { t } = useTranslation()
  const committedResolution = useTimelineStore((s) =>
    transitionsFor(s.tracks).get(clip.id)?.get(redaction.id),
  )
  const groupEditing = useTimelineStore((s) => {
    const selection = s.timelineSelection
    return Boolean(
      selection?.kind === 'redaction' &&
      selection.editingCrossfade &&
      selection.clipId === clip.id &&
      committedResolution?.owner.redactionIds.includes(selection.redactionId),
    )
  })
  const [draft, setDraft] = useState<CrossfadeSettings | null>(null)
  const draftTracks = useTimelineStore((s) => (draft ? s.tracks : null))
  const gesture = useRef<{
    x: number
    moved: boolean
    direction: number
    original: CrossfadeSettings
    value: CrossfadeSettings
    clip: Clip
  } | null>(null)
  const settings = draft ?? redaction.crossfade ?? { ...DEFAULT_CROSSFADE_SETTINGS, enabled: false }
  const resolution = useMemo(() => {
    if (!draft || !draftTracks) return committedResolution
    return indexTransitions(
      draftTracks.map((track) => ({
        ...track,
        clips: track.clips.map((c) =>
          c.id === clip.id
            ? {
                ...c,
                redactions: c.redactions?.map((r) =>
                  r.id === redaction.id ? { ...r, crossfade: draft } : r,
                ),
              }
            : c,
        ),
      })),
    )
      .get(clip.id)
      ?.get(redaction.id)
  }, [committedResolution, draftTracks, draft, clip.id, redaction.id])
  const transition = resolution?.status === 'active' ? resolution.transition : null
  const showWings =
    transition && (editing || (!groupEditing && resolution?.owner.redactionIds[0] === redaction.id))
  const start = Math.max(clip.sourceStart, redaction.sourceStart)
  const end = Math.min(clip.sourceEnd, redaction.sourceEnd)
  const timelineStart = atSource(clip, start)
  const width = showWings ? transition.frameCount / 48000 : 0
  const left = showWings ? transition.leftTimelineStartFrame / 48000 - timelineStart : 0
  const right = showWings ? transition.rightTimelineStartFrame / 48000 - timelineStart : end - start
  const leftPixels = redactionPixelLength(left, pxPerSec)
  const rightPixels = redactionPixelLength(right, pxPerSec)
  const widthPixels = redactionPixelLength(width, pxPerSec)
  const cancel = useCallback(() => {
    gesture.current = null
    setDraft(null)
    onGesturePin?.(false)
  }, [onGesturePin])
  const close = useCallback(() => {
    cancel()
    onClose()
  }, [cancel, onClose])
  const escape = () => {
    if (gesture.current) cancel()
    else close()
  }
  useEffect(() => {
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('blur', cancel)
      if (gesture.current) onGesturePin?.(false)
    }
  }, [cancel, onGesturePin])
  const commit = (value: CrossfadeSettings) => {
    useTimelineStore.getState().updateRedactionCrossfade(clip.id, redaction.id, value)
  }
  const status = transition
    ? t('waveform.crossfadeEffective', { duration: (transition.frameCount / 48).toFixed(1) })
    : t(
        `waveform.crossfadeReason.${resolution?.status === 'inactive' ? resolution.reason : 'no-join'}`,
      )
  return (
    <>
      {settings.enabled && <div className="redaction-frame" aria-hidden="true" />}
      {settings.enabled && (
        <div
          className="crossfade-rails"
          aria-hidden="true"
          style={
            {
              left: leftPixels,
              width: redactionPixelLength(right + width - left, pxPerSec),
              '--fade-width': widthPixels,
            } as React.CSSProperties
          }
        />
      )}
      {showWings && (
        <>
          <div
            className="crossfade-wing crossfade-wing-left"
            aria-hidden="true"
            style={{ left: leftPixels, width: widthPixels }}
          />
          <div
            className="crossfade-wing crossfade-wing-right"
            aria-hidden="true"
            style={{ left: rightPixels, width: widthPixels }}
          />
          {editing && (
            <>
              <svg
                className="crossfade-envelope"
                aria-hidden="true"
                style={{ left: leftPixels, width: widthPixels }}
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                <path
                  d={settings.curve === 'linear' ? 'M0 0 L100 100' : 'M0 0 C55 0 100 55 100 100'}
                />
              </svg>
              <svg
                className="crossfade-envelope"
                aria-hidden="true"
                style={{ left: rightPixels, width: widthPixels }}
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                <path
                  d={settings.curve === 'linear' ? 'M0 100 L100 0' : 'M0 100 C0 45 45 0 100 0'}
                />
              </svg>
            </>
          )}
        </>
      )}
      {editing && (
        <>
          {settings.enabled &&
            transition &&
            (['left', 'right'] as const).map((side) => (
              <button
                key={side}
                type="button"
                role="slider"
                className="crossfade-handle"
                aria-label={t(
                  side === 'left' ? 'waveform.crossfadeLeft' : 'waveform.crossfadeRight',
                )}
                aria-valuemin={1}
                aria-valuemax={MAX_CROSSFADE_DURATION_MS}
                aria-valuenow={settings.durationMs}
                style={{
                  left:
                    side === 'left' ? leftPixels : redactionPixelLength(right + width, pxPerSec),
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || e.altKey) return
                  e.preventDefault()
                  e.stopPropagation()
                  e.currentTarget.focus()
                  e.currentTarget.setPointerCapture(e.pointerId)
                  gesture.current = {
                    x: e.clientX,
                    moved: false,
                    direction: side === 'left' ? -1 : 1,
                    original: settings,
                    value: settings,
                    clip,
                  }
                  onGesturePin?.(true)
                }}
                onPointerMove={(e) => {
                  const current = gesture.current
                  if (!current) return
                  e.stopPropagation()
                  const deltaX = e.clientX - current.x
                  if (!current.moved) {
                    if (deltaX === 0) return
                    current.moved = true
                    onEditingDrag?.()
                  }
                  current.value = {
                    ...current.original,
                    durationMs: Math.max(
                      1,
                      Math.min(
                        MAX_CROSSFADE_DURATION_MS,
                        current.original.durationMs +
                          redactionSecondsForPixels(
                            e.currentTarget,
                            current.direction * deltaX,
                            pxPerSec,
                          ) *
                            1000,
                      ),
                    ),
                  }
                  setDraft(current.value)
                }}
                onPointerUp={(e) => {
                  if (!gesture.current) return
                  e.stopPropagation()
                  const current = gesture.current
                  cancel()
                  if (
                    useTimelineStore
                      .getState()
                      .tracks.some((track) => track.clips.includes(current.clip))
                  )
                    commit(current.value)
                }}
                onPointerCancel={cancel}
                onLostPointerCapture={cancel}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    escape()
                  } else if (
                    ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(
                      e.key,
                    )
                  ) {
                    e.preventDefault()
                    const durationMs =
                      e.key === 'Home'
                        ? 1
                        : e.key === 'End'
                          ? MAX_CROSSFADE_DURATION_MS
                          : Math.max(
                              1,
                              Math.min(
                                MAX_CROSSFADE_DURATION_MS,
                                settings.durationMs +
                                  (['ArrowLeft', 'ArrowDown'].includes(e.key) ? -1 : 1) *
                                    (e.shiftKey ? 10 : 1),
                              ),
                            )
                    commit({ ...settings, durationMs })
                  }
                }}
              />
            ))}
          <CrossfadePopover
            anchor={anchor}
            settings={settings}
            status={status}
            grouped={(resolution?.owner.redactionIds.length ?? 0) > 1}
            onChange={commit}
            onClose={close}
            onEscape={escape}
          />
        </>
      )}
    </>
  )
}
