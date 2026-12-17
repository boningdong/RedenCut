import { cp, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, matchesGlob } from 'node:path'
import { expect } from 'vitest'

export const roles = ['mix', 'A', 'B', 'C'] as const

export async function stageSamples(root: string) {
  const config = createRequire(__filename)('../../../electron-builder.config.cjs')
  const resource = config.mac.extraResources.find((entry: { to: string }) => entry.to === 'samples')
  expect(resource.filter).toEqual(['*.flac'])
  const directory = join(root, 'Resources', resource.to)
  const files = (await readdir(resource.from)).filter((name) =>
    matchesGlob(name, resource.filter[0]),
  )
  for (const file of files) await cp(join(resource.from, file), join(directory, file))
  return directory
}
