import { execFileSync } from 'node:child_process'
import {
  createReadStream,
  existsSync,
  readFileSync,
  realpathSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs'
import { relative, resolve, join } from 'node:path'
import { cpus, platform, release, totalmem } from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { summarize } from './EpisodeReport'
import { ProjectFileSchema } from '../../src/shared/ProjectTypes'

function command(executable: string, ...args: string[]) {
  return execFileSync(executable, args, { encoding: 'utf8' }).trim()
}

async function verifyContent(path: string, expected: string) {
  const digest = createHash('sha256')
  for await (const bytes of createReadStream(path)) digest.update(bytes)
  if (digest.digest('hex') !== expected) throw new Error(`Fixture content mismatch: ${path}`)
}

export async function runEpisode(root: string, destination: string, variant: string) {
  const fixture = relative(process.cwd(), realpathSync(root))
  if (
    !fixture ||
    fixture.startsWith('..') ||
    !['ordinary', 'equivalent', 'native'].includes(variant)
  )
    throw new Error('Use a fixture under the checkout and an explicit variant')
  const image = process.env.REDENCUT_HARNESS_IMAGE
  if (!image) throw new Error('Set REDENCUT_HARNESS_IMAGE to your prebuilt image tag')
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
  const project = manifest.projects.find((item: { variant: string }) => item.variant === variant)
  const projectFile = join(root, `${variant}.redencut`, 'project.json')
  if (
    !project ||
    createHash('sha256').update(readFileSync(projectFile)).digest('hex') !== project.projectSha256
  )
    throw new Error('Project hash mismatch')
  if (existsSync(join(root, `${variant}.redencut`, 'cache')))
    throw new Error('Use a fresh fixture without caches')
  if (existsSync(join(destination, `${variant}.json`))) throw new Error('Output already exists')
  const hash = createHash('sha256')
    .update(readFileSync(join(root, 'schedule.json')))
    .digest('hex')
  if (hash !== manifest.scheduleSha256) throw new Error('Schedule hash mismatch')
  const saved = ProjectFileSchema.parse(JSON.parse(readFileSync(projectFile, 'utf8')))
  const { location } = saved.audioSources[0]
  if (location.mode !== 'copy') throw new Error('Expected generated project media')
  const dir = join(root, `${variant}.redencut`)
  await verifyContent(join(dir, location.path), project.mediaSha256)
  await verifyContent(join(dir, saved.speechArtifacts[0].artifactPath), project.transcriptSha256)
  const environment = {
    platform: platform(),
    release: release(),
    cpu: cpus()[0].model,
    cores: cpus().length,
    memory: totalmem(),
    image: command('docker', 'image', 'inspect', '--format', '{{.Id}}', image),
    docker: command('docker', 'version', '--format', '{{.Server.Version}}'),
    node: process.version,
    viewport: [1440, 1000],
    build: 'npm run build',
    warmup: 'fresh project, first visible overview',
  }
  const provenance = {
    revision: command('git', 'rev-parse', 'HEAD'),
    source: command('git', 'rev-parse', 'HEAD:src'),
    status: command('git', 'status', '--short'),
    started: new Date().toISOString(),
  }
  const result = `episode-${randomUUID()}.json`
  const output = resolve('.harness-runs/container', result)
  mkdirSync(destination, { recursive: true })
  execFileSync(
    'sh',
    [
      'harness/container/docker-harness.sh',
      'run',
      'base',
      '--',
      'env',
      `EPISODE_ROOT=/source/${fixture}`,
      `EPISODE_RESULT=.harness-runs/${result}`,
      `EPISODE_VARIANT=${variant}`,
      'node_modules/.bin/vitest',
      'run',
      '--config',
      'vitest.config.episode.ts',
    ],
    { stdio: 'inherit' },
  )
  const observations = JSON.parse(readFileSync(output, 'utf8'))
  const record = { environment, provenance, ...observations }
  writeFileSync(join(destination, `${variant}.json`), JSON.stringify(record), { flag: 'wx' })
  process.stdout.write(`${JSON.stringify(summarize(record), null, 2)}\n`)
}
