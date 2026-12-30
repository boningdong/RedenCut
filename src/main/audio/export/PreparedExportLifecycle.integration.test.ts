import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, vi } from 'vitest'
import {
  createEmptyProject,
  type AudioSourceId,
  type ProjectRelativePath,
} from '../../../shared/ProjectTypes'
import { NORMALIZE_DEFAULTS } from '../../../shared/TrackEffects'
import { buildAudioRenderPlan } from '../../../shared/audio/AudioRenderPlanBuilder'
import type { ExportJobId } from '../../../shared/ipc.types'
import { WorkspaceController } from '../../project/WorkspaceController'
import { ProjectTransitionCoordinator } from '../../project/ProjectTransitionCoordinator'
import { SessionJobRegistry } from '../../project/SessionJobRegistry'
import { getFfmpegPath } from '../../runtime/AppRuntimeLocator'
import { FilePcmSource } from '../cache/FilePcmSource'
import { PreparedAudioPool } from '../effects/PreparedAudioPool'
import { fingerprintAudioFile } from '../import/audioFingerprint'
import { probeAudio } from '../import/probeAudio'
import { ExportCoordinator } from './ExportCoordinator'

it('cancels during real Auto Level preparation, retries, preserves another lease, and settles on workspace replacement', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'redencut-a3-'))
  // Isolate the directory count from other workers preparing tracks in parallel.
  vi.stubEnv(process.platform === 'win32' ? 'TEMP' : 'TMPDIR', parent)
  const pool = new PreparedAudioPool()
  const gate = new AbortController()
  const settled: Promise<unknown>[] = []
  try {
    expect(tmpdir()).toBe(parent)
    const sourceId = '00000000-0000-4000-8000-000000000001' as AudioSourceId
    const home = join(parent, 'old.redencut')
    const relativePath = `media/${sourceId}/level.wav` as ProjectRelativePath
    const original = join(home, relativePath)
    await mkdir(join(home, 'media', sourceId), { recursive: true })
    await promisify(execFile)(getFfmpegPath(), [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='if(lt(t,3),0.03,0.21)*sin(2*PI*440*t)':s=48000:d=6",
      original,
    ])
    const base = createEmptyProject()
    const project = {
      ...base,
      export: { ...base.export, format: 'wav' as const },
      audioSources: [
        {
          id: sourceId,
          displayName: 'level.wav',
          location: { mode: 'copy' as const, path: relativePath },
          fingerprint: await fingerprintAudioFile(original),
          metadata: await probeAudio(original),
        },
      ],
      tracks: [
        {
          id: 'level',
          name: 'Level',
          volume: 1,
          muted: false,
          solo: false,
          color: '#fff',
          effects: [
            {
              id: 'auto-level',
              type: 'normalize' as const,
              enabled: true,
              params: NORMALIZE_DEFAULTS,
            },
          ],
          clips: [
            {
              id: 'clip',
              trackId: 'level',
              audioSourceId: sourceId,
              sourceStart: 0,
              sourceEnd: 6,
              outputStart: 0,
              muted: false,
              gain: 1,
              effects: [],
            },
          ],
        },
      ],
    }
    await writeFile(join(home, 'project.json'), JSON.stringify(project))
    const next = join(parent, 'next.redencut')
    await mkdir(next)
    await writeFile(join(next, 'project.json'), JSON.stringify(base))
    const controller = new WorkspaceController()
    await controller.initialize(parent)
    const session = await controller.open(home)
    const resolvePcm = controller.captureRenderPcmResolver(session)
    const editedPlan = buildAudioRenderPlan(project.tracks, 'edited')
    const playback = pool.acquire(editedPlan, 'edited', project.audioSources, resolvePcm)
    const waveform = pool.acquire(editedPlan, 'edited', project.audioSources, resolvePcm)
    const descriptor = await playback.result
    expect(await waveform.result).toEqual(descriptor)
    const survivor = await waveform.waveform(descriptor.handle, 4800, 9600, 16)
    expect(survivor.peak).toBeGreaterThan(0)

    const effectsDirectories = async () =>
      (await readdir(tmpdir())).filter((name) => name.startsWith('redencut-effects-')).sort()
    const existing = await effectsDirectories()
    const originalRead = FilePcmSource.prototype.readFrames
    let hold = true
    let entered = 0
    const reader = vi
      .spyOn(FilePcmSource.prototype, 'readFrames')
      .mockImplementation(async function (this: FilePcmSource, start, count, signal) {
        if (!hold || start !== 4096) return originalRead.call(this, start, count, signal)
        entered++
        const cancellation = AbortSignal.any([signal, gate.signal])
        cancellation.throwIfAborted()
        return await new Promise((_, reject) => {
          cancellation.addEventListener('abort', () => reject(cancellation.reason), { once: true })
        })
      })
    try {
      const exports = new ExportCoordinator()
      const jobs = new SessionJobRegistry()
      const output = join(parent, 'mix.wav')
      jobs.register({ ...session, jobId: 'preview', kind: 'effects', senderId: 1 }, () => ({
        cancel: () => pool.dispose(),
        settled: Promise.resolve(),
      }))
      function exportTo(jobId: string, destination: string) {
        const identity = { ...session, jobId: jobId as ExportJobId, senderId: 1 }
        let job!: ReturnType<ExportCoordinator['start']>
        const unregister = jobs.register({ ...identity, kind: 'export' }, () => {
          job = exports.start({
            identity,
            project,
            resolvePcm,
            selectDestination: async () => destination,
            revalidate: () => controller.assertCurrent(session),
            onProgress: () => {},
          })
          return {
            cancel: async () => {
              await job.requestCancel()
            },
            settled: job.settled,
          }
        })
        settled.push(job.settled.then(unregister, unregister))
        return job
      }
      const cancelled = exportTo('cancel-me', output)
      await vi.waitFor(() => expect(entered).toBe(1))
      const during = (await effectsDirectories()).filter((name) => !existing.includes(name))
      expect(during).toHaveLength(1)
      const activePath = join(tmpdir(), during[0])
      const [dry] = await readdir(activePath)
      expect(dry).toMatch(/\.dry$/)
      expect((await stat(join(activePath, dry))).size).toBe(4096 * 4)
      await expect(cancelled.requestCancel()).resolves.toBe('cancelled')
      await expect(cancelled.settled).rejects.toMatchObject({ name: 'AbortError' })
      await expect(stat(activePath)).rejects.toMatchObject({ code: 'ENOENT' })
      expect((await readdir(parent)).filter((name) => name.includes('mix'))).toEqual([])

      await playback.release()
      expect(await waveform.waveform(descriptor.handle, 4800, 9600, 16)).toEqual(survivor)
      hold = false
      await expect(exportTo('retry', output).settled).resolves.toMatchObject({ value: true })
      expect((await stat(output)).size).toBeGreaterThan(500_000)
      expect(await waveform.waveform(descriptor.handle, 4800, 9600, 16)).toEqual(survivor)

      hold = true
      const replacedOutput = join(parent, 'obsolete.wav')
      const replaced = exportTo('during-open', replacedOutput)
      await vi.waitFor(() => expect(entered).toBe(2))
      const transition = new ProjectTransitionCoordinator({
        controller,
        jobs,
        barrier: { wait: async () => {} },
        chooseDirtyAction: async () => 'discard',
        chooseSaveDestination: async () => null,
        chooseOpenDestination: async () => next,
      })
      await transition.openPath(
        {
          id: 1,
          isDestroyed: () => false,
          send: () => {},
          once: () => {},
          removeListener: () => {},
        },
        { ...session, operationId: 'replacement', isDirty: false },
        next,
      )
      expect(controller.workspace.root).toBe(next)
      await expect(replaced.settled).rejects.toMatchObject({ name: 'AbortError' })
      expect((await readdir(parent)).filter((name) => name.includes('obsolete'))).toEqual([])
      expect(() => waveform.progress()).toThrow('Preparation lease released')
      expect((await effectsDirectories()).filter((name) => !existing.includes(name))).toEqual([])
    } finally {
      reader.mockRestore()
    }
  } finally {
    gate.abort()
    await Promise.allSettled([...settled, pool.dispose()])
    vi.unstubAllEnvs()
    await rm(parent, { force: true, recursive: true })
  }
}, 20_000)
