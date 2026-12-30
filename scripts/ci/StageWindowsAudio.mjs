import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { sha256File } from '../runtime/RuntimeIntegrity.mjs'
import { validateRuntimeManifest } from '../runtime/RuntimeManifest.mjs'
import runtime from '../../src/main/runtime/AppRuntimeLocator.ts'

// Keep the build component immutable and never overwrite a developer runtime.
const component = resolve('.runtime/build/win32-x64-audio')
const root = resolve('.runtime/ci-audio')
const bin = join(root, 'bin')
const inputs = JSON.parse(await readFile(join(component, 'inputs.json'), 'utf8'))
await mkdir(root)
await cp(join(component, 'bin'), bin, { recursive: true })
const files = []
for (const name of await readdir(bin)) {
  files.push({ path: `bin/${name}`, sha256: await sha256File(join(bin, name)) })
}
const manifest = validateRuntimeManifest({
  schemaVersion: 1,
  runtimeId: 'windows-ci-audio',
  platform: 'win32',
  arch: 'x64',
  executables: { ffmpeg: 'bin/ffmpeg.exe', ffprobe: 'bin/ffprobe.exe' },
  components: ['ffmpeg', 'lame'].map((name) => {
    const { version, license, url, sha256 } = inputs[name]
    return { name, version, license, sourceUrl: url, sourceSha256: sha256 }
  }),
  files,
})
await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2))
const locator = new runtime.AppRuntimeLocator({
  appPath: process.cwd(),
  resourcesPath: '',
  packaged: false,
  env: { REDENCUT_RUNTIME_ROOT: root },
})
console.log(locator.getFfmpegPath(), locator.getFfprobePath(), files)
