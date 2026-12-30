import { reconcileSpeakerIdentities } from '../../shared/SpeakerIdentityReconciler'
import { toRendererSpeechAnalysis } from './sessionProjection'
import { randomUUID } from 'crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { manifestDigest, type RecoverySnapshot } from './CrashRecoveryStore'
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'path'
import type { WorkspaceDescriptor } from '../../shared/import.types'
import { createEmptyProject, ProjectFileSchema, type ProjectFile } from '../../shared/ProjectTypes'
import type { SpeechArtifact } from '../../shared/speechArtifact.schema'
import { SpeechArtifactStore } from '../speech/SpeechArtifactStore'
import {
  discardCleanupWarnings,
  recordCleanupWarning,
  type CleanupWarningOperation,
  type CleanupWarningSink,
} from './CleanupWarningSink'

interface ProjectWorkspaceOptions {
  saveAsPolicy?: 'replace' | 'create'
  cleanupWarningSink?: CleanupWarningSink
  remove?: (path: string, options?: { recursive?: boolean; force?: boolean }) => Promise<void>
}

interface ProjectWorkspaceDependencies {
  saveAsPolicy: 'replace' | 'create'
  cleanupWarningSink: CleanupWarningSink
  remove: (path: string, options?: { recursive?: boolean; force?: boolean }) => Promise<void>
}

export class ProjectWorkspace {
  recoveryId: string = randomUUID()
  recovered = false
  savedAt?: number
  digest = ''
  private constructor(
    public root: string,
    public project: ProjectFile,
    public speechArtifacts: SpeechArtifact[],
    private temporary: boolean,
    private readonly dependencies: ProjectWorkspaceDependencies,
  ) {}

  static async initialize(
    temporaryParent: string,
    options: ProjectWorkspaceOptions = {},
  ): Promise<ProjectWorkspace> {
    await mkdir(temporaryParent, { recursive: true })
    const root = await mkdtemp(join(temporaryParent, 'redencut-'))
    const project = createEmptyProject()
    await writeFile(join(root, 'project.json'), JSON.stringify(project, null, 2))
    return new ProjectWorkspace(root, project, [], true, workspaceDependencies(options))
  }

  static async open(
    root: string,
    options: ProjectWorkspaceOptions = {},
  ): Promise<ProjectWorkspace> {
    const manifest = await readFile(join(root, 'project.json'), 'utf8')
    const project = ProjectFileSchema.parse(JSON.parse(manifest))
    const artifactStore = new SpeechArtifactStore(root)
    const speechArtifacts = await Promise.all(
      project.speechArtifacts.map((reference) => artifactStore.load(reference)),
    )
    const workspace = new ProjectWorkspace(
      root,
      project,
      speechArtifacts,
      false,
      workspaceDependencies(options),
    )
    workspace.digest = manifestDigest(manifest)
    return workspace
  }

  static async restore(entry: RecoverySnapshot, options: ProjectWorkspaceOptions) {
    const workspace = new ProjectWorkspace(
      entry.root,
      entry.project,
      [],
      entry.temporary,
      workspaceDependencies(options),
    )
    workspace.recovered = true
    workspace.recoveryId = entry.id
    workspace.savedAt = entry.savedAt
    workspace.digest = entry.digest
    await workspace.save(entry.project)
    return workspace
  }

  get descriptor(): WorkspaceDescriptor {
    return {
      kind: this.temporary ? 'temporary' : 'saved',
      displayName: this.temporary ? 'Untitled' : basename(this.root, '.redencut'),
      portable: this.project.audioSources.every((source) => source.location.mode === 'copy'),
    }
  }

  async save(project: ProjectFile, explicit = false): Promise<void> {
    const validated = ProjectFileSchema.parse(project)
    const store = new SpeechArtifactStore(this.root)
    const speechArtifacts = await Promise.all(
      validated.speechArtifacts.map((reference) => store.load(reference)),
    )
    validated.speakerIdentities = reconcileSpeakerIdentities(
      validated.speakerIdentities,
      speechArtifacts.map((artifact) => toRendererSpeechAnalysis(artifact, validated)),
      validated.tracks,
    )
    if (!this.recovered || explicit) await this.publishManifest(validated)
    this.project = validated
    this.speechArtifacts = speechArtifacts
    if (explicit) this.recovered = false
  }

  private async publishManifest(validated: ProjectFile) {
    const temporaryFile = join(this.root, `.project-${randomUUID()}.json`)
    const manifest = JSON.stringify(validated, null, 2)
    try {
      await writeFile(temporaryFile, manifest)
      await rename(temporaryFile, join(this.root, 'project.json'))
      this.digest = manifestDigest(manifest)
    } finally {
      await rm(temporaryFile, { force: true }).catch(() => {})
    }
  }

