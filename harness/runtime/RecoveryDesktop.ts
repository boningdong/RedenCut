import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

const run = promisify(execFile)
const options = { timeout: 5000 }
export const recoveryAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('crash') }),
  z.strictObject({ kind: z.literal('capture') }),
  z.strictObject({ kind: z.literal('click'), x: z.int().nonnegative(), y: z.int().nonnegative() }),
  z.strictObject({
    kind: z.literal('key'),
    key: z.enum([
      'Tab',
      'shift+Tab',
      'Return',
      'Escape',
      'space',
      'b',
      'ctrl+s',
      'ctrl+z',
      'Left',
      'Right',
    ]),
  }),
])
export type RecoveryAction = z.infer<typeof recoveryAction>

export async function ownedDialog(pid: number) {
  const windows = await run(
    'xdotool',
    ['search', '--onlyvisible', '--pid', String(pid)],
    options,
  ).catch((error) => {
    if (error.code === 1) return { stdout: '' }
    throw error
  })
  for (const id of windows.stdout.trim().split(/\s+/).reverse()) {
    if (!/^\d+$/.test(id)) continue
    const { stdout } = await run('xprop', ['-id', id, '_NET_WM_WINDOW_TYPE'], options)
    if (stdout.includes('_NET_WM_WINDOW_TYPE_DIALOG')) return id
  }
  return undefined
}

export async function driveDialog(
  pid: number,
  directory: string,
  action: Exclude<RecoveryAction, { kind: 'crash' }>,
): Promise<CallToolResult> {
  const id = await ownedDialog(pid)
  if (!id) throw new Error('NO_OWNED_DIALOG')
  if (action.kind === 'capture') {
    const path = join(directory, `dialog-${randomUUID()}.png`)
    await run('scrot', [path], options)
    return {
      content: [
        { type: 'text', text: path },
        { type: 'image', mimeType: 'image/png', data: await readFile(path, 'base64') },
      ],
    }
  }
  if (action.kind === 'key') {
    await run(
      'xdotool',
      ['windowfocus', '--sync', id, 'key', '--clearmodifiers', action.key],
      options,
    )
  } else {
    const { stdout } = await run('xdotool', ['getwindowgeometry', '--shell', id], options)
    const { X, Y, WIDTH, HEIGHT } = Object.fromEntries(
      stdout
        .trim()
        .split('\n')
        .map((line) => line.split('=')),
    )
    const x = action.x - Number(X),
      y = action.y - Number(Y)
    if (!(x >= 0 && y >= 0 && x < Number(WIDTH) && y < Number(HEIGHT)))
      throw new Error('OUTSIDE_DIALOG')
    await run('xdotool', ['mousemove', '--window', id, String(x), String(y), 'click', '1'], options)
  }
  return {
    content: [
      { type: 'text', text: 'Input dispatched; observe the dialog or take a fresh snapshot.' },
    ],
  }
}
