import { useTranslation } from '../../i18n/useTranslation'
import { useTimelineStore } from '../../stores/TimelineStore'
import { Icon } from '../ui/Icon'

export function useReviewActions(active: boolean, eventId: string) {
  const { t } = useTranslation()
  const review = useTimelineStore((s) => s.reviewPauses)
  return [
    {
      id: 'toggle',
      label: t(active ? 'pauses.deactivate' : 'pauses.activate'),
      icon: active ? 'enabled' : 'disabled',
      action: () => review('toggle', eventId),
    },
    {
      id: 'approve',
      label: t(active ? 'pauses.approve' : 'pauses.reactivate'),
      icon: 'check',
      action: () => review('approve', eventId),
    },
    {
      id: 'remove',
      label: t('pauses.remove'),
      icon: 'trash',
      action: () => review('remove', eventId),
    },
  ] as const
}

export function ReviewActions({
  active,
  eventId,
  onFinish,
}: {
  active: boolean
  eventId: string
  onFinish?: () => void
}) {
  const items = useReviewActions(active, eventId)
  return (
    <span className="pause-actions">
      {items.map((item) => (
        <button
          type="button"
          key={item.id}
          aria-label={item.label}
          title={item.label}
          onClick={() => {
            if (item.action() && item.id !== 'toggle') onFinish?.()
          }}
        >
          <Icon name={item.icon} size={16} />
        </button>
      ))}
    </span>
  )
}
