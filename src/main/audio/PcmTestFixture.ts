import { execFileSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { getFfmpegPath } from '../runtime/AppRuntimeLocator'
import type { FilePcmDescriptor } from './cache/FilePcmSource'

export function decodePcmFixture(original: string, channels: number): FilePcmDescriptor {
  const path = `${original}.f32le`
  if (!existsSync(path)) {
    execFileSync(getFfmpegPath(), [
      '-v',
      'error',
      '-i',
      original,
      '-ar',
      '48000',
      '-ac',
      String(channels),
      '-f',
      'f32le',
      '-c:a',
      'pcm_f32le',
      path,
    ])
  }
  return { path, channels, frameCount: statSync(path).size / (channels * 4) }
}

export async function unexpectedPcmRead(): Promise<never> {
  throw new Error('No PCM source should be read in this test')
}
