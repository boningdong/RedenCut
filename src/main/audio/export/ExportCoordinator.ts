import { collectHelperLogs } from '../../processes/HelperLogCollector'
import { runtimeEnvironment } from '../../runtime/RuntimeEnvironment'
import { spawn } from 'child_process'
import { buildAudioRenderPlan } from '../../../shared/audio/AudioRenderPlanBuilder'
import { randomUUID } from 'crypto'
import type { EventEmitter } from 'events'
import { Readable, type Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { link, rename, rm, stat } from 'fs/promises'
import { basename, dirname, extname, join } from 'path'
import type {
  ExportCancellationResult,
  ExportJobId,
  RenderProgressEvent,
  SessionJobResult,
} from '../../../shared/ipc.types'
import type { AudioSourceId, ProjectFile } from '../../../shared/ProjectTypes'
import type { AudioRenderPlan } from '../../../shared/audio/AudioRenderPlan'
import type { SessionPrecondition } from '../../../shared/session.types'
import {
  discardCleanupWarnings,
  recordCleanupWarning,
  type CleanupWarningSink,
} from '../../project/CleanupWarningSink'
import { getFfmpegPath } from '../../runtime/AppRuntimeLocator'
import { buildStreamingRenderArgs } from '../Renderer'
import { prepareAutoLevelExport } from './PreparedExport'
import { createPcmRenderStream, withRenderSources } from '../PcmRenderStream'
import type { ChannelLayout } from '../PcmChannelLayout'
import type { FilePcmDescriptor, RenderPcmResolver } from '../cache/FilePcmSource'

export interface ExportChild extends EventEmitter {
  stdin: Writable | null
  stderr: NodeJS.ReadableStream | null
  kill(signal?: NodeJS.Signals | number): boolean
}

interface ExportIdentity extends SessionPrecondition {
  jobId: ExportJobId
  senderId: number
}

export interface ExportExecution {
  settled: Promise<SessionJobResult<boolean, ExportJobId>>
  requestCancel(): Promise<ExportCancellationResult>
}

interface ExportStartRequest {
  identity: ExportIdentity
  project: ProjectFile
  selectDestination: () => Promise<string | null>
  resolvePcm: RenderPcmResolver
  revalidate: () => void
  onProgress: (progress: RenderProgressEvent) => void
}

interface ExportCoordinatorDependencies {
  spawn: (command: string, arguments_: string[]) => ExportChild
  createId: () => string
  ffmpegPath: () => string
  rename: (source: string, destination: string) => Promise<void>
  remove: (path: string) => Promise<void>
  publishNoClobber: (
    source: string,
    destination: string,
  ) => Promise<{ sourceRemoved: boolean; cleanupError?: unknown }>
  stat: typeof stat
  cleanupWarningSink: CleanupWarningSink
}

type ExportState = 'selecting' | 'rendering' | 'publishing' | 'committed' | 'cancelled' | 'failed'

interface ActiveExport {
  identity: ExportIdentity
  controller: AbortController
  state: ExportState
  settled: Promise<SessionJobResult<boolean, ExportJobId>>
}

export class ExportCoordinator {
  private readonly activeBySender = new Map<number, ActiveExport>()

  constructor(dependencies: Partial<ExportCoordinatorDependencies> = {}) {
    const remove = dependencies.remove ?? ((path: string) => rm(path, { force: true }))
    this.dependencies = {
      spawn: (command, arguments_) =>
        spawn(command, arguments_, {
          stdio: ['pipe', 'ignore', 'pipe'],
          env: runtimeEnvironment(process.env),
        }) as ExportChild,
      createId: randomUUID,
      ffmpegPath: getFfmpegPath,
      rename,
      remove,
      publishNoClobber: (source, destination) =>
        atomicPublishNoClobber(source, destination, link, remove),
      stat,
      cleanupWarningSink: discardCleanupWarnings,
      ...dependencies,
    }
  }

  private readonly dependencies: ExportCoordinatorDependencies

  start(request: ExportStartRequest): ExportExecution {
    const { identity } = request
    if (this.activeBySender.has(identity.senderId))
      throw new Error('Another export is already active for this window')
    const controller = new AbortController()
    const active: ActiveExport = {
      identity,
      controller,
      state: 'selecting' as ExportState,
      settled: undefined as unknown as Promise<SessionJobResult<boolean, ExportJobId>>,
    }
    this.activeBySender.set(identity.senderId, active)
    active.settled = this.run(active, request)
    return {
      settled: active.settled,
      requestCancel: async () => {
        if (active.state === 'committed') return 'commit-won'
        active.controller.abort()
        try {
          await active.settled
        } catch {
          // The registry observes non-cancellation failures through settled.
        }
        return isCommitted(active) ? 'commit-won' : 'cancelled'
      },
    }
  }

  private async run(
    active: ActiveExport,
    request: ExportStartRequest,
  ): Promise<SessionJobResult<boolean, ExportJobId>> {
    const { identity, controller } = active
    let temporaryOutput: string | null = null
    let backupOutput: string | null = null
    let temporaryOwned = false
    let backupOwned = false
    let failure: unknown = null
    let result: SessionJobResult<boolean, ExportJobId> | null = null
    try {
      try {
        const destination = await request.selectDestination()
        if (!destination) {
          result = { ...envelope(identity), value: false }
          return result
        }
        throwIfAborted(controller.signal)
        const artifactId = this.dependencies.createId()
        temporaryOutput = siblingArtifact(destination, 'export', artifactId)
        backupOutput = siblingArtifact(destination, 'backup', artifactId)
        temporaryOwned = true
        active.state = 'rendering'
        const plan = buildAudioRenderPlan(request.project.tracks, 'edited')
        if (plan.durationFrames <= 0) throw new Error('No retained timeline to export')
        const output = temporaryOutput
        await renderExportInput(plan, request, controller.signal, async (layout, input) => {
          throwIfAborted(controller.signal)
          const child = this.dependencies.spawn(
            this.dependencies.ffmpegPath(),
            buildStreamingRenderArgs(
              request.project.export?.format ?? 'mp3',
              layout,
              plan.sampleRate,
              output,
            ),
          )
          await waitForSuccessfulClose(
            child,
            input,
            controller.signal,
            plan,
            identity,
            request.onProgress,
          )
        })
        throwIfAborted(controller.signal)
        const destinationVersion = await pathStat(this.dependencies.stat, destination)
        throwIfAborted(controller.signal)
        request.revalidate()
        active.state = 'publishing'
        if (destinationVersion) {
          await this.dependencies.rename(destination, backupOutput)
          backupOwned = true
          const backupVersion = await this.dependencies.stat(backupOutput)
          if (!sameFileVersion(destinationVersion, backupVersion)) {
            const replacementError = new Error('Export destination changed during publication')
            try {
              const rollback = await this.dependencies.publishNoClobber(backupOutput, destination)
              backupOwned = !rollback.sourceRemoved
              if (rollback.cleanupError) {
                await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
                  path: backupOutput,
                  operation: 'export-publication',
                  kind: 'destination-backup',
                  cause: rollback.cleanupError,
                })
                backupOwned = false
              }
            } catch (rollbackError) {
              await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
                path: backupOutput,
                operation: 'export-publication',
                kind: 'destination-backup',
                cause: rollbackError,
              })
              backupOwned = false
              throw new AggregateError(
                [replacementError, rollbackError],
                'Export destination replacement rollback failed',
                { cause: rollbackError },
              )
            }
            throw replacementError
          }
          if (controller.signal.aborted) {
            const cancellationError = new DOMException('Export cancelled', 'AbortError')
            try {
              const rollback = await this.dependencies.publishNoClobber(backupOutput, destination)
              backupOwned = !rollback.sourceRemoved
              if (rollback.cleanupError) {
                await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
                  path: backupOutput,
                  operation: 'export-publication',
                  kind: 'destination-backup',
                  cause: rollback.cleanupError,
                })
                backupOwned = false
              }
            } catch (rollbackError) {
              await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
                path: backupOutput,
                operation: 'export-publication',
                kind: 'destination-backup',
                cause: rollbackError,
              })
              backupOwned = false
              throw new AggregateError(
                [cancellationError, rollbackError],
                'Export publication rollback failed',
                { cause: rollbackError },
              )
            }
            throw cancellationError
          }
        }
        try {
          const publication = await this.dependencies.publishNoClobber(temporaryOutput, destination)
          temporaryOwned = !publication.sourceRemoved
          active.state = 'committed'
          if (publication.cleanupError) {
            await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
              path: temporaryOutput,
              operation: 'export-publication',
              kind: 'publication-temporary',
              cause: publication.cleanupError,
            })
            temporaryOwned = false
          }
        } catch (publicationError) {
          if (isAlreadyExists(publicationError)) {
            await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
              path: temporaryOutput,
              operation: 'export-publication',
              kind: 'publication-temporary',
              cause: publicationError,
            })
            temporaryOwned = false
            if (backupOwned) {
              await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
                path: backupOutput,
                operation: 'export-publication',
                kind: 'destination-backup',
                cause: publicationError,
              })
              backupOwned = false
            }
            throw publicationError
          }
          if (backupOwned) {
            try {
              const rollback = await this.dependencies.publishNoClobber(backupOutput, destination)
              backupOwned = !rollback.sourceRemoved
              if (rollback.cleanupError) {
                await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
                  path: backupOutput,
                  operation: 'export-publication',
                  kind: 'destination-backup',
                  cause: rollback.cleanupError,
                })
                backupOwned = false
              }
            } catch (rollbackError) {
              await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
                path: backupOutput,
                operation: 'export-publication',
                kind: 'destination-backup',
                cause: rollbackError,
              })
              backupOwned = false
              throw new AggregateError(
                [publicationError, rollbackError],
                'Export publication rollback failed',
                { cause: rollbackError },
              )
            }
          }
          throw publicationError
        }
        if (backupOwned) {
          try {
            await this.dependencies.remove(backupOutput)
          } catch (cause) {
            await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
              path: backupOutput,
              operation: 'export-publication',
              kind: 'destination-backup',
              cause,
            })
          }
          backupOwned = false
        }
        result = { ...envelope(identity), value: true }
      } catch (error) {
        failure = error
        if (active.state !== 'committed')
          active.state = controller.signal.aborted ? 'cancelled' : 'failed'
      }
      const cleanupErrors: unknown[] = []
      if (temporaryOwned && temporaryOutput) {
        try {
          await this.dependencies.remove(temporaryOutput)
        } catch (error) {
          cleanupErrors.push(error)
        }
      }
      if (active.state === 'committed' && backupOwned && backupOutput) {
        try {
          await this.dependencies.remove(backupOutput)
        } catch (error) {
          cleanupErrors.push(error)
        }
      }
      if (cleanupErrors.length) {
        const causes = failure ? [failure, ...cleanupErrors] : cleanupErrors
        throw new AggregateError(causes, 'Export cleanup failed')
      }
      if (failure) throw failure
      if (!result) throw new Error('Export completed without a result')
      return result
    } finally {
      if (this.activeBySender.get(identity.senderId) === active)
        this.activeBySender.delete(identity.senderId)
    }
  }
}

