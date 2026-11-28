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
          title={followLabel}
          aria-pressed={following}
          disabled={!canNavigate}
          onClick={toggleFollowing}
        >
          <PlaybackNavigationIcon control="follow" />
        </button>
        <span role="status" className={showNotice ? 'playback-navigation-hint' : undefined}>
          {showNotice ? t('waveform.followPlaybackOff') : ''}
        </span>
      </div>
      <div className="playback-navigation-control">
        <button
          type="button"
          aria-label={jumpLabel}
          title={jumpLabel}
          disabled={!canNavigate}
          onClick={jump}
        >
          <PlaybackNavigationIcon control="jump" />
        </button>
      </div>
    </div>
  )
}
