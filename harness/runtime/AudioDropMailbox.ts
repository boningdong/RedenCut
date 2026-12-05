import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { z } from 'zod'
import { AudioDropPointSchema } from '../../src/shared/AudioDropTypes'

export const HarnessAudioDragSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('begin'),
      fixture: z.enum([
        'short.wav',
        'tiny.wav',
        'mandarin-short-female.wav',
        'mandarin-short-female.m4a',
      ]),
      point: AudioDropPointSchema,
    })
    .strict(),
  z.object({ kind: z.literal('move'), point: AudioDropPointSchema }).strict(),
  z.object({ kind: z.literal('release'), point: AudioDropPointSchema }).strict(),
  z.object({ kind: z.literal('leave') }).strict(),
  z.object({ kind: z.literal('cancel') }).strict(),
])
export type HarnessAudioDrag = z.infer<typeof HarnessAudioDragSchema>

export const AudioDropMailboxRequestSchema = z.object({
  id: z.string().uuid(),
  runId: z.string(),
  generation: z.number().int().positive(),
  action: HarnessAudioDragSchema,
})
const AudioDropReplySchema = z.object({ id: z.string().uuid(), dispatched: z.boolean() })

export function audioDropMailbox(runDirectory: string, generation: number): string {
  return join(runDirectory, `generation-${generation}`, 'audio-drop')
}

export async function writeAudioDropMessage(
  directory: string,
  name: 'request' | 'reply',
  value: object,
): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temporary = join(directory, `${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    await rename(temporary, join(directory, `${name}.json`))
  } finally {
    await unlink(temporary).catch(() => {})
  }
}

export async function readAudioDropMessage(
  directory: string,
  name: 'request' | 'reply',
): Promise<unknown> {
  const path = join(directory, `${name}.json`)
  try {
    const content = await readFile(path, 'utf8')
    await unlink(path)
    return JSON.parse(content) as unknown
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export async function submitHarnessAudioDrag(
  directory: string,
  runId: string,
  generation: number,
  action: HarnessAudioDrag,
  signal?: AbortSignal,
): Promise<{ dispatched: boolean }> {
  signal?.throwIfAborted()
  const id = randomUUID()
  await writeAudioDropMessage(directory, 'request', { id, runId, generation, action })
  const end = Date.now() + 2000
  while (Date.now() < end) {
    signal?.throwIfAborted()
    const reply = AudioDropReplySchema.safeParse(await readAudioDropMessage(directory, 'reply'))
    if (reply.success && reply.data.id === id) return { dispatched: reply.data.dispatched }
    await pause(25, undefined, { signal })
  }
  throw new Error('AUDIO_DRAG_DISPATCH_TIMEOUT')
}
