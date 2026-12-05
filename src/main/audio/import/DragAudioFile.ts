import { stat } from 'node:fs/promises'

export const supportedAudioImportExtensions = ['wav', 'mp3', 'flac', 'aac', 'm4a', 'ogg', 'aiff']

export async function dragAudioFileIdentity(path: string): Promise<string | undefined> {
  const file = await stat(path, { bigint: true }).catch(() => undefined)
  if (!file?.isFile()) return undefined
  return `${file.dev}:${file.ino}:${file.size}:${file.mtimeNs}:${file.ctimeNs}`
}
