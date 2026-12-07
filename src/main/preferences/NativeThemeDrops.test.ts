import { EventEmitter } from 'node:events'
import type { BrowserWindow, WebContents } from 'electron'
import { expect, test, vi } from 'vitest'
import { ThemeChannels } from '../../shared/themes/ThemeTypes'
import type { AudioDropInput, AudioDropSource } from '../audio/import/AudioDropSessions'
import { NativeThemeDrops } from './NativeThemeDrops'

test('routes released batches only over the registered theme pane and restores audio outside', async () => {
  const sender = Object.assign(new EventEmitter(), {
    id: 1,
    send: vi.fn(),
    isDestroyed: () => false,
  }) as unknown as WebContents
  const window = { webContents: sender } as BrowserWindow
  const install = vi.fn(async () => {})
  const native = new NativeThemeDrops(install, vi.fn())
  const audio = vi.fn((_input: AudioDropInput) => true)
  const detach = vi.fn()
  let dispatch: Parameters<AudioDropSource>[1]
  let accepts: Parameters<AudioDropSource>[2]
  const stop = native.wrap((_window, send, check) => {
    dispatch = send
    accepts = check
    return detach
  })(window, audio, () => true)
  const pane = { left: 100, top: 100, right: 400, bottom: 400 }
  const over = { x: 150, y: 160 }
  const outside = { x: 450, y: 200 }
  const files = ['/tmp/valid.theme.json', '/tmp/invalid.theme.json']
  const batch = { kind: 'enter', point: over, path: files[0], files } as const

  native.setPane(sender, pane)
  expect(dispatch!(batch)).toBe(true)
  expect(sender.send).toHaveBeenLastCalledWith(ThemeChannels.Hover, true)
  expect(dispatch!({ kind: 'move', point: outside })).toBe(false)
  expect(sender.send).toHaveBeenLastCalledWith(ThemeChannels.Hover, false)
  expect(dispatch!({ kind: 'move', point: over })).toBe(true)
  expect(accepts!(over)).toBe(true)
  expect(install).not.toHaveBeenCalled()
  expect(dispatch!({ kind: 'release', point: over })).toBe(true)
  expect(install).toHaveBeenCalledExactlyOnceWith(files)
  expect(dispatch!({ kind: 'release', point: over })).toBe(false)
  expect(audio).not.toHaveBeenCalled()

  dispatch!(batch)
  native.setPane(sender, null)
  expect(sender.send).toHaveBeenLastCalledWith(ThemeChannels.Hover, false)
  expect(accepts!(over)).toBe(false)
  expect(dispatch!({ kind: 'release', point: over })).toBe(false)
  expect(install).toHaveBeenCalledOnce()

  const audioPath = '/tmp/clip.wav'
  dispatch!({ kind: 'enter', path: audioPath, point: over, files: [audioPath] })
  expect(dispatch!({ kind: 'move', point: over })).toBe(true)
  expect(accepts!(over)).toBe(true)
  expect(dispatch!({ kind: 'release', point: over })).toBe(true)
  expect(audio.mock.calls.map(([input]) => input.kind)).toEqual(['enter', 'move', 'release'])
  expect(install).toHaveBeenCalledOnce()
  stop()
  expect(detach).toHaveBeenCalledOnce()
})
