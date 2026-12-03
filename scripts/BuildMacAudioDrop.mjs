import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repository = dirname(dirname(fileURLToPath(import.meta.url)))

export async function buildMacAudioDrop(
  output = join(repository, '.runtime/native/AudioDrop.node'),
) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return
  const node = await realpath(process.execPath)
  const headers = process.env.REDENCUT_NODE_INCLUDE ?? resolve(dirname(node), '../include/node')
  await access(join(headers, 'node_api.h')).catch(() => {
    throw new Error(
      'Node-API headers are missing. Set REDENCUT_NODE_INCLUDE to the Node 24 include/node directory.',
    )
  })
  await mkdir(dirname(output), { recursive: true })
  const scratch = await mkdtemp(join(dirname(output), 'audio-drop-'))
  const binary = join(scratch, 'AudioDrop.node')
  try {
    execFileSync(
      'xcrun',
      [
        'clang++',
        '-std=c++17',
        '-arch',
        'arm64',
        '-mmacosx-version-min=12.0',
        '-fobjc-arc',
        '-bundle',
        '-undefined',
        'dynamic_lookup',
        '-DNAPI_VERSION=8',
        '-I',
        headers,
        join(repository, 'src/main/audio/import/native/AudioDrop.mm'),
        '-framework',
        'AppKit',
        '-o',
        binary,
      ],
      { stdio: 'inherit' },
    )
    execFileSync('codesign', ['--force', '--sign', '-', binary], { stdio: 'inherit' })
    await rename(binary, output)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
