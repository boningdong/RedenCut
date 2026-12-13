import { execFileSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { readFile, stat, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

export function gitOutput(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
}

export async function readReleaseState(root) {
  if (gitOutput(root, 'status', '--porcelain', '--untracked-files=all'))
    throw new Error('Release requires a clean working tree; commit or move pending changes first.')
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(version))
    throw new Error(
      'Unsupported release version; use major.minor.patch with an optional prerelease.',
    )
  if (lock.version !== version || lock.packages?.['']?.version !== version)
    throw new Error('The package version and lockfile versions must match.')
  return {
    version,
    tag: `v${version}`,
    prerelease: version.includes('-'),
    commit: gitOutput(root, 'rev-parse', 'HEAD'),
    filename: `RedenCut-${version}-arm64.dmg`,
  }
}

export async function artifactDigest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return { sha256: hash.digest('hex'), size: (await stat(path)).size }
}

export async function updateManifest(path, version) {
  const sha = createHash('sha512')
  for await (const chunk of createReadStream(path)) sha.update(chunk)
  const file = {
    url: `RedenCut-${version}-arm64.zip`,
    size: (await stat(path)).size,
    sha512: sha.digest('base64'),
  }
  // JSON is a YAML subset and can also be validated by the dependency-free publish job.
  return (
    JSON.stringify({ version, files: [file], path: file.url, sha512: file.sha512 }, null, 2) + '\n'
  )
}

export function updateNames(state, mode) {
  if (mode === 'standard') return []
  const channel = mode !== 'release' ? 'test' : state.prerelease ? 'prerelease' : 'latest'
  return [state.filename.replace(/\.dmg$/, '.zip'), `${channel}-mac.yml`]
}
export async function inventory(directory, state, mode) {
  const names = updateNames(state, mode)
  if (names.length) {
    const [zip, manifest] = names
    if (
      (await readFile(join(directory, manifest), 'utf8')) !==
      (await updateManifest(join(directory, zip), state.version))
    )
      throw new Error('Updater manifest does not match the final ZIP')
  }
  const files = []
  for (const filename of [state.filename, ...names])
    files.push({ filename, ...(await artifactDigest(join(directory, filename))) })
  return files
}
export function checksums(files) {
  return files.map((file) => `${file.sha256}  ${file.filename}\n`).join('')
}
export async function verifyInventory(directory, state, record, dryRun) {
  if (
    !['release', 'standard', 'signed', 'update-test'].includes(record.mode) ||
    (!dryRun && record.mode !== 'release')
  )
    throw new Error('Only formal signed releases can be uploaded')
  const files = await inventory(directory, state, record.mode)
  const expected = [
    ...files.map((file) => file.filename),
    'release.json',
    'release-notes.md',
    'SHA256SUMS.txt',
  ]
  if (
    (await readdir(directory)).some((name) => !expected.includes(name)) ||
    JSON.stringify(files) !== JSON.stringify(record.files) ||
    (await readFile(join(directory, 'SHA256SUMS.txt'), 'utf8')) !== checksums(files)
  )
    throw new Error('Unexpected release files or checksum mismatch')
  return files.map((file) => join(directory, file.filename))
}

export function assertReleaseTag(state, tag, commit) {
  if (tag !== state.tag) throw new Error(`Release tag must match ${state.tag}.`)
  if (commit !== state.commit) throw new Error('Release commit must match the checked-out source.')
}

export async function verifyReleaseArtifact(state, record, artifact) {
  for (const key of ['version', 'tag', 'commit', 'filename', 'prerelease']) {
    if (state[key] !== record[key]) throw new Error(`Prepared release ${key} no longer matches.`)
  }
  const actual = await artifactDigest(artifact)
  if (actual.sha256 !== record.sha256 || actual.size !== record.size)
    throw new Error('Prepared artifact checksum no longer matches; prepare the release again.')
}
