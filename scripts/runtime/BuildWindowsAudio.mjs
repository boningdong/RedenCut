import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { join, resolve } from 'node:path'
import { downloadRuntimeSource } from './DownloadRuntimeSource.mjs'
import { readRuntimeLock } from './RuntimeLock.mjs'

export function audioInputs({ sources, buildTools }) {
  const { ffmpeg, lame } = sources
  const { msys, make, diffutils, llvmMingw } = buildTools
  const inputs = { ffmpeg, lame, msys, make, diffutils, llvmMingw }
  for (const [name, pin] of Object.entries(inputs)) {
    if (
      !pin?.version ||
      !pin.archive ||
      !pin.url?.startsWith('https://') ||
      !/^[a-f0-9]{64}$/.test(pin.sha256)
    ) {
      throw new Error(`Missing Windows audio pin: ${name}`)
    }
  }
  return inputs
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

export async function buildWindowsAudio(projectRoot) {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('Audio component requires win32-x64')
  const inputs = audioInputs(await readRuntimeLock())
  const downloads = resolve(projectRoot, '.runtime', 'build-cache', 'downloads')
  const archives = {}
  for (const [name, pin] of Object.entries(inputs)) {
    archives[name] = await downloadRuntimeSource(pin, downloads)
    console.log(pin.archive, pin.sha256)
  }
  const build = join(projectRoot, '.runtime', 'build')
  await mkdir(build, { recursive: true })
  const root = await mkdtemp(join(build, 'audio-'))
  const destination = join(build, 'win32-x64-audio')
  try {
    const recipe = await readFile(new URL('./BuildWindowsAudio.sh', import.meta.url), 'utf8')
    await writeFile(join(root, 'build.sh'), recipe.replaceAll('\r\n', '\n'))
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
    await rename(output, destination)
    return destination
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}
