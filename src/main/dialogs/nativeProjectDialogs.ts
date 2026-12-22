import type { TFunction } from 'i18next'
import { createTranslator } from '../../shared/i18n/createTranslator'
import { dialog } from 'electron'
import { APP_FILE_EXT, APP_NAME } from '../../shared/constants'
import { supportedAudioImportExtensions } from '../audio/import/DragAudioFile'
import type { ProjectDialogs } from './ProjectDialogs'

const englishTranslator = createTranslator('en').getFixedT('en')

export function createNativeProjectDialogs(
  getTranslator: () => TFunction = () => englishTranslator,
  platform: NodeJS.Platform = process.platform,
): ProjectDialogs {
  return {
    async recovery(window, prompt) {
      const t = getTranslator()
      const name = prompt.name ?? t('dialogs.untitled')
      const format = new Intl.DateTimeFormat(
        t('dialogs.untitled', { returnDetails: true }).usedLng,
        { dateStyle: 'short', timeStyle: 'short' },
      )
      const time = format.format(prompt.capturedAt)
      const saved = prompt.savedAt === undefined ? undefined : format.format(prompt.savedAt)
      for (;;) {
        const choice = await dialog.showMessageBox(window, {
          title: APP_NAME,
          type: 'question',
          message: t('dialogs.recover', { name }),
          detail: saved
            ? t('dialogs.savedRecovery', { saved, time })
            : t('dialogs.recovery', { time }),
          buttons: [t('dialogs.restore'), t('dialogs.askDiscard'), t('dialogs.later')],
          defaultId: 0,
          cancelId: 2,
        })
        if (choice.response === 0) return 'restore'
        if (choice.response !== 1) return 'later'
        const confirmed = await dialog.showMessageBox(window, {
          title: APP_NAME,
          type: 'warning',
          message: t('dialogs.confirmDiscard', { name }),
          detail: saved ? t('dialogs.loseSince', { saved }) : t('dialogs.loseChanges'),
          buttons: [t('common.cancel'), t('dialogs.discardChanges')],
          defaultId: 0,
          cancelId: 0,
        })
        if (confirmed.response === 1) return 'discard'
      }
    },
    async recoveryFailed(window) {
      await dialog.showMessageBox(window, {
        type: 'error',
        title: APP_NAME,
        message: getTranslator()('dialogs.recoveryFailed'),
      })
    },
    async importAudio(window, purpose) {
      const t = getTranslator()
      const result = await dialog.showOpenDialog(window, {
        title: t(purpose === 'recovery' ? 'mediaRecovery.choose' : 'dialogs.importAudio'),
        filters: [
          {
            name: t('dialogs.audioFiles'),
            extensions: supportedAudioImportExtensions,
          },
        ],
        properties: ['openFile'],
      })
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
    async saveProject(window) {
      const t = getTranslator()
      const result = await dialog.showSaveDialog(window, {
        title: t('dialogs.saveProject', { appName: APP_NAME }),
        defaultPath: `${t('dialogs.untitled')}${APP_FILE_EXT}`,
        filters: [
          {
            name: t('dialogs.projectFiles', { appName: APP_NAME }),
            extensions: [APP_FILE_EXT.slice(1)],
          },
        ],
      })
      if (result.canceled || !result.filePath) return null
      return result.filePath.toLowerCase().endsWith(APP_FILE_EXT)
        ? result.filePath
        : `${result.filePath}${APP_FILE_EXT}`
    },
    async openProject(window) {
      const t = getTranslator()
      const result = await dialog.showOpenDialog(window, {
        title: t('dialogs.openProject', { appName: APP_NAME }),
        properties: [platform === 'darwin' ? 'openFile' : 'openDirectory'],
        ...(platform === 'darwin'
          ? {
              filters: [
                {
                  name: t('dialogs.projectFiles', { appName: APP_NAME }),
                  extensions: [APP_FILE_EXT.slice(1)],
                },
              ],
            }
          : {}),
      })
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
    async dirtyProject(window) {
      const t = getTranslator()
      const result = await dialog.showMessageBox(window, {
        type: 'question',
        title: APP_NAME,
        message: t('dialogs.saveChanges'),
        buttons: [t('dialogs.save'), t('dialogs.discard'), t('common.cancel')],
        defaultId: 0,
        cancelId: 2,
      })
      return result.response === 0 ? 'save' : result.response === 1 ? 'discard' : 'cancel'
    },
    async exportAudio(window, format) {
      const t = getTranslator()
      const result = await dialog.showSaveDialog(window, {
        title: t('dialogs.exportAudio'),
        defaultPath: `export.${format}`,
        filters: [{ name: format.toUpperCase(), extensions: [format] }],
      })
      return result.canceled || !result.filePath ? null : result.filePath
    },
  }
}

export const nativeProjectDialogs = createNativeProjectDialogs()
