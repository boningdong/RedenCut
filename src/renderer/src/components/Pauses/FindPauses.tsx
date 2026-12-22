import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { rate } from '@shared/ClipTime'
import type { Track } from '@shared/ProjectTypes'
import type { RendererSession } from '@shared/session.types'
import { pauseCuts, windowFrames, type detectPauses } from '../../audio/PauseDetection'
import { playPauseExample } from '../../audio/PauseExample'
import { pendingPauses, type FrameRange } from '../../domain/PauseEdits'
import { useTranslation } from '../../i18n/useTranslation'
import { useTimelineStore } from '../../stores/TimelineStore'
import { useEditorStore } from '../../stores/editor.store'
import { Icon } from '../ui/Icon'
import { BookmarkPopover } from '../Bookmarks/BookmarkPopover'
import { revealPause, openEdits } from './Edits'

type Scan = Awaited<ReturnType<typeof detectPauses>>
type Notice = {
  count: number
  time: string
  history: ReturnType<typeof useTimelineStore.getState>['undoStack']
}

function usePauseScan(tracks: Track[], session: RendererSession) {
  const [result, setResult] = useState<{
    tracks: Track[]
    workspace: RendererSession['workspaceToken']
    scan: Scan | null
  }>()
  const { sources, workspaceToken } = session
  useEffect(() => {
    const worker = new Worker(new URL('../../audio/PauseWorker.ts', import.meta.url), {
      type: 'module',
    })
    const finish = (scan: Scan | null) => {
      setResult({ tracks, workspace: workspaceToken, scan })
      worker.terminate()
    }
    worker.onmessage = (event) => finish(event.data)
    worker.onerror = () => finish(null)
    worker.postMessage({ tracks, sources, workspaceToken })
    return () => {
      worker.onmessage = null
      worker.onerror = null
      worker.terminate()
    }
  }, [tracks, sources, workspaceToken])
  return result?.tracks === tracks && result.workspace === workspaceToken ? result.scan : undefined
}

function Example({
  cut,
  peaks,
  keep,
  tracks,
  session,
}: {
  cut: FrameRange
  peaks: Float32Array
  keep: number
  tracks: Track[]
  session: RendererSession
}) {
  const { t } = useTranslation()
  const controller = useRef<AbortController | null>(null)
  const [playing, setPlaying] = useState<boolean | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => () => controller.current?.abort(), [])
  async function listen(edited: boolean) {
    controller.current?.abort()
    if (playing === edited) {
      setPlaying(null)
      return
    }
    const next = new AbortController()
    controller.current = next
    setPlaying(edited)
    setFailed(false)
    try {
      await playPauseExample(session, tracks, cut, edited, next.signal)
    } catch {
      if (!next.signal.aborted) setFailed(true)
    } finally {
      if (!next.signal.aborted) setPlaying(null)
    }
  }
  const removed = (cut.end - cut.start) / rate
  const duration = removed + keep + 1.6
  const width = (350 * removed) / duration
  const path = Array.from({ length: 350 }, (_, i) => {
    const bin = Math.floor(
      (cut.start + rate * ((duration * i) / 350 - keep / 2 - 0.8)) / windowFrames,
    )
    const height = Math.max(0.5, Math.min(23, Math.sqrt(peaks[bin] ?? 0) * 42))
    return `M${i} ${26 - height}v${2 * height}`
  }).join('')
  return (
    <div>
      <svg
        className="pause-example"
        viewBox="0 0 350 52"
        role="img"
        aria-label={t('pauses.sample')}
      >
        <defs>
          <pattern id="pause-stripe" width="8" height="8" patternUnits="userSpaceOnUse">
            <path d="M0 8L8 0" stroke="currentColor" opacity=".65" strokeWidth="3" />
          </pattern>
        </defs>
        <path d={path} stroke="currentColor" />
        <rect
          x={(350 - width) / 2}
          width={width}
          y="4"
          height="44"
          stroke="currentColor"
          fill="url(#pause-stripe)"
        />
      </svg>
      <div className="pause-line">
        <span>
          {(removed + keep).toFixed(2)} {t('pauses.unit')} → {keep.toFixed(1)} {t('pauses.unit')}
        </span>
        {[false, true].map((edited) => (
          <button
            key={String(edited)}
            aria-pressed={playing === edited}
            onClick={() => void listen(edited)}
          >
            {playing === edited ? '■' : '▶'}{' '}
            {t(playing === edited ? 'pauses.stop' : edited ? 'pauses.edited' : 'pauses.original')}
          </button>
        ))}
      </div>
      {failed && <span role="alert">{t('pauses.failed')}</span>}
    </div>
  )
}