  async saveAs(
    destination: string,
    project: ProjectFile,
    prepare?: (candidate: ProjectWorkspace) => Promise<void>,
  ): Promise<ProjectWorkspace> {
    const validated = ProjectFileSchema.parse(project)
    if (destination === this.root && this.temporary)
      throw new Error('Cannot publish over the temporary workspace')
    const stage = join(dirname(destination), `.${basename(destination)}-${randomUUID()}.staging`)
    const backup = join(dirname(destination), `.${basename(destination)}-${randomUUID()}.backup`)
    await rm(stage, { recursive: true, force: true })
    let destinationBackedUp = false
    try {
      await cp(this.root, stage, { recursive: true })
      await writeFile(join(stage, 'project.json'), JSON.stringify(validated, null, 2))
      const candidate = await ProjectWorkspace.open(stage, this.dependencies)
      await prepare?.(candidate)
      await rm(join(stage, '.staging'), { recursive: true, force: true })
      await pruneManagedDirectory(
        join(stage, 'cache'),
        new Set(validated.audioSources.map((source) => source.id)),
      )
      await pruneManagedDirectory(
        join(stage, 'media'),
        new Set(
          validated.audioSources
            .filter((source) => source.location.mode === 'copy')
            .map((source) => source.id),
        ),
      )
      if (this.dependencies.saveAsPolicy === 'create') {
        await publishNewWorkspace(stage, destination)
        candidate.root = destination
        return candidate
      }
      if (await exists(destination)) {
        await rename(destination, backup)
        destinationBackedUp = true
      }
      try {
        await rename(stage, destination)
      } catch (error) {
        if (destinationBackedUp) await rename(backup, destination)
        throw error
      }
      candidate.root = destination
      if (destinationBackedUp) {
        try {
          await this.dependencies.remove(backup, { recursive: true, force: true })
        } catch (cause) {
          await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
            path: backup,
            operation: 'save-as-publication',
            kind: 'destination-backup',
            cause,
          })
        }
      }
      return candidate
    } catch (error) {
      await rm(stage, { recursive: true, force: true }).catch(() => {})
      throw error
    }
  }

  async close(operation: CleanupWarningOperation = 'workspace-switch'): Promise<void> {
    if (!this.temporary) return
    try {
      await this.dependencies.remove(this.root, { recursive: true, force: true })
    } catch (cause) {
      await recordCleanupWarning(this.dependencies.cleanupWarningSink, {
        path: this.root,
        operation,
        kind: 'temporary-workspace',
        cause,
      })
    }
  }
}

async function publishNewWorkspace(stage: string, destination: string): Promise<void> {
  if (process.platform === 'win32') return moveNewWindowsWorkspace(stage, destination)

  // POSIX rename can replace an empty directory. Reserve it exclusively first.
  await mkdir(destination)
  try {
    await rename(stage, destination)
  } catch (error) {
    // Only remove our empty reservation; preserve any concurrently added contents.
    await rmdir(destination).catch(() => {})
    throw error
  }
}

async function moveNewWindowsWorkspace(stage: string, destination: string): Promise<void> {
  const systemRoot = process.env['SystemRoot']
  if (!systemRoot || !isAbsolute(systemRoot)) throw new Error('Windows SystemRoot unavailable')
  const powershell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  // Node rename can replace a competing file. Directory.Move excludes it at publication time.
  try {
    await promisify(execFile)(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference='Stop'; [System.IO.Directory]::Move($env:REDENCUT_STAGE,$env:REDENCUT_DESTINATION)",
      ],
      {
        windowsHide: true,
        env: {
          ...process.env,
          REDENCUT_STAGE: resolve(stage),
          REDENCUT_DESTINATION: resolve(destination),
        },
      },
    )
  } catch (cause) {
    // Only classify a failed move. Preserve launch errors such as a missing executable.
    if (!(cause instanceof Error && 'code' in cause && cause.code === 1)) throw cause
    if (await exists(destination, lstat)) {
      throw Object.assign(new Error(`Project already exists: ${destination}`, { cause }), {
        code: 'EEXIST',
        path: destination,
      })
    }
    if (!(await exists(stage, lstat))) {
      throw Object.assign(new Error(`Missing project stage: ${stage}`, { cause }), {
        code: 'ENOENT',
        syscall: 'rename',
        path: stage,
        dest: destination,
      })
    }
    throw cause
  }
}

function workspaceDependencies(options: ProjectWorkspaceOptions): ProjectWorkspaceDependencies {
  return {
    saveAsPolicy: options.saveAsPolicy ?? 'replace',
    cleanupWarningSink: options.cleanupWarningSink ?? discardCleanupWarnings,
    remove: options.remove ?? rm,
  }
}

async function pruneManagedDirectory(
  root: string,
  retainedNames: ReadonlySet<string>,
): Promise<void> {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  await Promise.all(
    entries
      .filter((entry) => !entry.isDirectory() || !retainedNames.has(entry.name))
      .map((entry) => rm(join(root, entry.name), { recursive: true, force: true })),
  )
}

async function exists(path: string, inspect = stat): Promise<boolean> {
  try {
    await inspect(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}
