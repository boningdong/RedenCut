import { useTranslation } from '../../i18n/useTranslation'
import { EditorContextMenu } from '../ui/EditorContextMenu'
import { reviewState, type ClipRedaction } from '@shared/ProjectTypes'
import { useReviewActions } from '../Pauses/ReviewActions'

export function RedactionContextMenu({
  x,
  y,
  onEdit,
  onRemove,
  onClose,
  locked,
  pending,
}: {
  x: number
  y: number
  onEdit(): void
  onRemove(): void
  onClose(): void
  locked?: boolean
  pending?: ClipRedaction['automatic']
}) {
  const { t } = useTranslation()
  const actions = useReviewActions(pending?.state === reviewState.active, pending?.eventId ?? '')
  return (
    <EditorContextMenu
      x={x}
      y={y}
      onClose={onClose}
      items={
        pending
          ? [...actions]
          : [
              {
                id: 'crossfade',
                icon: 'effects',
                label: t('waveform.editCrossfadeMenu'),
                action: onEdit,
                disabled: locked,
              },
              {
                id: 'remove',
                icon: 'trash',
                label: t('waveform.removeRedact'),
                separator: true,
                action: onRemove,
              },
            ]
      }
    />
  )
}
