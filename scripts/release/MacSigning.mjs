import { execFileSync } from 'node:child_process'
import { open, writeFile, rm, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { sha256File } from '../runtime/RuntimeIntegrity.mjs'
import { validateRuntimeDirectory } from '../runtime/RuntimeVerifier.mjs'

const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit' })
const teamId = /^[A-Z0-9]{10}$/

export function verifyTeamSignature(app, team) {
  if (!teamId.test(team)) throw new Error('Invalid Apple team')
  // Without the leading "=", codesign interprets the requirement as a file path.
  const requirement = `=anchor apple generic and certificate leaf[subject.OU] = "${team}"`
  execFileSync('codesign', ['--verify', '--strict', '--deep', '-R', requirement, app], {
    timeout: 60000,
    stdio: 'pipe',
  })
}

export function signingIdentity(env) {
  const mode = env.REDENCUT_RELEASE_MODE ?? 'standard'
  if (mode === 'standard') return null
  if (
    !['release', 'signed', 'update-test'].includes(mode) ||
    !env.CSC_KEYCHAIN ||
    !/^[A-F0-9]{40}$/.test(env.REDENCUT_SIGNING_ID) ||
    !teamId.test(env.REDENCUT_TEAM)
  )
    throw new Error('Protected Developer ID signing identity required')
  return { mode, keychain: env.CSC_KEYCHAIN, id: env.REDENCUT_SIGNING_ID, team: env.REDENCUT_TEAM }
}

async function isMachO(path) {
  const file = await open(path, 'r')
  try {
    const header = Buffer.alloc(8)
    if ((await file.read(header)).bytesRead < 8) return false
    const magic = header.readUInt32BE()
    return (
      [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabf].includes(magic) ||
      (magic === 0xcafebabe && header.readUInt32BE(4) < 32)
    )
  } finally {
    await file.close()
  }
}
function sign(identity, path, entitlements) {
  run(
    'codesign',
    '--force',
    '--timestamp',
    '--keychain',
    identity.keychain,
    '--sign',
    identity.id,
    ...(path.endsWith('.dmg') ? [] : ['--options', 'runtime']),
    ...(entitlements ? ['--entitlements', entitlements] : []),
    path,
  )
}
export function zipApp(path, destination) {
  run('ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', path, destination)
}
async function notarize(identity, path) {
  const image = path.endsWith('.dmg')
  const submission = image ? path : `${path}.notary.zip`
  if (!image) zipApp(path, submission)
  try {
    const result = JSON.parse(
      execFileSync(
        'xcrun',
        [
          'notarytool',
          'submit',
          submission,
          '--keychain',
          identity.keychain,
          '--keychain-profile',
          'redencut',
          '--wait',
          '--output-format',
          'json',
        ],
        { encoding: 'utf8' },
      ),
    )
    console.log('Notarization', result.id, result.status)
    if (result.status !== 'Accepted') throw new Error('Apple notarization rejected the package')
  } finally {
    if (!image) await rm(submission, { force: true })
  }
  for (const command of ['staple', 'validate']) run('xcrun', 'stapler', command, path)
  run('codesign', '--verify', '--deep', '--strict', '--verbose=2', path)
  run(
    'spctl',
    '--assess',
    '--verbose=2',
    ...(image
      ? ['--type', 'open', '--context', 'context:primary-signature']
      : ['--type', 'execute']),
    path,
  )
}
export async function sealApp(identity, app, entitlements, config) {
  const resources = join(app, 'Contents/Resources')
  const runtime = join(resources, 'runtime')
  const manifest = await validateRuntimeDirectory(runtime)
  const signed = new Map()
  for (const file of manifest.files) {
    const path = await realpath(join(runtime, file.path))
    if (signed.has(path)) {
      file.sha256 = signed.get(path)
      continue
    }
    if (!(await isMachO(path))) continue
    sign(identity, path)
    file.sha256 = await sha256File(path)
    signed.set(path, file.sha256)
  }
  await writeFile(join(runtime, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  await validateRuntimeDirectory(runtime)
  sign(identity, join(resources, 'native/AudioDrop.node'))
  await writeFile(join(resources, 'app-update.yml'), JSON.stringify(config))
  sign(identity, app, entitlements)
  verifyTeamSignature(app, identity.team)
  await notarize(identity, app)
}
export async function sealImage(identity, path) {
  sign(identity, path)
  await notarize(identity, path)
}
