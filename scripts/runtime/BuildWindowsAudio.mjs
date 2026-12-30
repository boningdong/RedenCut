import { execFileSync } from 'node:child_process'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import assert from 'node:assert/strict'
import { sha256File } from './RuntimeIntegrity.mjs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { validateWindowsInputs, downloadWindowsInputs } from './WindowsBuildInputs.mjs'
import { readRuntimeLock } from './RuntimeLock.mjs'

export function audioInputs({ sources, buildTools }) {
  const { ffmpeg, lame } = sources
  const { msys, make, diffutils, llvmMingw } = buildTools
  const inputs = { ffmpeg, lame, msys, make, diffutils, llvmMingw }
  return validateWindowsInputs('audio', inputs)
}

function compile(root, archives, inputs) {
  const { SystemRoot } = process.env
  const system = join(SystemRoot, 'System32')
  const msys = join(root, 'msys64')
  const compiler = join(root, inputs.llvmMingw.archive.slice(0, -4), 'bin')
  const env = {
    SystemRoot,
    TEMP: root,
    TMP: root,
    HOME: root,
    MSYSTEM: 'MINGW64',
    PATH: [compiler, join(msys, 'usr', 'bin'), system].join(';'),
  }
  const run = (exe, args) => execFileSync(exe, args, { cwd: root, env, stdio: 'inherit' })
  for (const [name, archive] of Object.entries(archives)) {
    const destination = ['make', 'diffutils'].includes(name) ? msys : root
    const members = name === 'msys' ? ['msys64/usr/bin', 'msys64/etc/fstab', 'msys64/tmp'] : []
    run(join(system, 'tar.exe'), ['-xf', archive, '-C', destination, ...members])
  }
  run(join(msys, 'usr', 'bin', 'bash.exe'), [
    '--noprofile',
    '--norc',
    'build.sh',
    inputs.lame.sourceDirectory,
    inputs.ffmpeg.sourceDirectory,
    String(Math.min(4, availableParallelism())),
  ])
}

export async function audioInventory(root) {
  const files = {}
  for (const path of await readdir(root, { recursive: true, withFileTypes: true })) {
    const file = join(path.parentPath, path.name)
    if (path.isDirectory() || file === join(root, 'inventory.json')) continue
    assert(path.isFile(), file)
    files[file.slice(root.length + 1).replaceAll('\\', '/')] = await sha256File(file)
  }
  return files
}

export async function verifyAudioInputs(root, lock) {
  const json = async (name) => JSON.parse(await readFile(join(root, name), 'utf8'))
  assert.deepEqual(await json('inputs.json'), audioInputs(lock))
  assert.equal(await readFile(join(root, 'build.sh'), 'utf8'), await audioRecipe())
  const expected = await json('inventory.json')
  assert.deepEqual(await audioInventory(root), expected, 'Rebuild Windows audio: files changed')
  for (const name of ['sdk/include/libavcodec/avcodec.h', 'sdk/lib/libavcodec.dll.a']) {
    assert(expected[name], `Missing Windows audio development file: ${name}`)
  }
}

async function audioRecipe() {
  return (await readFile(new URL('./BuildWindowsAudio.sh', import.meta.url), 'utf8')).replaceAll(
    '\r\n',
    '\n',
  )
}

export async function buildWindowsAudio(projectRoot) {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('Audio component requires win32-x64')
  const inputs = audioInputs(await readRuntimeLock())
  const archives = await downloadWindowsInputs(projectRoot, inputs)
  const build = join(projectRoot, '.runtime', 'build')
  await mkdir(build, { recursive: true })
  const root = await mkdtemp(join(build, 'audio-'))
  const destination = join(build, 'win32-x64-audio')
  try {
    await writeFile(join(root, 'build.sh'), await audioRecipe())
    compile(root, archives, inputs)
    const output = join(root, 'output')
    await writeFile(join(output, 'inputs.json'), JSON.stringify(inputs, null, 2))
    await copyFile(join(root, 'build.sh'), join(output, 'build.sh'))
    await copyFile(
      join(root, inputs.lame.sourceDirectory, 'LICENSE'),
      join(output, 'LAME-LICENSE.txt'),
    )
    await copyFile(
      join(root, inputs.lame.sourceDirectory, 'COPYING'),
      join(output, 'LAME-COPYING.txt'),
    )
    await copyFile(
      join(root, inputs.ffmpeg.sourceDirectory, 'COPYING.LGPLv2.1'),
      join(output, 'FFmpeg-COPYING.txt'),
    )
    await copyFile(
      join(root, inputs.ffmpeg.sourceDirectory, 'LICENSE.md'),
      join(output, 'FFmpeg-LICENSE.md'),
    )
    await writeFile(
      join(output, 'inventory.json'),
      JSON.stringify(await audioInventory(output), null, 2),
    )
    await rename(output, destination)
    return destination
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}
