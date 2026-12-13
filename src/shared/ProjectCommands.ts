export type ProjectCommand = 'new' | 'open' | 'save' | 'save-as' | 'close'
export interface ProjectCloseRequest {
  requestId: string
}

export const projectCommands = [
  { id: 'new', label: 'app.newProject', key: 'N' },
  { id: 'open', label: 'app.openProject', key: 'O' },
  { id: 'save', label: 'common.save', key: 'S' },
  { id: 'save-as', label: 'app.saveAs', key: 'Shift+S' },
  { id: 'close', label: 'app.closeProject', key: 'W' },
] as const

export const PROJECT_MENU_READY = 'project:menu-ready'
