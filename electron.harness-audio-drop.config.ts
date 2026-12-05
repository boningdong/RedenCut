import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import application from './electron.vite.config'

export default defineConfig({
  ...application,
  main: {
    ...application.main,
    build: {
      outDir: 'dist/harness-audio-drop',
      rollupOptions: { input: { index: resolve('harness/runtime/AudioDropTestEntry.ts') } },
    },
  },
})
