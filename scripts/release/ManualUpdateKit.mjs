import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { nativePair } from './NativePair.mjs'
import { verifyInventory } from './ReleaseState.mjs'

export async function stageManualKit(root, kit, env) {
  const pair = nativePair(env)
  const release = join(root, 'releases', `v${pair.target}`)
  const record = JSON.parse(await readFile(join(release, 'release.json'), 'utf8'))
  assert.equal(record.mode, 'update-test')
  assert.equal(record.version, pair.target)
  assert.equal(record.commit, env.GITHUB_SHA)
  assert.equal(record.filename, `RedenCut-${pair.target}-arm64.dmg`)
  await verifyInventory(release, record, record, true)

  const updates = join(kit, 'updates')
  await mkdir(updates, { recursive: true })
  const installer = `RedenCut-${pair.previous}-arm64.dmg`
  await copyFile(join(root, 'update-previous', installer), join(kit, installer))
  for (const name of ['test-mac.yml', `RedenCut-${pair.target}-arm64.zip`])
    await copyFile(join(release, name), join(updates, name))
  const launcher = join(kit, 'Start Update Server.command')
  await copyFile(join(import.meta.dirname, 'StartUpdateServer.command'), launcher)
  await chmod(launcher, 0o755)
  await copyFile(join(import.meta.dirname, 'ManualUpdateKit.md'), join(kit, 'README.md'))
}

export async function archiveManualKit(root, env) {
  const temporary = await mkdtemp(join(root, 'kit-'))
  try {
    const kit = join(temporary, 'manual-update-test')
    await stageManualKit(root, kit, env)
    // Actions archives reset file modes. Preserve the launcher's executable bit inside this ZIP.
    const archive = join(root, 'manual-update-test.zip')
    execFileSync('ditto', ['-c', '-k', '--norsrc', '--keepParent', kit, archive])
    return archive
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  await archiveManualKit(resolve('dist-electron'), process.env)
