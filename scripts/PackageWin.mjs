#!/usr/bin/env node
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import configuration from '../electron-builder.config.cjs'
import { prepareApplicationBuild } from './release/PrepareApplicationBuild.mjs'
import { verifyWindowsResources } from './release/VerifyWindowsResources.mjs'
import { stageReleaseResources } from './StageReleaseResources.mjs'

const repository = dirname(dirname(fileURLToPath(import.meta.url)))
const { build, Platform, Arch } = createRequire(import.meta.url)('electron-builder')

export function windowsPlan(args, { platform, arch } = process) {
  if (platform !== 'win32' || arch !== 'x64')
    throw new Error('Packaging requires Windows x64 Node.')
  const seen = new Set()
  const staging = []
  for (let index = 0; index < args.length; index++) {
    const flag = args[index]
    if (seen.has(flag)) throw new Error(`Duplicate option: ${flag}`)
    seen.add(flag)
    if (flag === '--dir') continue
    const value = args[++index]
    if (!['--bundle', '--models-path'].includes(flag) || !value?.trim() || value.startsWith('--'))
      throw new Error('Usage: npm run package:win -- [--dir] [--bundle PATH] [--models-path PATH]')
    staging.push(flag, value)
  }
  return { target: seen.has('--dir') ? 'dir' : 'nsis', staging }
}

export function windowsBuildOptions(target, resources) {
  const config = structuredClone(configuration)
  config.directories.output = 'dist-electron/windows'
  config.win = {
    signExecutable: false,
    extraResources: [
      { from: resources, to: '.' },
      { from: 'src/assets/samples', to: 'samples', filter: ['*.flac'] },
    ],
  }
  config.nsis = { oneClick: true, perMachine: false, deleteAppDataOnUninstall: false }
  config.afterPack = ({ appOutDir }) =>
    verifyWindowsResources(
      resources,
      join(appOutDir, 'resources'),
      join(repository, 'src/assets/samples'),
    )
  return {
    projectDir: repository,
    targets: Platform.WINDOWS.createTarget(target, Arch.x64),
    publish: 'never',
    config,
  }
}

export async function packageWindows(
  plan,
  {
    root = join(repository, '.runtime'),
    stage = stageReleaseResources,
    compile = prepareApplicationBuild,
    bundle = build,
  } = {},
) {
  await mkdir(root, { recursive: true })
  const temporary = await mkdtemp(join(root, 'package-win-'))
  try {
    const resources = join(temporary, 'resources')
    await stage(['--resources-dir', resources, ...plan.staging])
    await compile()
    await bundle(windowsBuildOptions(plan.target, resources))
  } finally {
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const plan = windowsPlan(process.argv.slice(2))
  // Resource editing can still resolve a certificate for the builder cache key.
  for (const key of ['CSC_LINK', 'WIN_CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_KEY_PASSWORD'])
    delete process.env[key]
  process.env.ELECTRON_BUILDER_CACHE ??= join(repository, '.runtime/electron-builder-cache')
  process.env.ELECTRON_CACHE ??= join(repository, '.runtime/electron-cache')
  await packageWindows(plan)
}
