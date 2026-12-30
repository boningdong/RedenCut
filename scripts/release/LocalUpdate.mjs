import { execFileSync, spawnSync } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildMacAudioDrop } from '../BuildMacAudioDrop.mjs'
import { createBundleConfig } from '../PackageMac.mjs'
import { prepareApplicationBuild } from './PrepareApplicationBuild.mjs'
import { stageReleaseResources } from '../StageReleaseResources.mjs'
import { signLocalUpdate, zipApp } from './MacSigning.mjs'
import { localPair } from './NativePair.mjs'
import { updateManifest } from './ReleaseState.mjs'
import { stageSignedMacResources } from './StageSignedMacResources.mjs'

const root = resolve(import.meta.dirname, '../..')

export function localOptions(args, env) {
  if (env.CI || env.GITHUB_ACTIONS || env.REDENCUT_RELEASE_MODE || env.CSC_LINK || env.CSC_KEYCHAIN)
    throw new Error('Local update testing requires a local shell without CI or release credentials')
  if (args.length > 1 || (args.length && args[0] !== '--build-only'))
    throw new Error('Usage: npm run test:update:local -- [--build-only]')
  return { buildOnly: args.length === 1 }
}

export function developerIdentity(list) {
  const matches = [
    ...list.matchAll(/([A-F0-9]{40}) "Developer ID Application: .* \(([A-Z0-9]{10})\)"/g),
  ]
  if (matches.length !== 1)
    throw new Error(
      'Expected exactly one valid Developer ID Application identity in the login keychain',
    )
  return { id: matches[0][1], team: matches[0][2] }
}

async function buildKit() {
  const keychain = join(homedir(), 'Library/Keychains/login.keychain-db')
  const list = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning', keychain], {
    encoding: 'utf8',
  })
  const identity = { ...developerIdentity(list), keychain }
  process.env.CSC_KEYCHAIN = keychain
  const { build, Platform } = createRequire(import.meta.url)('electron-builder')
  const pair = localPair()
  const dist = join(root, 'dist-electron')
  await mkdir(dist, { recursive: true })
  const work = await mkdtemp(join(dist, '.local-build-'))
  try {
    const resources = join(work, 'resources')
    const audioDrop = join(work, 'native/AudioDrop.node')
    await prepareApplicationBuild()
    await buildMacAudioDrop(audioDrop)
    await stageReleaseResources(['--resources-dir', resources])
    async function bundle(previous) {
      const config = createBundleConfig({ pair, previous, identity, audioDrop })
      const output = join(work, previous ? 'previous' : 'target')
      config.directories.output = output
      config.electronDist = join(root, 'node_modules/electron/dist')
      config.mac.timestamp = 'none'
      config.afterSign = ({ appOutDir }) =>
        stageSignedMacResources({
          appPath: join(appOutDir, 'RedenCut.app'),
          resourcesPath: resources,
          entitlementsPath: join(root, config.mac.entitlements),
          sign: (app, entitlements) => signLocalUpdate(identity, app, entitlements, pair),
        })
      await build({
        projectDir: root,
        targets: Platform.MAC.createTarget('dir'),
        publish: 'never',
        config,
      })
      return join(output, 'mac-arm64/RedenCut.app')
    }
    const previous = await bundle(true)
    const target = await bundle(false)
    const kit = join(work, 'kit')
    const updates = join(kit, 'updates')
    await mkdir(updates, { recursive: true })
    await rename(previous, join(kit, 'RedenCut.app'))
    const zip = join(updates, `RedenCut-${pair.target}-arm64.zip`)
    zipApp(target, zip)
    await writeFile(join(updates, 'test-mac.yml'), await updateManifest(zip, pair.target))
    const launcher = join(kit, 'Start Update Server.command')
    await copyFile(join(import.meta.dirname, 'StartUpdateServer.command'), launcher)
    await chmod(launcher, 0o755)
    const destination = await mkdtemp(join(dist, 'local-update-'))
    await rename(kit, destination)
    return destination
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

async function main() {
  const { buildOnly } = localOptions(process.argv.slice(2), process.env)
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    throw new Error('Local update testing requires Apple Silicon macOS')
  const kit = await buildKit()
  console.log(`Local update kit: ${kit}`)
  if (buildOnly) return
  const server = spawnSync(join(kit, 'Start Update Server.command'), [], { stdio: 'inherit' })
  if (server.error) throw server.error
  process.exitCode = server.status ?? 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
