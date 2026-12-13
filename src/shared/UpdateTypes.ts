export const UpdateChannels = {
  read: 'updates:read',
  changed: 'updates:changed',
  action: 'updates:action',
} as const
export type UpdateAction = 'dismiss' | 'download' | 'restart' | 'notes'
export interface UpdateTarget {
  version: string
  highlights: Record<'en' | 'zh-CN', string[]>
}
export interface UpdateSnapshot {
  revision: number
  current: string
  target: UpdateTarget | null
  phase: 'idle' | 'available' | 'downloading' | 'ready'
  notice: 'details' | 'current' | 'checkFailed' | 'downloadFailed' | 'notesFailed' | null
  progress: number
}
