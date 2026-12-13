import { useCommandMenu } from '../ui/MenuTrigger'
import { projectCommands, type ProjectCommand } from '@shared/ProjectCommands'
import { useTranslation } from '../../i18n/useTranslation'
import { EditorContextMenu } from '../ui/EditorContextMenu'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'

export function ProjectMenu({
  name,
  disabled,
  onCommand,
}: {
  name: string
  disabled: boolean
  onCommand(command: ProjectCommand): void
}) {
  const { t } = useTranslation()
  const { menu: point, close, trigger } = useCommandMenu()
  return (
    <>
      <Button className="project-name" disabled={disabled} {...trigger}>
        {name} <Icon name="chevron" />
      </Button>
      {point && (
        <EditorContextMenu
          {...point}
          onClose={close}
          items={projectCommands.map(({ id, label, key }) => ({
            id,
            label: t(label),
            shortcut: key,
            icon: (
              {
                new: 'file',
                open: 'folder',
                save: 'download',
                'save-as': 'saveAs',
                close: 'close',
              } as const
            )[id],
            separator: id === 'save' || id === 'close',
            action: () => onCommand(id),
          }))}
        />
      )}
    </>
  )
}
