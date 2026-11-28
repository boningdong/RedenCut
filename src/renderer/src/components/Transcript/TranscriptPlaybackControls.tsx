import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from '../../i18n/useTranslation'
import { useTranscriptStore } from '../../stores/transcript.store'
import { PlaybackNavigationIcon } from '../ui/PlaybackNavigationIcon'

type Control = 'follow' | 'jump'
type Feedback = 'followOn' | 'followOff' | 'jumped' | 'noPosition'

export function TranscriptPlaybackControls({ onJump }: { onJump: () => boolean }) {
  const { t } = useTranslation()
  const follow = useTranscriptStore((s) => s.followPlayback)
  const [feedback, setFeedback] = useState<{ control: Control; message: Feedback } | null>(null)
  const [tooltip, setTooltip] = useState<Control | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const id = useId()
  useEffect(
    () => () => {
      clearTimeout(hoverTimer.current)
      clearTimeout(feedbackTimer.current)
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
  const notify = (control: Control, message: Feedback) => {
    hide()
    clearTimeout(feedbackTimer.current)
    setFeedback({ control, message })
    feedbackTimer.current = setTimeout(() => setFeedback(null), 1200)
  }
  return (
    <div
      className="transcript-playback-controls playback-navigation"
      role="group"
      aria-label={t('transcript.playbackNavigation')}
    >
      {(['follow', 'jump'] as const).map((control) => {
        const label = t(
          control === 'follow' ? 'transcript.followPlayback' : 'transcript.jumpToPlayhead',
        )
        return (
          <div className="playback-navigation-control" key={control}>
            <button
              type="button"
              aria-label={label}
              aria-pressed={control === 'follow' ? follow : undefined}
              aria-describedby={tooltip === control && !feedback ? `${id}-${control}` : undefined}
              onMouseEnter={() => hint(control)}
              onMouseLeave={hide}
              onFocus={() => hint(control)}
              onBlur={hide}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  hide()
                  setFeedback(null)
                }
              }}
              onClick={() => {
                if (control === 'follow') {
                  const enabled = !useTranscriptStore.getState().followPlayback
                  useTranscriptStore.getState().setFollowPlayback(enabled)
                  notify(control, enabled ? 'followOn' : 'followOff')
                } else notify(control, onJump() ? 'jumped' : 'noPosition')
              }}
            >
              <PlaybackNavigationIcon control={control} />
            </button>
            {tooltip === control && !feedback && (
              <span className="playback-navigation-hint" role="tooltip" id={`${id}-${control}`}>
                {label}
              </span>
            )}
            <span
              role={feedback?.control === control ? 'status' : undefined}
              aria-live="polite"
              className={feedback?.control === control ? 'playback-navigation-hint' : undefined}
            >
              {feedback?.control === control ? t(`transcript.${feedback.message}`) : ''}
            </span>
          </div>
        )
      })}
    </div>
  )
}
