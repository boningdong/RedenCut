#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { require as tsRequire } from 'tsx/cjs/api'
import {
  checksums,
  inventory,
  updateNames,
  updateManifest,
  readReleaseState,
} from './ReleaseState.mjs'
import { signingIdentity } from './MacSigning.mjs'
import { nativePair } from './NativePair.mjs'
import { verifyBuildRecord } from '../ci/BuildArtifact.mjs'

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { resolveModelsPath } = tsRequire('../../src/main/resources/ModelsPath.ts', import.meta.url)

export function parseArguments(args) {
  const options = {}
  for (let index = 0; index < args.length; index += 2) {
    const key = { '--models-path': 'modelsPath', '--build-record': 'buildRecord' }[args[index]]
    if (!key || options[key] || !args[index + 1] || args[index + 1].startsWith('--'))
      throw new Error(
        'Usage: npm run release:prepare -- [--models-path MODELS_DIRECTORY] [--build-record PATH]',
      )
    options[key] = args[index + 1]
  }
  return options
}

export async function prepareRelease({
  root = repository,
  modelsPath,
  buildRecord,
  environment = process.env,
  platform = process.platform,
  arch = process.arch,
  run,
} = {}) {
  if (platform !== 'darwin' || arch !== 'arm64')
    throw new Error('Release preparation currently requires macOS arm64.')
  const modelDirectory = resolveModelsPath({ modelsPath, environment })
  const execute =
    run ??
    ((command, args) => {
      execFileSync(command, args, { cwd: root, env: environment, stdio: 'inherit' })
    })
  const source = await readReleaseState(root)
  const mode = signingIdentity(environment)?.mode ?? 'standard'
  const pair = mode === 'update-test' ? nativePair(environment) : null
  const initial = pair
    ? {
        ...source,
        sourceVersion: source.version,
        version: pair.target,
        tag: `v${pair.target}`,
        filename: `RedenCut-${pair.target}-arm64.dmg`,
        prerelease: false,
      }
    : source
  const destination = join(root, 'dist-electron', 'releases', initial.tag)
  await mkdir(destination, { recursive: true })
  // A failed new build must never leave an older record eligible for upload.
  await rm(join(destination, 'release.json'), { force: true })
  if (buildRecord) await verifyBuildRecord({ root, recordPath: buildRecord, platform, arch })
  await execute('npm', ['run', 'check:runtime'])
  if (!buildRecord) await execute('npm', ['run', 'check'])
  await execute('npm', [
    'run',
    'package:mac',
    '--',
    '--models-path',
    modelDirectory,
    ...(buildRecord ? ['--build-record', buildRecord] : []),
  ])
  const packaged = join(root, 'dist-electron/package')
  await execute('codesign', [
    '--verify',
    '--deep',
    '--strict',
    join(packaged, 'mac-arm64/RedenCut.app'),
  ])
  await execute('hdiutil', ['verify', join(packaged, initial.filename)])
  if (buildRecord) await verifyBuildRecord({ root, recordPath: buildRecord, platform, arch })
  const final = await readReleaseState(root)
  if (JSON.stringify(final) !== JSON.stringify(source))
    throw new Error('Source changed during release preparation; rebuild from a stable checkout.')
  const artifact = join(destination, initial.filename)
  await copyFile(join(packaged, initial.filename), artifact)
  const [zip, manifest] = updateNames(initial, mode)
  if (zip) {
    await copyFile(join(packaged, zip), join(destination, zip))
    await writeFile(
      join(destination, manifest),
      await updateManifest(join(destination, zip), initial.version),
    )
  }
  const files = await inventory(destination, initial, mode)
  await writeFile(join(destination, 'SHA256SUMS.txt'), checksums(files))
  const notes = join(destination, 'release-notes.md')
  // Preserve release notes edited by the maintainer when retrying the same version.
  try {
    await writeFile(
      notes,
      (await readFile(new URL('./ReleaseNotes.md', import.meta.url), 'utf8'))
        .replace('{{version}}', initial.version)
        .replace('{{commit}}', initial.commit)
        .replace(
          '{{installation}}',
          environment.REDENCUT_RELEASE_MODE === 'release'
            ? 'Developer ID signed and notarized. Beta users: install this DMG manually once to receive future stable updates.'
            : 'Test build for manual installation only. Not a public release.',
        ),
      { flag: 'wx' },
    )
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const runtime = JSON.parse(
    await readFile(
      join(packaged, 'mac-arm64/RedenCut.app/Contents/Resources/runtime/manifest.json'),
      'utf8',
    ),
  )
  await writeFile(
    join(destination, 'release.json'),
    `${JSON.stringify(
      {
        ...initial,
        ...files[0],
        mode,
        files,
        runtimeId: runtime.runtimeId,
        preparedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
  )
  console.log(
    `Prepared ${initial.tag} at ${destination}. Test this DMG and edit release-notes.md before uploading.`,
  )
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  await prepareRelease(parseArguments(process.argv.slice(2)))