async function renderExportInput(
  plan: AudioRenderPlan,
  request: ExportStartRequest,
  signal: AbortSignal,
  consume: (
    layout: ChannelLayout,
    input: (signal: AbortSignal) => AsyncIterable<Buffer>,
  ) => Promise<void>,
): Promise<void> {
  const resolved = new Map<AudioSourceId, FilePcmDescriptor>()
  const resolvePcm: RenderPcmResolver = async (id, activeSignal) => {
    activeSignal.throwIfAborted()
    const cached = resolved.get(id)
    if (cached) return cached
    const descriptor = await request.resolvePcm(id, activeSignal)
    resolved.set(id, descriptor)
    return descriptor
  }
  await withRenderSources(plan, resolvePcm, signal, async (sources) => {
    const { readers, dispose } = await prepareAutoLevelExport(
      plan,
      request.project.audioSources,
      resolvePcm,
      signal,
    )
    try {
      const { layout, blocks } = await createPcmRenderStream(
        plan,
        sources,
        'export',
        signal,
        readers,
      )
      await consume(layout, blocks)
    } finally {
      await dispose()
    }
  })
}

async function atomicPublishNoClobber(
  source: string,
  destination: string,
  createLink: (source: string, destination: string) => Promise<void>,
  removeSource: (path: string) => Promise<void>,
): Promise<{ sourceRemoved: boolean; cleanupError?: unknown }> {
  await createLink(source, destination)
  try {
    await removeSource(source)
    return { sourceRemoved: true }
  } catch (cleanupError) {
    return { sourceRemoved: false, cleanupError }
  }
}

