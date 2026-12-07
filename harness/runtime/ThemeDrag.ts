import { copyFile, mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import type { CDPSession, Page } from 'playwright'
import { z } from 'zod'

const fixtures = {
  compatibility: ['compatibility-draft.theme.json'],
  mixed: ['theme-drop-valid.theme.json', 'theme-drop-invalid.theme.json'],
} as const

const point = z.strictObject({ x: z.number().min(0).max(8192), y: z.number().min(0).max(8192) })
export const HarnessThemeDragSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('begin'), fixture: z.enum(['compatibility', 'mixed']), point }),
  z.strictObject({ kind: z.literal('move'), point }),
  z.strictObject({ kind: z.literal('release'), point }),
  z.strictObject({ kind: z.literal('cancel') }),
])
export type HarnessThemeDrag = z.infer<typeof HarnessThemeDragSchema>
type Point = z.infer<typeof point>
type Phase = 'dragEnter' | 'dragOver' | 'drop' | 'dragCancel'

export class ThemeDrag {
  private active: { files: string[]; point: Point } | undefined
  private session: CDPSession | undefined

  constructor(
    private readonly page: Page,
    private readonly fixturesDirectory: string,
    private readonly stagingDirectory: string,
  ) {}

  async dispatch(action: HarnessThemeDrag) {
    if (action.kind === 'begin' && this.active) throw new Error('THEME_DRAG_ALREADY_ACTIVE')
    if (action.kind !== 'begin' && !this.active) throw new Error('NO_ACTIVE_THEME_DRAG')
    const session = (this.session ??= await this.page.context().newCDPSession(this.page))
    if ('point' in action) {
      const { cssVisualViewport } = await session.send('Page.getLayoutMetrics')
      if (
        action.point.x >= cssVisualViewport.clientWidth ||
        action.point.y >= cssVisualViewport.clientHeight
      )
        throw new Error('POINT_OUTSIDE_VIEWPORT')
    }
    if (action.kind === 'begin') {
      await mkdir(this.stagingDirectory, { recursive: true })
      const directory = await mkdtemp(join(this.stagingDirectory, 'files-'))
      const files = await Promise.all(
        fixtures[action.fixture].map(async (name) => {
          const destination = join(directory, name)
          await copyFile(join(this.fixturesDirectory, name), destination)
          return destination
        }),
      )
      await this.send(session, 'dragEnter', files, action.point)
      this.active = { files, point: action.point }
      await this.send(session, 'dragOver', files, action.point)
    } else {
      const { files, point } = this.active!
      if (action.kind === 'move') {
        await this.send(session, 'dragOver', files, action.point)
        this.active = { files, point: action.point }
      } else {
        this.active = undefined
        if (action.kind === 'release') {
          await this.send(session, 'dragOver', files, action.point)
          await this.send(session, 'drop', files, action.point)
        } else {
          // Chromium's cancel ends the source gesture; moving outside first also sends target dragleave.
          await this.send(session, 'dragOver', files, { x: 0, y: 0 })
          await this.send(session, 'dragCancel', files, point)
        }
      }
    }
    return { delivered: true, kind: action.kind }
  }

  async close(): Promise<void> {
    const session = this.session
    const active = this.active
    this.session = undefined
    this.active = undefined
    if (!session) return
    try {
      if (active) await this.send(session, 'dragCancel', active.files, active.point)
    } finally {
      await session.detach()
    }
  }

  private send(session: CDPSession, type: Phase, files: string[], { x, y }: Point) {
    return session.send('Input.dispatchDragEvent', {
      type,
      x,
      y,
      data: { items: [], files, dragOperationsMask: 1 },
    })
  }
}
