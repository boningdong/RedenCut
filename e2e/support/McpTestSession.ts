import { ElectronSession } from '../../harness/runtime/ElectronSession'
import { prepareSpeechModelFixture } from './SpeechModelFixture'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { Page } from 'playwright'
import { vi } from 'vitest'
import { HarnessRuntime } from '../../harness/runtime/HarnessRuntime'
import { RuntimeToolBackend } from '../../harness/mcp/RuntimeToolBackend'
import { createMcpFacade } from '../../harness/mcp/createMcpFacade'
import { PlaywrightMcpAdapter } from '../../harness/ui/PlaywrightMcpAdapter'
import type { RuntimeStatus } from '../../harness/runtime/runtime.types'

/** Real MCP actions; the same Page is observed only for visible UI assertions. */
export class McpTestSession {
  private readonly runtime: HarnessRuntime
  private readonly server: ReturnType<typeof createMcpFacade>
  private readonly client = new Client({ name: 'redencut-visible-e2e', version: '1.0.0' })
  private observer: ReturnType<typeof vi.spyOn> | undefined
  private launchPreparation: ReturnType<typeof vi.spyOn> | undefined
  private currentPage: Page | undefined
  private identity: { runId: string; generation: number } | undefined
  private workerRestore: { path: string; contents: string } | undefined
  directory = ''

  constructor(options: { traceFlushTimeoutMs?: number } = {}) {
    this.runtime = new HarnessRuntime({
      repositoryRoot: resolve('.'),
      outputRoot: resolve('.harness-runs'),
      traceFlushTimeoutMs: options.traceFlushTimeoutMs,
    })
    this.server = createMcpFacade(new RuntimeToolBackend(this.runtime))
  }

  get page(): Page {
    if (!this.currentPage) throw new Error('UI_NOT_ATTACHED')
    return this.currentPage
  }

  async start(
    options: {
      keepOnboarding?: boolean
      speechModels?: boolean
      missingRuntime?: boolean
      alignmentFault?: 'segment-mismatch'
    } = {},
  ): Promise<void> {
    {
      const launch = ElectronSession.launch.bind(ElectronSession)
      this.launchPreparation = vi
        .spyOn(ElectronSession, 'launch')
        .mockImplementation(async (...args) => {
          if (options.speechModels) prepareSpeechModelFixture()
          if (options.alignmentFault) {
            if (!options.speechModels || !existsSync('/models'))
              throw new Error('ALIGNMENT_FAULT_REQUIRES_DISPOSABLE_CONTAINER_MODELS')
            if (process.env.REDENCUT_SPEECH_WORKER_ROOT !== resolve('speech-worker'))
              throw new Error('ALIGNMENT_FAULT_TARGET_MISMATCH')
            // Override the active worker in Docker's private source copy.
            const path = resolve('speech-worker/src/redencut_speech_worker/alignment.py')
            this.workerRestore = { path, contents: readFileSync(path, 'utf8') }
            appendFileSync(
              path,
              '\n\ndef align(request, on_progress=None):\n' +
                '    raise AlignmentFailure("alignment-segment-mismatch", "fixture fault")\n',
            )
          }
          // A genuinely absent runtime under the owned run tests setup guidance in either image.
          // E2E files run serially; restore the environment even if launch fails.
          const previousRoot = process.env.REDENCUT_RUNTIME_ROOT
          const previousModels = process.env.REDENCUT_MODELS_PATH
          // Non-speech cases retain their missing-model fixture even in the full speech image.
          process.env.REDENCUT_MODELS_PATH = options.speechModels
            ? '/models'
            : join(args[1].directory, 'missing-models')
          if (options.missingRuntime)
            process.env.REDENCUT_RUNTIME_ROOT = join(args[1].directory, 'missing-runtime')
          try {
            return await launch(...args)
          } finally {
            if (previousRoot === undefined) delete process.env.REDENCUT_RUNTIME_ROOT
            else process.env.REDENCUT_RUNTIME_ROOT = previousRoot
            if (previousModels === undefined) delete process.env.REDENCUT_MODELS_PATH
            else process.env.REDENCUT_MODELS_PATH = previousModels
          }
        })
    }
    const create = PlaywrightMcpAdapter.create.bind(PlaywrightMcpAdapter)

    // Observe the existing shared Context without replacing the real adapter or opening CDP.
    this.observer = vi
      .spyOn(PlaywrightMcpAdapter, 'create')
      .mockImplementation(async (getContext, outputDir) => {
        this.currentPage = (await getContext()).pages()[0]
        return create(getContext, outputDir)
      })

    // Real MCP requests over an in-memory transport; Docker stdio is tested separately.
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await this.server.connect(serverTransport)
    await this.client.connect(clientTransport)
    this.adopt((await this.call('redencut_start')).structuredContent as unknown as RuntimeStatus)
    console.error(`Visible UI E2E evidence: ${this.directory}`)
    await this.call('browser_snapshot')
    if (!options.keepOnboarding) {
      const skip = this.page.getByRole('button', { name: 'Set up later', exact: true })
      await skip.waitFor({ state: 'visible', timeout: 15_000 })
      if (await skip.count()) {
        await this.call('browser_click', { target: 'button:text-is("Set up later")' })
        await this.call('browser_snapshot')
      }
    }
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
    // The test chooses the tool/arguments; this client performs the protocol call, not an AI model.
    const result = (await this.client.callTool(
      { name, arguments: { ...this.identity, ...args } },
      undefined,
      { timeout: 60_000 },
    )) as CallToolResult
    if (this.directory)
      appendFileSync(
        join(this.directory, 'ui-actions.jsonl'),
        `${JSON.stringify({ at: new Date().toISOString(), name, args, failed: result.isError ?? false })}\n`,
      )
    if (result.isError) throw new Error(`${name}: ${JSON.stringify(result.content)}`)
    return result
  }

  async restart(): Promise<void> {
    this.adopt((await this.call('redencut_restart')).structuredContent as unknown as RuntimeStatus)
    await this.call('browser_snapshot')
  }

  private adopt(status: RuntimeStatus): void {
    this.identity = { runId: status.runId!, generation: status.generation }
    this.directory = status.runDirectory!
  }

  async screenshot(label: string): Promise<void> {
    const result = await this.call('browser_take_screenshot', { type: 'png' })
    const image = result.content.find((item) => item.type === 'image')
    if (!image) throw new Error('SCREENSHOT_MISSING')
    writeFileSync(join(this.directory, `${label}.png`), Buffer.from(image.data, 'base64'))
  }

  async close(): Promise<void> {
    // Release all owned layers even if an earlier cleanup fails.
    try {
      await this.runtime.shutdown()
    } finally {
      try {
        await this.client.close()
      } finally {
        try {
          await this.server.close()
        } finally {
          this.observer?.mockRestore()
          this.launchPreparation?.mockRestore()
          if (this.workerRestore) {
            writeFileSync(this.workerRestore.path, this.workerRestore.contents)
            this.workerRestore = undefined
          }
        }
      }
    }
  }
}
