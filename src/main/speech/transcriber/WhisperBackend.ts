import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { appLogger } from '../../logging/AppLogger'
import { getWhisperPath } from '../../runtime/AppRuntimeLocator'

interface WhisperExit {
  code: number | null
  signal: NodeJS.Signals | null
  diagnostics: string
}

function unavailableDevice({ code, diagnostics }: WhisperExit): boolean {
  // Windows may fail to load the Vulkan import before the CLI can write stderr.
  const dllNotFound = 0xc0000135
  return (
    (code !== null && code >>> 0 === dllNotFound) ||
    /^ggml_vulkan: (?:device (?:lost|fault)|No suitable queue family|.*error Error|.*VK_ERROR_)/im.test(
      diagnostics,
    ) ||
    /^whisper_init_with_params_no_state: exception during model load: vk::/m.test(diagnostics)
  )
}

export async function runWhisperBackend(
  binary: string,
  signal: AbortSignal,
  operationId: string | undefined,
  run: (path: string, flags: string[], environment?: NodeJS.ProcessEnv) => Promise<WhisperExit>,
): Promise<WhisperExit> {
  if (process.platform !== 'win32') return run(binary, [])
  const logger = appLogger.withContext({
    source: 'whisper',
    component: 'transcription',
    operationId,
  })
  const loader = process.env.SystemRoot && join(process.env.SystemRoot, 'System32', 'vulkan-1.dll')
  const vulkan = loader && existsSync(loader) && getWhisperPath('whisper-vulkan')
  if (vulkan) {
    logger.info('Requesting Vulkan device 0 for recognition')
    // Radeon 780M driver 32.0.12033.1030 advertises KHR_cooperative_matrix but
    // terminates the process during inference when ggml uses those kernels.
    const exit = await run(vulkan, ['--device', '0'], { GGML_VK_DISABLE_COOPMAT: '1' })
    // With no compatible device whisper.cpp can successfully run on CPU itself.
    if (exit.code === 0 || !unavailableDevice(exit)) return exit
    signal.throwIfAborted()
    logger.warn('Vulkan unavailable; retrying recognition on CPU')
  }
  logger.info('Using CPU for recognition')
  return run(binary, ['--no-gpu'])
}
