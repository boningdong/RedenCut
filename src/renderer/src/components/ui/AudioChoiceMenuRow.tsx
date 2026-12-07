import { Icon, type IconName } from './Icon'
import './AudioChoiceMenuRow.css'

export function AudioChoiceMenuRow({
  icon,
  label,
  selected,
}: {
  icon: IconName
  label: string
  selected: boolean
}) {
  return (
    <span className="audio-choice-menu-row">
      <Icon name={icon} />
      <span>{label}</span>
      <span className="audio-choice-menu-check" aria-hidden="true">
        {selected && <Icon name="check" size={12} />}
      </span>
    </span>
  )
}
