import { usePlaybackTooltip } from '../ui/UsePlaybackTooltip'
import { useTranslation } from '../../i18n/useTranslation'
import { PlaybackNavigationIcon } from '../ui/PlaybackNavigationIcon'

export function TimelinePlaybackControls({
  canNavigate,
  following,
  showNotice,
  toggleFollowing,
  jump,
}: {
  canNavigate: boolean
  following: boolean
  showNotice: boolean
  toggleFollowing(): void
  jump(): void
}) {
  const { t } = useTranslation()
  const { tooltip, id, hint, hide } = usePlaybackTooltip()
  const followLabel = t('waveform.followPlayback')
  const jumpLabel = t('waveform.jumpToPlayhead')
  return (
    <div
      className="timeline-playback-controls playback-navigation"
      role="group"
      aria-label={t('waveform.playbackNavigation')}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="playback-navigation-control">
        <button
          type="button"
          aria-label={followLabel}
          aria-describedby={tooltip === 'follow' && !showNotice ? id : undefined}
          onFocus={() => hint('follow')}
          onMouseEnter={() => hint('follow')}
          onBlur={hide}
          onMouseLeave={hide}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && tooltip) {
              hide()
              e.stopPropagation()
            }
          }}
          aria-pressed={following}
          disabled={!canNavigate}
          onClick={toggleFollowing}
        >
          <PlaybackNavigationIcon control="follow" />
        </button>
        {tooltip === 'follow' && !showNotice && (
          <span className="playback-navigation-hint" role="tooltip" id={id}>
            {followLabel}
          </span>
        )}
        <span role="status" className={showNotice ? 'playback-navigation-hint' : undefined}>
          {showNotice ? t('waveform.followPlaybackOff') : ''}
        </span>
      </div>
      <div className="playback-navigation-control">
        <button
          type="button"
          aria-label={jumpLabel}
          aria-describedby={tooltip === 'jump' && !showNotice ? id : undefined}
          onFocus={() => hint('jump')}
          onMouseEnter={() => hint('jump')}
          onBlur={hide}
          onMouseLeave={hide}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && tooltip) {
              hide()
              e.stopPropagation()
            }
          }}
          disabled={!canNavigate}
          onClick={jump}
        >
          <PlaybackNavigationIcon control="jump" />
        </button>
        {tooltip === 'jump' && !showNotice && (
          <span className="playback-navigation-hint" role="tooltip" id={id}>
            {jumpLabel}
          </span>
        )}
      </div>
    </div>
  )
}
