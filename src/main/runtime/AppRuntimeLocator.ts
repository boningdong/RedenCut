import { join, resolve, relative, isAbsolute } from 'node:path'
import { RuntimeValidator } from './RuntimeValidator'

export interface RuntimeLocationOptions {
  packaged: boolean
  resourcesPath: string
  appPath: string
  env?: NodeJS.ProcessEnv
}

/** All application consumers use one managed root; system discovery is intentionally absent. */
export class AppRuntimeLocator {
  private readonly validator: RuntimeValidator
  private readonly location: { root: string; displayPath: string }
  constructor(options: RuntimeLocationOptions) {
    const root = options.packaged
      ? join(options.resourcesPath, 'runtime')
      : (options.env ?? process.env).REDENCUT_RUNTIME_ROOT ||
        join(options.appPath, '.runtime', `${process.platform}-${process.arch}`)
    const absoluteRoot = resolve(root)
    const fromProject = relative(resolve(options.appPath), absoluteRoot)
    this.location = {
      root: absoluteRoot,
      displayPath:
        !options.packaged &&
        fromProject &&
        !fromProject.startsWith('..') &&
        !isAbsolute(fromProject)
          ? fromProject.split('\\').join('/')
          : absoluteRoot,
    }
    this.validator = new RuntimeValidator(absoluteRoot)
  }
  getLocation(): { root: string; displayPath: string } {
    return { ...this.location }
  }
  getFfmpegPath(): string {
    return this.validator.resolve('ffmpeg')
  }
  getFfprobePath(): string {
    return this.validator.resolve('ffprobe')
  }
  getWhisperExecutablePath(variant: 'whisper-cli' | 'whisper-vulkan' = 'whisper-cli'): string {
    return this.validator.resolve(variant)
  }
  getUvPath(): string {
    return this.validator.resolve('uv')
  }
  getSpeechEnvironment(input: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    return {
      ...input,
      PATH: join(this.location.root, 'bin'),
      NLTK_DATA: join(this.location.root, 'nltk_data'),
      PYTHONNOUSERSITE: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      ...(process.platform === 'win32' ? { PYTHONUTF8: '1', PYANNOTE_METRICS_ENABLED: '0' } : {}),
    }
  }
  getSpeechPythonPath(): string {
    return this.validator.resolve('python')
  }
}

let configuredLocator: AppRuntimeLocator | undefined
export function configureAppRuntime(locator: AppRuntimeLocator): void {
  configuredLocator = locator
}
function runtime(): AppRuntimeLocator {
  return (configuredLocator ??= new AppRuntimeLocator({
    packaged: false,
    resourcesPath: '',
    appPath: process.cwd(),
  }))
}
export function getFfmpegPath(): string {
  return runtime().getFfmpegPath()
}
export function getFfprobePath(): string {
  return runtime().getFfprobePath()
}
export function getWhisperPath(
  variant: 'whisper-cli' | 'whisper-vulkan' = 'whisper-cli',
): string | null {
  try {
    return runtime().getWhisperExecutablePath(variant)
  } catch {
    return null
  }
}
