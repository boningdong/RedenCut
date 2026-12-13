#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { stageReleaseResources } from './StageReleaseResources.mjs'
import { verifyMacDocumentType } from './release/VerifyMacDocumentType.mjs'
import { stageSignedMacResources } from './release/StageSignedMacResources.mjs'
import { checkRuntime } from './runtime/CheckRuntime.mjs'
import { verifyBuildRecord } from './ci/BuildArtifact.mjs'
import { buildMacAudioDrop } from './BuildMacAudioDrop.mjs'
import { nativePair } from './release/NativePair.mjs'
import { signingIdentity, sealApp, sealImage, zipApp } from './release/MacSigning.mjs'

const repository = dirname(dirname(fileURLToPath(import.meta.url)))

export function parseArguments(arguments_) {
  const options = { directory: false }
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index]
    if (argument === '--dir') options.directory = true
    else if (
      ['--models-path', '--build-record'].includes(argument) &&
      arguments_[index + 1] &&
      !arguments_[index + 1].startsWith('--')
    )
      options[argument === '--models-path' ? 'modelsPath' : 'buildRecord'] = arguments_[++index]
    else
      throw new Error(
        'Usage: npm run package:mac -- [--dir] [--models-path MODELS_DIRECTORY] [--build-record PATH]',
      )
  }
  return options
}

export async function prepareApplicationBuild({
  root = repository,
  buildRecord,
  run = execFileSync,
  verify = verifyBuildRecord,
} = {}) {
  if (buildRecord) await verify({ root, recordPath: buildRecord })
  else
    run(
      process.execPath,
      [join(root, 'node_modules/electron-vite/bin/electron-vite.js'), 'build'],
      { cwd: root, stdio: 'inherit' },
    )
}

async function main() {
  const options = parseArguments(process.argv.slice(2))
  const require = createRequire(import.meta.url)
  const { build, Platform } = require('electron-builder')
  const configuration = require('../electron-builder.config.cjs')
  const identity = signingIdentity(process.env)
  const mode = identity?.mode ?? 'standard'
  const pair = mode === 'update-test' ? nativePair(process.env) : null
  const version = pair?.target ?? require('../package.json').version
  const config = pair ?? {
    mode,
    identity: configuration.appId,
    updaterCacheDirName: 'redencut-updater',
  }
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    throw new Error('The managed release runtime currently supports macOS arm64 only.')

  // Keep generated resources and downloader caches inside the ignored build tree.
  const buildRoot = join(repository, '.runtime')
  await mkdir(buildRoot, { recursive: true })
  process.env.ELECTRON_BUILDER_CACHE ??= join(buildRoot, 'electron-builder-cache')
  process.env.ELECTRON_CACHE ??= join(buildRoot, 'electron-cache')
  const temporary = await mkdtemp(join(buildRoot, 'package-'))
  const resources = join(temporary, 'resources')
  try {
    await prepareApplicationBuild({ buildRecord: options.buildRecord })
    const audioDrop = join(temporary, 'native', 'AudioDrop.node')
    await buildMacAudioDrop(audioDrop)
    const stagingArguments = ['--resources-dir', resources]
    if (options.modelsPath) stagingArguments.push('--models-path', options.modelsPath)
    await stageReleaseResources(stagingArguments)
    const bundle = async (old = false) =>
      build({
        projectDir: repository,
        targets: Platform.MAC.createTarget(old || options.directory ? 'dir' : 'dmg'),
        publish: 'never',
        config: {
          ...configuration,
          ...(pair
            ? {
                appId: pair.identity,
                extraMetadata: { version: old ? pair.previous : pair.target },
                directories: {
                  output: old ? 'dist-electron/update-previous' : configuration.directories.output,
                },
              }
            : {}),
          forceCodeSigning: !!identity,
          mac: {
            ...configuration.mac,
            ...(pair
              ? {
                  bundleVersion: old ? pair.previous : pair.target,
                  bundleShortVersion: old ? pair.previous : pair.target,
                }
              : {}),
            ...(identity ? { identity: identity.team } : {}),
            extraResources: [
              ...configuration.mac.extraResources,
              { from: audioDrop, to: 'native/AudioDrop.node' },
            ],
          },
          afterSign: ({ appOutDir }) =>
            stageSignedMacResources({
              appPath: join(appOutDir, `${configuration.productName}.app`),
              resourcesPath: resources,
              entitlementsPath: join(repository, configuration.mac.entitlements),
              ...(identity
                ? { sign: (app, entitlements) => sealApp(identity, app, entitlements, config) }
                : {}),
            }),
        },
      })
    if (pair) await bundle(true)
    await bundle()
    const appPath = join(repository, configuration.directories.output, 'mac-arm64/RedenCut.app')
    if (identity && !options.directory) {
      const prefix = join(repository, configuration.directories.output, `RedenCut-${version}-arm64`)
      await sealImage(identity, `${prefix}.dmg`)
      await rm(`${prefix}.zip`, { force: true })
      zipApp(appPath, `${prefix}.zip`)
    }
    await verifyMacDocumentType(appPath, config.identity)
    const packagedAudioDrop = join(appPath, 'Contents/Resources/native/AudioDrop.node')
    execFileSync('xcrun', ['lipo', packagedAudioDrop, '-verify_arch', 'arm64'])
    execFileSync('codesign', ['--verify', '--strict', packagedAudioDrop])
    execFileSync(
      join(appPath, 'Contents/MacOS/RedenCut'),
      [
        '-e',
        'if (typeof require(process.argv[1]).attach !== "function") process.exitCode = 1',
        packagedAudioDrop,
      ],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit' },
    )
    console.log('Packaged arm64 audio drop module verified and loaded.')
    const packagedRuntime = join(
      repository,
      configuration.directories.output,
      'mac-arm64/RedenCut.app/Contents/Resources/runtime',
    )
    const result = await checkRuntime(packagedRuntime)
    if (result.status !== 'ready') throw new Error(`Packaged runtime: ${result.message}`)
    if (options.buildRecord) await verifyBuildRecord({ recordPath: options.buildRecord })
    console.log(`Packaged runtime verified: ${result.runtimeId}`)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