function isAlreadyExists(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'EEXIST'
  )
}

function siblingArtifact(destination: string, kind: 'export' | 'backup', id: string): string {
  const extension = extname(destination)
  const stem = basename(destination, extension)
  return join(dirname(destination), `.${stem}.redencut-${kind}-${id}${extension}`)
}

async function waitForSuccessfulClose(
  child: ExportChild,
  input: (signal: AbortSignal) => AsyncIterable<Buffer>,
  signal: AbortSignal,
  plan: AudioRenderPlan,
  identity: ExportIdentity,
  onProgress: (progress: RenderProgressEvent) => void,
): Promise<void> {
  collectHelperLogs(child, {
    source: 'ffmpeg',
    component: 'audio-export',
    operationId: identity.jobId,
  })
  let killed = false
  let closed = false
  let firstFailure: unknown = null
  const feeding = new AbortController()
  let diagnosticTail: Buffer<ArrayBufferLike> = Buffer.alloc(0)
  let progressFragment = ''
  const killOnce = () => {
    if (killed || closed) return
    killed = true
    child.kill('SIGKILL')
  }
  const recordFailure = (error: unknown) => {
    if (!firstFailure) firstFailure = error
    feeding.abort(firstFailure)
    killOnce()
  }
  const abort = () => recordFailure(new DOMException('Export cancelled', 'AbortError'))
  const totalSeconds = plan.durationFrames / plan.sampleRate
  const reportProgress = (text: string) => {
    const matches = [...text.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)]
    const match = matches.at(-1)
    if (!match) return
    const currentSeconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
    try {
      onProgress({
        ...envelope(identity),
        percent: totalSeconds ? Math.min(1, currentSeconds / totalSeconds) : 0,
        currentSeconds,
        totalSeconds,
      })
    } catch {
      // Progress is advisory and cannot affect export settlement.
    }
  }
  child.once('error', recordFailure)
  child.stderr?.once('error', recordFailure)
  child.stderr?.on('data', (chunk: Buffer | string) => {
    diagnosticTail = appendDiagnosticTail(diagnosticTail, chunk)
    progressFragment = (progressFragment + chunk.toString()).slice(-256)
    const records = progressFragment.split(/[\r\n]/)
    progressFragment = records.pop()!
    for (const record of records) reportProgress(record)
  })
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  const close = new Promise<number | null>((resolve) => {
    child.once('close', (exitCode: number | null) => {
      closed = true
      if (exitCode === 0 && !child.stdin?.writableFinished)
        recordFailure(new Error('FFmpeg closed before consuming the export PCM'))
      else if (exitCode !== 0) feeding.abort()
      resolve(exitCode)
    })
  })
  const pump = (async () => {
    try {
      if (!child.stdin) throw new Error('FFmpeg export input pipe is unavailable')
      await pipeline(Readable.from(input(feeding.signal), { objectMode: false }), child.stdin, {
        signal: feeding.signal,
      })
    } catch (error) {
      if (!closed || !feeding.signal.aborted) recordFailure(error)
    }
  })()
  try {
    const [code] = await Promise.all([close, pump])
    reportProgress(progressFragment)
    if (firstFailure) throw firstFailure
    if (code !== 0) {
      const diagnostic = diagnosticTail.toString().trim()
      throw new Error(
        `FFmpeg export failed with exit code ${String(code)}${diagnostic ? `: ${diagnostic}` : ''}`,
      )
    }
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

function appendDiagnosticTail(
  current: Buffer<ArrayBufferLike>,
  chunk: Buffer | string,
): Buffer<ArrayBufferLike> {
  const next = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
  if (next.byteLength >= 4096) return next.subarray(next.byteLength - 4096)
  const combined = Buffer.concat([current, next])
  return combined.byteLength <= 4096 ? combined : combined.subarray(combined.byteLength - 4096)
}

function isCommitted(active: ActiveExport): boolean {
  return active.state === 'committed'
}

async function pathStat(
  statPath: typeof stat,
  path: string,
): Promise<Awaited<ReturnType<typeof stat>> | null> {
  try {
    return await statPath(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function sameFileVersion(
  before: Awaited<ReturnType<typeof stat>>,
  after: Awaited<ReturnType<typeof stat>>,
): boolean {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.mtimeMs === after.mtimeMs
  )
}

function envelope(identity: ExportIdentity) {
  return {
    jobId: identity.jobId,
    workspaceToken: identity.workspaceToken,
    revision: identity.revision,
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError')
}
