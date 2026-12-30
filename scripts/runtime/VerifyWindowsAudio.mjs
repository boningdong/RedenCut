import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const component = resolve('.runtime/build/win32-x64-audio')
const temporary = await mkdtemp(resolve('.runtime/build/Audio 测试-'))
const bin = join(temporary, 'bin')
const env = { SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32') }

function run(tool, args) {
  return execFileSync(join(bin, `${tool}.exe`), args, { cwd: temporary, env, timeout: 30000 })
}

function verifyCodec(extension, encoder, codec) {
  const file = join(temporary, `tone.${extension}`)
  run('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000:duration=1',
    '-c:a',
    encoder,
    file,
  ])
  const { streams } = JSON.parse(
    run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_name,channels,sample_rate,duration',
      '-of',
      'json',
      file,
    ]),
  )
  assert.equal(streams.length, 1)
  const [stream] = streams
  assert.equal(stream.codec_name, codec)
  assert.equal(stream.channels, 1)
  assert.equal(stream.sample_rate, '48000')
  assert.ok(Math.abs(Number(stream.duration) - 1) < 0.06)
  const pcm = run('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-'])
  assert.ok(Math.abs(pcm.length / 2 - 48000) < 2880)
  let peak = 0
  for (let offset = 0; offset < pcm.length; offset += 2) {
    peak = Math.max(peak, Math.abs(pcm.readInt16LE(offset)))
  }
  assert.ok(peak > 1000)
  console.log(JSON.stringify({ ...stream, samples: pcm.length / 2, peak }))
}

try {
  await cp(join(component, 'bin'), bin, { recursive: true })
  console.log(bin, await readdir(bin))
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const version = run(tool, ['-version']).toString()
    console.log(version)
    for (const flag of [
      '--enable-shared',
      '--enable-libmp3lame',
      '--disable-gpl',
      '--disable-nonfree',
      '--disable-version3',
    ]) {
      assert.ok(version.includes(flag), flag)
    }
  }
  verifyCodec('wav', 'pcm_s16le', 'pcm_s16le')
  verifyCodec('mp3', 'libmp3lame', 'mp3')
  verifyCodec('m4a', 'aac', 'aac')
} finally {
  await rm(temporary, { recursive: true, force: true })
}
