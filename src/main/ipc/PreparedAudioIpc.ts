import { appLogger } from '../logging/AppLogger'
import { ipcMain, MessageChannelMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { ProjectFileSchema } from '../../shared/ProjectTypes'
import { buildAudioRenderPlan } from '../../shared/audio/AudioRenderPlanBuilder'
import {
  PREPARED_PCM_CONNECT,
  PREPARED_PCM_PORT,
  type PreparedPcmReadResponse,
} from '../../shared/PreparedAudioTypes'
import {
  PreparedAudioPool,
  preparedAudioKey,
  type PreparedAudioLease,
} from '../audio/effects/PreparedAudioPool'
import type { WorkspaceController } from '../project/WorkspaceController'
import type { SessionJobRegistry } from '../project/SessionJobRegistry'
import { PublicIpcError, requireJobId, requireSessionPrecondition, toIpcResult } from './ipcResult'

interface LeaseBinding {
  service: PreparedAudioLease
  pool: PreparedAudioPool
  workspace: WorkspaceController['workspace']
  dispose: () => Promise<void>
  closeReadPort?: () => void
}

export function registerPreparedAudioIpc(
  controller: WorkspaceController,
  jobs: SessionJobRegistry,
): void {
  const leases = new Map<string, LeaseBinding>()
  const pools = new Map<
    string,
    { pool: PreparedAudioPool; workspace: WorkspaceController['workspace'] }
  >()
  const leaseKey = (senderId: number, workspaceToken: string, requestId: string) =>
    JSON.stringify([senderId, workspaceToken, requestId])
  ipcMain.handle('effects:prepare', (event, input: unknown) =>
    toIpcResult(async () => {
      const request = requireSessionPrecondition(input)
      controller.assertCurrent(request)
      const candidate = input as Record<string, unknown>
      const requestId = requireJobId(candidate.requestId)
      if (
        typeof candidate.trackId !== 'string' ||
        !['timeline', 'edited'].includes(String(candidate.mode))
      )
        throw new PublicIpcError('invalid-request')
      const project = ProjectFileSchema.parse({
        ...controller.workspace.project,
        tracks: candidate.tracks,
      })
      const tracks = project.tracks
      const plan = buildAudioRenderPlan(tracks, candidate.mode as 'timeline' | 'edited')
      const track = plan.tracks.find((track) => track.trackId === candidate.trackId)
      if (!track || plan.durationFrames <= 0) throw new PublicIpcError('invalid-request')
      const resolvePcm = controller.captureRenderPcmResolver(request)
      const sources = controller.workspace.project.audioSources
      const key = leaseKey(event.sender.id, request.workspaceToken, requestId)
      const poolKey = JSON.stringify([event.sender.id, request.workspaceToken])
      let owner = pools.get(poolKey)
      if (!owner) {
        const pool = new PreparedAudioPool()
        const workspace = controller.workspace
        const created = { pool, workspace }
        let unregister = () => {}
        const dispose = () => {
          if (pools.get(poolKey) === created) pools.delete(poolKey)
          for (const [leaseId, lease] of leases) {
            if (lease.pool === pool) {
              leases.delete(leaseId)
              void lease.dispose().catch(appLogger.reportError)
            }
          }
          event.sender.removeListener('destroyed', onDestroyed)
          const result = pool.dispose()
          void result.then(unregister, unregister)
          return result
        }
        const onDestroyed = () => {
          void dispose().catch(appLogger.reportError)
        }
        unregister = jobs.register(
          { kind: 'effects', ...request, senderId: event.sender.id, jobId: `pool-${randomUUID()}` },
          () => ({ cancel: dispose, settled: Promise.resolve() }),
        )
        owner = created
        pools.set(poolKey, owner)
        event.sender.once('destroyed', onDestroyed)
      }
      const selectedPlan = { ...plan, tracks: [track] }
      let lease = leases.get(key)
      if (lease && lease.service.key !== preparedAudioKey(selectedPlan, sources)) {
        void lease.dispose().catch(appLogger.reportError)
        lease = undefined
      }
      if (!lease) {
        // Register admission even when the pool already exists: a closing workspace
        // must not acquire new consumers between beginClosing and pool cancellation.
        let release = async () => {}
        const unregister = jobs.register(
          {
            kind: 'effects',
            ...request,
            senderId: event.sender.id,
            jobId: `lease-${randomUUID()}`,
          },
          () => ({ cancel: () => release(), settled: Promise.resolve() }),
        )
        let service: PreparedAudioLease
        try {
          service = owner.pool.acquire(
            selectedPlan,
            candidate.mode as 'timeline' | 'edited',
            sources,
            resolvePcm,
          )
        } catch (error) {
          unregister()
          throw error
        }
        const created: LeaseBinding = {
          service,
          pool: owner.pool,
          workspace: owner.workspace,
          dispose: async () => {
            if (leases.get(key) === created) leases.delete(key)
            created.closeReadPort?.()
            unregister()
            await service.release()
          },
        }
        release = created.dispose
        lease = created
        leases.set(key, lease)
      }
      let result
      try {
        result = await lease.service.result
      } catch (error) {
        await lease.dispose()
        throw error
      }
      // An ordinary save advances revision without changing immutable PCM composition.
      // The admitted lease and exact workspace still guard project switches and disposal.
      if (leases.get(key) !== lease || controller.workspace !== lease.workspace)
        throw new PublicIpcError('stale-session')
      return result
    }, appLogger.reportError),
  )
  ipcMain.handle(PREPARED_PCM_CONNECT, (event, input: unknown) =>
    toIpcResult(async () => {
      const request = requireSessionPrecondition(input)
      const candidate = input as Record<string, unknown>
      const connectionId = requireJobId(candidate.connectionId)
      const key = leaseKey(
        event.sender.id,
        request.workspaceToken,
        requireJobId(candidate.requestId),
      )
      const lease = leases.get(key)
      const isCurrent = () =>
        lease && leases.get(key) === lease && controller.workspace === lease.workspace
      if (!lease || !isCurrent() || typeof candidate.handle !== 'string')
        throw new PublicIpcError('invalid-request')
      const { handle } = await lease.service.result
      if (!isCurrent() || handle !== candidate.handle) throw new PublicIpcError('stale-session')
      lease.closeReadPort?.()
      const { port1, port2 } = new MessageChannelMain()
      let reading = false
      let closed = false
      const close = () => {
        if (closed) return
        release()
        port1.postMessage({ type: 'closed' } satisfies PreparedPcmReadResponse)
        port1.close()
      }
      const release = () => {
        closed = true
        if (lease.closeReadPort === close) delete lease.closeReadPort
      }
      lease.closeReadPort = close
      port1.once('close', release)
      const readMessage = async (data: { startFrame?: unknown; frameCount?: unknown } | null) => {
        if (closed) return
        if (
          reading ||
          !isCurrent() ||
          typeof data?.startFrame !== 'number' ||
          typeof data?.frameCount !== 'number'
        ) {
          close()
          return
        }
        reading = true
        try {
          const chunk = await lease.service.read(handle, data.startFrame, data.frameCount)
          if (closed || !isCurrent()) return
          port1.postMessage({ type: 'samples', chunk } satisfies PreparedPcmReadResponse)
        } catch {
          close()
        } finally {
          reading = false
        }
      }
      port1.on('message', ({ data }) => {
        void readMessage(data)
      })
      try {
        event.senderFrame!.postMessage(PREPARED_PCM_PORT, connectionId, [port2])
        port1.start()
      } catch (error) {
        close()
        port2.close()
        throw error
      }
    }, appLogger.reportError),
  )
  ipcMain.handle('effects:read', (event, input: unknown) =>
    toIpcResult(async () => {
      const request = requireSessionPrecondition(input)
      const candidate = input as Record<string, unknown>
      const key = leaseKey(
        event.sender.id,
        request.workspaceToken,
        requireJobId(candidate.requestId),
      )
      const lease = leases.get(key)
      if (
        !lease ||
        controller.workspace !== lease.workspace ||
        typeof candidate.handle !== 'string' ||
        typeof candidate.startFrame !== 'number' ||
        typeof candidate.frameCount !== 'number'
      )
        throw new PublicIpcError('invalid-request')
      const result = await lease.service.read(
        candidate.handle,
        candidate.startFrame,
        candidate.frameCount,
      )
      // An ordinary save advances revision without changing immutable PCM composition.
      // The admitted lease and exact workspace still guard project switches and disposal.
      if (leases.get(key) !== lease || controller.workspace !== lease.workspace)
        throw new PublicIpcError('stale-session')
      return result
    }, appLogger.reportError),
  )
  ipcMain.handle('effects:waveform', (event, input: unknown) =>
    toIpcResult(async () => {
      const request = requireSessionPrecondition(input)
      const candidate = input as Record<string, unknown>
      const key = leaseKey(
        event.sender.id,
        request.workspaceToken,
        requireJobId(candidate.requestId),
      )
      const lease = leases.get(key)
      if (
        !lease ||
        controller.workspace !== lease.workspace ||
        typeof candidate.handle !== 'string' ||
        typeof candidate.startFrame !== 'number' ||
        typeof candidate.endFrame !== 'number' ||
        typeof candidate.targetBuckets !== 'number'
      )
        throw new PublicIpcError('invalid-request')
      const result = await lease.service.waveform(
        candidate.handle,
        candidate.startFrame,
        candidate.endFrame,
        candidate.targetBuckets,
      )
      if (leases.get(key) !== lease || controller.workspace !== lease.workspace)
        throw new PublicIpcError('stale-session')
      return result
    }, appLogger.reportError),
  )
  ipcMain.handle('effects:progress', (event, input: unknown) =>
    toIpcResult(async () => {
      const request = requireSessionPrecondition(input)
      const key = leaseKey(
        event.sender.id,
        request.workspaceToken,
        requireJobId((input as Record<string, unknown>).requestId),
      )
      const lease = leases.get(key)
      if (!lease || controller.workspace !== lease.workspace) return null
      return lease.service.progress()
    }, appLogger.reportError),
  )
  ipcMain.handle('effects:release', (event, input: unknown) =>
    toIpcResult(async () => {
      const request = requireSessionPrecondition(input)
      const candidate = input as Record<string, unknown>
      const key = leaseKey(
        event.sender.id,
        request.workspaceToken,
        requireJobId(candidate.requestId),
      )
      await leases.get(key)?.dispose()
    }, appLogger.reportError),
  )
}
