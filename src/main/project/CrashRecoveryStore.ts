import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { ProjectFileSchema, type ProjectFile } from '../../shared/ProjectTypes'
import type { ProjectWorkspace } from './ProjectWorkspace'

const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000)
const baselineSchema = z.object({ digest: z.string(), savedAt: timestamp.optional() })
const snapshotSchema = baselineSchema.extend({
  version: z.literal(1),
  id: z.uuid(),
  root: z.string().refine(isAbsolute),
  temporary: z.boolean(),
  capturedAt: timestamp,
  project: ProjectFileSchema,
})
export type RecoverySnapshot = z.infer<typeof snapshotSchema>
export type RecoveryChoice = 'restore' | 'discard' | 'later'
export type RecoveryPrompt = Pick<RecoverySnapshot, 'capturedAt' | 'savedAt'> & { name?: string }

export function manifestDigest(content: string): string {
  return createHash('sha256').update(content).digest('hex')
}

async function publish(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const stage = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(stage, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    await rename(stage, path)
  } finally {
    await rm(stage, { force: true }).catch(() => {})
  }
}

export class CrashRecoveryStore {
  readonly temporaryParent: string
  private readonly directory: string
  constructor(
    userData: string,
    readonly report: (error: unknown) => void,
  ) {
    this.directory = join(userData, 'crash-recovery')
    this.temporaryParent = join(this.directory, 'workspaces')
  }

  private snapshotPath(id: string) {
    return join(this.directory, `${id}.json`)
  }

  private baselinePath(root: string) {
    return join(this.directory, 'saved', `${manifestDigest(root)}.json`)
  }

  async verify(workspace: ProjectWorkspace) {
    if (workspace.descriptor.kind === 'temporary') return
    const digest = manifestDigest(await readFile(join(workspace.root, 'project.json'), 'utf8'))
    if (digest !== workspace.digest) throw new Error('Project changed outside the editor')
  }

  async opened(workspace: ProjectWorkspace) {
    const path = this.baselinePath(await realpath(workspace.root))
    try {
      const baseline = baselineSchema.parse(JSON.parse(await readFile(path, 'utf8')))
      if (baseline.digest === workspace.digest) workspace.savedAt = baseline.savedAt
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.report(error)
    }
  }

  async published(workspace: ProjectWorkspace, explicit: boolean, previousDigest?: string) {
    if (workspace.descriptor.kind === 'temporary') return
    if (explicit) workspace.savedAt = Date.now()
    const root = await realpath(workspace.root)
    const baseline = { digest: workspace.digest, savedAt: workspace.savedAt }
    await publish(this.baselinePath(root), baseline)
    for (const entry of await this.list()) {
      if (entry.temporary || entry.root !== root) continue
      if (explicit) await this.clear(entry.id)
      else if (entry.digest === previousDigest) {
        // An internal write can change the manifest between two timer ticks.
        // Retain the last complete draft and its capture time across that write.
        await publish(this.snapshotPath(entry.id), { ...entry, digest: workspace.digest })
      }
    }
  }

  async capture(workspace: ProjectWorkspace, project: ProjectFile) {
    await this.verify(workspace)
    const temporary = workspace.descriptor.kind === 'temporary'
    const root = await realpath(workspace.root)
    if (temporary) await this.requireOwnedRoot(root)
    const snapshot: RecoverySnapshot = {
      version: 1,
      id: workspace.recoveryId,
      root,
      temporary,
      capturedAt: Date.now(),
      savedAt: workspace.savedAt,
      digest: workspace.digest,
      project,
    }
    await publish(this.snapshotPath(snapshot.id), snapshot)
  }

  private async requireOwnedRoot(root: string) {
    if (
      !/^redencut-[a-zA-Z0-9]{6}$/.test(basename(root)) ||
      dirname(root) !== (await realpath(this.temporaryParent)) ||
      (await realpath(root)) !== root
    )
      throw new Error('Invalid recovery workspace')
  }

  async list(): Promise<RecoverySnapshot[]> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const snapshots: RecoverySnapshot[] = []
    for (const file of await readdir(this.directory)) {
      if (!file.endsWith('.json')) continue
      try {
        const entry = snapshotSchema.parse(
          JSON.parse(await readFile(join(this.directory, file), 'utf8')),
        )
        if (file !== `${entry.id}.json`) throw new Error('Invalid recovery identity')
        if (entry.temporary) await this.requireOwnedRoot(entry.root)
        snapshots.push(entry)
      } catch (error) {
        this.report(error)
      }
    }
    return snapshots.sort((a, b) => b.capturedAt - a.capturedAt)
  }

  async clear(id: string) {
    await rm(this.snapshotPath(id), { force: true })
  }

  async closeCleanSession(workspace: ProjectWorkspace) {
    if (workspace.recovered) return
    if (workspace.descriptor.kind === 'saved') await this.clear(workspace.recoveryId)
    else if (
      !workspace.project.audioSources.length &&
      !workspace.project.tracks.length &&
      !workspace.project.timelineBookmarks.length
    ) {
      const protectedCopy = (await this.list()).some((entry) => entry.id === workspace.recoveryId)
      if (!protectedCopy) await workspace.close()
    }
  }

  async discard(entry: RecoverySnapshot) {
    if (entry.temporary) await this.requireOwnedRoot(entry.root)
    await this.clear(entry.id)
    if (entry.temporary) {
      await rm(entry.root, { recursive: true, force: true })
    }
  }
}
