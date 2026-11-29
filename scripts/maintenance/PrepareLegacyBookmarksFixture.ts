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

async function prepareLegacyBookmarksFixture(destination: string, customColors: boolean) {
  const source = resolve(__dirname, '../../e2e/fixtures/projects/transcript-editing.redencut')
  const name = customColors ? 'custom-color-bookmarks.redencut' : 'legacy-markers.redencut'
  if (basename(destination) !== name) throw new Error(`The destination must be named ${name}.`)
  const sourceBytes = await readFile(join(source, 'project.json'))
  const raw = JSON.parse(sourceBytes.toString('utf8'))
  if (raw.version !== 2) throw new Error('Expected the shipped v2 project.')
  const input = customColors
    ? makeCustomColorFixture(ProjectFileSchema.parse(raw))
    : { ...raw, markers: legacyBookmarkFixtureMarkers }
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
    version: input.version,
  }
}

function makeCustomColorFixture(project: ReturnType<typeof ProjectFileSchema.parse>) {
  if (!project.tracks.some((track) => track.clips.some((clip) => clip.id === 'fixture-clip')))
    throw new Error('Expected fixture-clip in the shipped v2 project.')
  return {
    ...project,
    timelineBookmarks: [
      { id: 'custom-timeline', time: 2.75, label: 'Custom timeline', color: '#315478' },
    ],
    tracks: project.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) =>
        clip.id === 'fixture-clip'
          ? {
              ...clip,
              bookmarks: [
                { id: 'custom-clip', sourceTime: 9.32, label: 'Custom clip', color: '#834021' },
              ],
            }
          : clip,
      ),
    })),
  }
}

if (require.main === module) {
  const [destination, option, ...extra] = process.argv.slice(2)
  if (!destination || (option && option !== '--custom-colors') || extra.length) {
    console.error(
      'Usage: node --import tsx scripts/maintenance/PrepareLegacyBookmarksFixture.ts DESTINATION [--custom-colors]',
    )
    process.exitCode = 1
  } else {
    prepareLegacyBookmarksFixture(resolve(destination), option === '--custom-colors').then(
      (evidence) => console.log(JSON.stringify(evidence, null, 2)),
      (error: unknown) => {
        console.error(error)
        process.exitCode = 1
      },
    )
  }
}
