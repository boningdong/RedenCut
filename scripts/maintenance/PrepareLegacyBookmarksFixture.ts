import { createHash } from 'node:crypto'
import { cp, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { ProjectFileSchema } from '../../src/shared/ProjectTypes'

const legacyBookmarkFixtureMarkers = [
  {
    id: 'legacy-jump-cut',
    time: 2,
    type: 'jump_cut',
    label: 'Legacy jump cut',
    severity: 'high',
    resolved: true,
  },
  {
    id: 'legacy-note',
    time: 7,
    type: 'note',
    label: 'Legacy note',
    severity: 'medium',
    resolved: false,
  },
  {
    id: 'legacy-todo',
    time: 12,
    type: 'todo',
    label: 'Legacy todo',
    severity: 'low',
    resolved: true,
  },
]

async function prepareLegacyBookmarksFixture(destination: string) {
  const source = resolve(__dirname, '../../e2e/fixtures/projects/transcript-editing.redencut')
  if (basename(destination) !== 'legacy-markers.redencut')
    throw new Error('The destination must be named legacy-markers.redencut.')
  const sourceBytes = await readFile(join(source, 'project.json'))
  const project = JSON.parse(sourceBytes.toString('utf8'))
  if (project.version !== 2) throw new Error('Expected the shipped v2 project.')
  const input = { ...project, markers: legacyBookmarkFixtureMarkers }
  ProjectFileSchema.parse(input)
  await stat(destination).then(
    () => {
      throw new Error(`Destination exists: ${destination}`)
    },
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    },
  )
  await cp(source, destination, { recursive: true, force: false, errorOnExist: true })
  const bytes = `${JSON.stringify(input, null, 2)}\n`
  await writeFile(join(destination, 'project.json'), bytes)
  const sha256 = (contents: Buffer | string) => createHash('sha256').update(contents).digest('hex')
  return {
    source,
    sourceManifestSha256: sha256(sourceBytes),
    destination,
    inputManifestSha256: sha256(bytes),
    version: 2,
  }
}

if (require.main === module) {
  const [destination] = process.argv.slice(2)
  if (!destination || process.argv.length !== 3) {
    console.error(
      'Usage: node --import tsx scripts/maintenance/PrepareLegacyBookmarksFixture.ts /path/to/legacy-markers.redencut',
    )
    process.exitCode = 1
  } else {
    prepareLegacyBookmarksFixture(resolve(destination)).then(
      (evidence) => console.log(JSON.stringify(evidence, null, 2)),
      (error: unknown) => {
        console.error(error)
        process.exitCode = 1
      },
    )
  }
}