function ScanPanel({
  session,
  close,
  onApplied,
}: {
  session: RendererSession
  close: () => void
  onApplied: (notice: Notice) => void
}) {
  const { t } = useTranslation()
  const tracks = useTimelineStore((s) => s.tracks)
  const selection = useEditorStore((s) => s.selection)
  const range =
    selection?.origin === 'timeline' && selection.end > selection.start ? selection : null
  const [area, setArea] = useState(!!range)
  const [minimum, setMinimum] = useState(1)
  const [keep, setKeep] = useState(0.3)
  const [blocked, setBlocked] = useState(false)
  const scan = usePauseScan(tracks, session)
  const cuts = pauseCuts(scan?.runs ?? [], minimum, keep, area ? range : null)
  const count = cuts.length
  const time = (cuts.reduce((sum, c) => sum + c.end - c.start, 0) / rate).toFixed(2)
  const status =
    scan === null
      ? t('pauses.failed')
      : !scan
        ? t('pauses.working')
        : keep >= minimum
          ? t('pauses.invalid')
          : !count
            ? t('pauses.none')
            : t(count === 1 ? 'pauses.single' : 'pauses.estimate', { count, time })
  function apply() {
    const timeline = useTimelineStore.getState()
    if (
      useEditorStore.getState().session?.workspaceToken !== session.workspaceToken ||
      !timeline.applyPauses(tracks, cuts)
    ) {
      setBlocked(true)
      return
    }
    const state = useTimelineStore.getState()
    const first = pendingPauses(state.tracks).find(
      (item) => Math.abs(item.start - cuts[0].start / rate) < 1 / rate,
    )
    if (first) revealPause(first)
    onApplied({ count, time, history: state.undoStack })
    close()
  }
  const options = (values: number[]) =>
    values.map((value) => (
      <option key={value} value={value}>
        {value.toFixed(1)} {t('pauses.unit')}
      </option>
    ))
  return (
    <div className="pause-panel">
      <div className="pause-line">
        <strong>{t('pauses.find')}</strong>
        <button aria-label={t('pauses.close')} onClick={close}>
          <Icon name="close" size={15} />
        </button>
      </div>
      <div className="pause-options" role="group">
        <button aria-pressed={!area || !range} onClick={() => setArea(false)}>
          {t('pauses.entire')}
        </button>
        <button disabled={!range} aria-pressed={area && !!range} onClick={() => setArea(true)}>
          {t('pauses.area')}
        </button>
      </div>
      <div className="pause-line">
        {t('pauses.minimum')}
        <select
          aria-label={t('pauses.minimum')}
          value={minimum}
          onChange={(e) => setMinimum(Number(e.target.value))}
        >
          {options([0.4, 0.6, 1, 1.5, 2])}
        </select>
        {t('pauses.keep')}
        <select
          aria-label={t('pauses.keep')}
          value={keep}
          onChange={(e) => setKeep(Number(e.target.value))}
        >
          {options([0.1, 0.2, 0.3, 0.5])}
        </select>
      </div>
      {scan && count > 0 && (
        <Example
          key={`${minimum}:${keep}:${area}`}
          session={session}
          tracks={tracks}
          cut={cuts[0]}
          keep={keep}
          peaks={scan.peaks}
        />
      )}
      <div className="pause-line">
        <span role="status">{status}</span>
        <button className="pause-apply" disabled={!count} onClick={apply}>
          {t('pauses.apply')}
        </button>
      </div>
      {blocked && <span role="alert">{t('pauses.blocked')}</span>}
    </div>
  )
}

export function FindPauses({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation()
  const anchor = useRef<HTMLButtonElement>(null)
  const session = useEditorStore((s) => s.session)
  const latest = useTimelineStore((s) => s.undoStack)
  const [notice, setNotice] = useState<Notice>()
  const [workspace, setWorkspace] = useState<string>()
  const open = !!session && session.workspaceToken === workspace && !disabled
  const close = useCallback(() => {
    setWorkspace(undefined)
    anchor.current?.focus()
  }, [])
  const label = t('pauses.find')
  return (
    <>
      <button
        aria-label={label}
        title={label}
        ref={anchor}
        disabled={disabled || !session}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setNotice(undefined)
          setWorkspace(open ? undefined : session?.workspaceToken)
        }}
      >
        <Icon name="findPauses" />
      </button>
      {open && (
        <BookmarkPopover label={label} anchor={anchor} onClose={close}>
          <ScanPanel session={session} close={close} onApplied={setNotice} />
        </BookmarkPopover>
      )}
      {notice &&
        notice.history === latest &&
        createPortal(
          <div className="pause-notice" role="status">
            {t(notice.count === 1 ? 'pauses.oneResult' : 'pauses.result', {
              count: notice.count,
              time: notice.time,
            })}
            <button
              onClick={() => {
                setNotice(undefined)
                openEdits()
              }}
            >
              {t('pauses.review')}
            </button>
            <button
              onClick={() => {
                setNotice(undefined)
                const state = useTimelineStore.getState()
                if (state.undoStack === notice.history) void state.undo()
              }}
            >
              {t('pauses.undo')}
            </button>
            <button aria-label={t('pauses.close')} onClick={() => setNotice(undefined)}>
              <Icon name="close" size={14} />
            </button>
          </div>,
          document.body,
        )}
    </>
  )
}
