import { mkdir, mkdtemp, readFile, stat, writeFile, rm, readdir } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import { execFile, spawn } from 'child_process'
import { createWriteStream, renameSync } from 'fs'
import { promisify } from 'util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createEmptyProject,
  type AudioSourceId,
  type ProjectRelativePath,
} from '../../../shared/ProjectTypes'
import type { ExportJobId } from '../../../shared/ipc.types'
import { getFfmpegPath } from '../../runtime/AppRuntimeLocator'
import {
  FfmpegAudioSourceCacheBuilder,
  type CacheBuildRequest,
} from './FfmpegAudioSourceCacheBuilder'
import { probeAudio } from './probeAudio'
import { fingerprintAudioFile } from './audioFingerprint'
import { WorkspaceController } from '../../project/WorkspaceController'
import { ExportCoordinator } from '../export/ExportCoordinator'
import { AudioSourceCacheStore } from '../cache/AudioSourceCacheStore'
import { AudioSourceCacheManifestSchema } from '../cache/cacheManifest'

const SOURCE_ID = '550e8400-e29b-41d4-a716-446655440000' as AudioSourceId
const execFileAsync = promisify(execFile)
const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

function monoWav(frameCount: number): Buffer {
  const buffer = Buffer.alloc(44 + frameCount * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(48_000, 24)
  buffer.writeUInt32LE(96_000, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(frameCount * 2, 40)
  for (let frame = 0; frame < frameCount; frame++)
    buffer.writeInt16LE(frame % 2 ? 16_000 : -16_000, 44 + frame * 2)
  return buffer
}

describe('FfmpegAudioSourceCacheBuilder', () => {
  it('repairs corrupt PCM before export and publishes only repairs that pass post-decode checks', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'redencut-render-cache-'))
    roots.push(parent)
    const root = join(parent, 'episode.redencut')
    const relativePath = `media/${SOURCE_ID}/source.wav` as ProjectRelativePath
    const original = join(root, relativePath)
    await mkdir(join(root, 'media', SOURCE_ID), { recursive: true })
    const originalBytes = monoWav(4800)
    await writeFile(original, originalBytes)
    const base = createEmptyProject()
    const project = {
      ...base,
      export: { ...base.export, format: 'wav' as const },
      audioSources: [
        {
          id: SOURCE_ID,
          displayName: 'source.wav',
          location: { mode: 'copy' as const, path: relativePath },
          fingerprint: await fingerprintAudioFile(original),
          metadata: await probeAudio(original),
        },
      ],
      tracks: [
        {
          id: 'track',
          name: 'Track',
          volume: 1,
          muted: false,
          solo: false,
          color: '#fff',
          effects: [],
          clips: [
            {
              id: 'clip',
              trackId: 'track',
              audioSourceId: SOURCE_ID,
              sourceStart: 0,
              sourceEnd: 0.1,
              outputStart: 0,
              gain: 1,
              muted: false,
              effects: [],
            },
          ],
        },
      ],
    }
    await writeFile(join(root, 'project.json'), JSON.stringify(project))
    const pcm = join(root, 'cache', SOURCE_ID, 'audio.f32le')
    let builds = 0
    let afterDecode: ((request: CacheBuildRequest) => Promise<void>) | undefined
    let cancelAtCommit: AbortController | undefined
    let failInstall = false
    class GatedBuilder extends FfmpegAudioSourceCacheBuilder {
      override build(
        request: CacheBuildRequest,
        signal: AbortSignal,
        report?: (fraction: number) => void,
      ) {
        builds++
        let guards = 0
        return super.build(
          {
            ...request,
            async verifyBeforePublish() {
              await afterDecode?.(request)
              await request.verifyBeforePublish?.()
            },
            assertCanPublish() {
              if (++guards === 2) cancelAtCommit?.abort()
              request.assertCanPublish?.()
            },
          },
          signal,
          report,
        )
      }
    }
    const controller = new WorkspaceController(
      new GatedBuilder({
        spawn,
        createWriteStream,
        rename(from, to) {
          if (failInstall && basename(from.toString()) === 'cache')
            throw Object.assign(new Error('Could not install staged cache'), { code: 'EIO' })
          renameSync(from, to)
        },
      }),
    )
    await controller.initialize(parent)
    const session = await controller.open(root)
    const resolvePcm = controller.captureRenderPcmResolver(session)
    expect(builds).toBe(1)

    await stat(pcm)
    const corrupt = await readFile(pcm)
    corrupt.writeFloatLE(0.5, 0)
    await writeFile(pcm, corrupt)
    const output = join(parent, 'export.wav')
    const exportJob = new ExportCoordinator().start({
      identity: { ...session, jobId: 'repair-export' as ExportJobId, senderId: 1 },
      project: controller.workspace.project,
      resolvePcm,
      selectDestination: async () => output,
      revalidate: () => controller.assertCurrent(session),
      onProgress: () => {},
    })
    await expect(exportJob.settled).resolves.toMatchObject({ value: true })
    const { stdout } = await execFileAsync(
      getFfmpegPath(),
      ['-v', 'error', '-i', output, '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'],
      { encoding: 'buffer' },
    )
    expect(stdout.readInt16LE(0)).toBe(-16_000)
    expect(builds).toBe(2)

    await writeFile(pcm, corrupt)
    afterDecode = async (request) => {
      expect((await readFile(pcm)).readFloatLE(0)).toBe(0.5)
      expect(
        (await readFile(join(request.stagingRoot, 'cache', 'audio.f32le'))).readFloatLE(0),
      ).toBeLessThan(0)
      const changed = Buffer.from(originalBytes)
      changed.writeInt16LE(8_000, 44)
      await writeFile(original, changed)
    }
    const signal = new AbortController().signal
    await expect(resolvePcm(SOURCE_ID, signal)).rejects.toThrow(
      'Original audio changed since import',
    )
    expect(await readdir(join(root, '.staging'))).toEqual([])
    expect((await readFile(pcm)).readFloatLE(0)).toBe(0.5)
    await writeFile(original, originalBytes)

    const abort = new AbortController()
    afterDecode = async () => abort.abort()
    await expect(resolvePcm(SOURCE_ID, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(await readdir(join(root, '.staging'))).toEqual([])
    expect((await readFile(pcm)).readFloatLE(0)).toBe(0.5)

    afterDecode = undefined
    const results = await Promise.all([
      resolvePcm(SOURCE_ID, signal),
      resolvePcm(SOURCE_ID, signal),
    ])
    expect(results[0]).toEqual(results[1])
    expect(builds).toBe(5)
    expect((await readFile(pcm)).readFloatLE(0)).toBeLessThan(0)
    expect(await readdir(join(root, '.staging'))).toEqual([])

    const manifestPath = join(root, 'cache', SOURCE_ID, 'manifest.json')
    const legacy = AudioSourceCacheManifestSchema.parse(
      JSON.parse(await readFile(manifestPath, 'utf8')),
    )
    delete legacy.pcm.sha256
    await writeFile(manifestPath, JSON.stringify(legacy))
    const files = [legacy.pcm.file, ...legacy.waveform.levels.map((level) => level.file)]
    const previousBytes = await Promise.all(files.map((file) => readFile(join(root, file))))
    const cache = new AudioSourceCacheStore(root)
    const source = project.audioSources[0]
    cancelAtCommit = new AbortController()
    await expect(resolvePcm(SOURCE_ID, cancelAtCommit.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    cancelAtCommit = undefined
    expect(await cache.validate(source)).toEqual(legacy)
    expect(await Promise.all(files.map((file) => readFile(join(root, file))))).toEqual(
      previousBytes,
    )
    expect(await readdir(join(root, '.staging'))).toEqual([])

    failInstall = true
    await expect(resolvePcm(SOURCE_ID, signal)).rejects.toThrow('Could not install staged cache')
    expect(await cache.validate(source)).toEqual(legacy)
    expect(await Promise.all(files.map((file) => readFile(join(root, file))))).toEqual(
      previousBytes,
    )
    expect(await readdir(join(root, '.staging'))).toEqual([])

    failInstall = false
    const retries = await Promise.all([
      resolvePcm(SOURCE_ID, signal),
      resolvePcm(SOURCE_ID, signal),
    ])
    expect(retries[0]).toEqual(retries[1])
    expect(builds).toBe(8)
    expect(await cache.validateForRender(source, signal)).not.toBeNull()
    expect(await readdir(join(root, '.staging'))).toEqual([])
  }, 30_000)

  it('publishes PCM, all waveform levels, and the manifest last', async () => {
    const root = await mkdtemp(join(tmpdir(), 'redencut-builder-'))
    roots.push(root)
    const sourcePath = join(root, 'source.wav')
    await writeFile(sourcePath, monoWav(5000))
    const manifest = await new FfmpegAudioSourceCacheBuilder().build(
      {
        projectRoot: root,
        stagingRoot: join(root, '.staging', 'source'),
        sourcePath,
        audioSourceId: SOURCE_ID,
        sourceSha256: 'a'.repeat(64),
        metadata: {
          durationSeconds: 5000 / 48_000,
          sampleRate: 48_000,
          channels: 1,
          codec: 'pcm_s16le',
          bitrateKbps: 768,
        },
        processingSampleRate: 48_000,
      },
      new AbortController().signal,
    )
    expect((await stat(join(root, manifest.pcm.file))).size).toBe(manifest.pcm.byteLength)
    expect(manifest.waveform.levels.map((level) => level.bucketCount)).toEqual([20, 2, 1])
    expect(
      JSON.parse(await readFile(join(root, 'cache', SOURCE_ID, 'manifest.json'), 'utf8')),
    ).toEqual(manifest)
  })

  it('decodes non-silent PCM near the end of an MP3 larger than the retired 256 KiB index window', async () => {
    const root = await mkdtemp(join(tmpdir(), 'redencut-builder-mp3-'))
    roots.push(root)
    const sourcePath = join(root, 'long.mp3')
    await execFileAsync(getFfmpegPath(), [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=997:sample_rate=48000',
      '-t',
      '30',
      '-b:a',
      '192k',
      sourcePath,
    ])
    expect((await stat(sourcePath)).size).toBeGreaterThan(256 * 1024)
    const manifest = await new FfmpegAudioSourceCacheBuilder().build(
      {
        projectRoot: root,
        stagingRoot: join(root, '.staging', 'long'),
        sourcePath,
        audioSourceId: SOURCE_ID,
        sourceSha256: 'b'.repeat(64),
        metadata: {
          durationSeconds: 30,
          sampleRate: 48_000,
          channels: 1,
          codec: 'mp3',
          bitrateKbps: 192,
        },
        processingSampleRate: 48_000,
      },
      new AbortController().signal,
    )
    const pcm = await readFile(join(root, manifest.pcm.file))
    const tail = pcm.subarray(Math.max(0, pcm.byteLength - 4096))
    const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
    let maximum = 0
    for (let offset = 0; offset < tail.byteLength; offset += 4)
      maximum = Math.max(maximum, Math.abs(view.getFloat32(offset, true)))
    expect(maximum).toBeGreaterThan(0.01)
  }, 20_000)
})
