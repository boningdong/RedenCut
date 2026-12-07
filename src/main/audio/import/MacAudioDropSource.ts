import { app } from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { appLogger } from '../../logging/AppLogger'
import type { AudioDropSource } from './AudioDropSessions'

interface AudioDropAddon {
  attach(
    view: Buffer,
    callback: (phase: string, x: number, y: number, paths?: string[]) => boolean,
  ): () => void
}

const loadAddon = createRequire(__filename)

export function macAudioDropSource(): AudioDropSource | undefined {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return undefined
  return (window, dispatch, accepts) => {
    const contents = window.webContents
    let detach: (() => void) | undefined
    const attach = () => {
      try {
        const root = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), '.runtime')
        const addon = loadAddon(join(root, 'native', 'AudioDrop.node')) as AudioDropAddon
        detach = addon.attach(window.getNativeWindowHandle(), (phase, x, y, paths) => {
          try {
            if (window.isDestroyed() || contents.isDestroyed()) return false
            const zoom = contents.getZoomFactor()
            const point = { x: x / zoom, y: y / zoom }
            switch (phase) {
              case 'enter':
                return (
                  !!paths?.[0] && dispatch({ kind: 'enter', point, path: paths[0], files: paths })
                )
              case 'move':
              case 'release':
                return dispatch({ kind: phase, point })
              case 'check':
                return accepts(point)
              case 'leave':
                return dispatch({ kind: 'leave' })
              default:
                return false
            }
          } catch {
            appLogger.warn('A macOS audio drag event could not be delivered.')
            return false
          }
        })
        appLogger.info('macOS audio drop is active.')
      } catch {
        appLogger.warn(
          'Could not activate macOS audio drop. Use npm run dev to build the native module in development.',
        )
      }
    }
    if (contents.isLoadingMainFrame()) contents.once('did-finish-load', attach)
    else attach()
    return () => {
      contents.removeListener('did-finish-load', attach)
      detach?.()
    }
  }
}
