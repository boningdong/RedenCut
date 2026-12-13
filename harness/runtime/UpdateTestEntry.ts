import { app, BrowserWindow } from 'electron'
import { resolve } from 'node:path'
import { startRedenCut } from '../../src/main/Application'

if (process.platform !== 'linux' || !process.env.REDENCUT_HARNESS_RUN_ID)
  throw new Error('Isolated Linux run required')

startRedenCut(undefined, resolve('out/main'), (check) => {
  let variant = 1
  let finish: (success: boolean) => void
  function bind(contents: Electron.WebContents) {
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !input.alt || !/^Digit[0-8]$/.test(input.code)) return
      event.preventDefault()
      const number = Number(input.code.slice(-1))
      if (number >= 7) finish?.(number === 7)
      else {
        if (number !== 0) variant = number
        check()
      }
    })
  }
  for (const window of BrowserWindow.getAllWindows()) bind(window.webContents)
  app.on('web-contents-created', (_, contents) => bind(contents))
  return {
    async check() {
      if (variant === 4) return null
      if (variant === 5) throw new Error('Fixture failure')
      return {
        version: variant === 6 ? '0.1.2' : '0.1.1',
        highlights: {
          en:
            variant === 3
              ? []
              : variant === 2
                ? ['Faster export']
                : ['Faster export', 'Clearer project menus', 'Improved playback'],
          'zh-CN': variant === 1 ? ['更快的导出', '更清晰的工程菜单', '改进播放体验'] : [],
        },
      }
    },
    stage(progress) {
      progress(42)
      return new Promise<void>((resolve, reject) => {
        finish = (success) => (success ? resolve() : reject(new Error('Fixture failure')))
      })
    },
    async open(url) {
      console.info('Release page:', url)
    },
    install() {
      throw new Error('Use signed macOS automation for install checks')
    },
  }
})
