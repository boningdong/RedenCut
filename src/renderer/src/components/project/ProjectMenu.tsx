import { useCommandMenu } from '../ui/MenuTrigger'
import type { ProjectCommand } from '@shared/ProjectCommands'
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
          items={[
            { id: 'new', label: t('app.newProject'), action: () => onCommand('new') },
            { id: 'open', label: t('app.openProject'), action: () => onCommand('open') },
            {
              id: 'save',
              label: t('common.save'),
              separator: true,
              action: () => onCommand('save'),
            },
            { id: 'save-as', label: t('app.saveAs'), action: () => onCommand('save-as') },
            {
              id: 'close',
              label: t('app.closeProject'),
              separator: true,
              action: () => onCommand('close'),
            },
          ]}
        />
      )}
    </>
  )
}
