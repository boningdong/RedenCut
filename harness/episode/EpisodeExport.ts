import type { McpTestSession } from '../../e2e/support/McpTestSession'
import { click } from './EpisodeControls'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { readFileSync, openSync, readSync, closeSync } from 'node:fs'
import type { Schedule } from './EpisodeSchedule'
import { ProjectFileSchema } from '../../src/shared/ProjectTypes'

function boundaries(root: string, path: string, variant: string) {
  const schedule: Schedule = JSON.parse(readFileSync(join(root, 'schedule.json'), 'utf8'))
  const project = join(root, 'source.redencut')
  const { location } = ProjectFileSchema.parse(
    JSON.parse(readFileSync(join(project, 'project.json'), 'utf8')),
  ).audioSources[0]
  if (location.mode !== 'copy') throw new Error('Expected generated project media')
  const source = openSync(join(project, location.path), 'r')
  const ordinary = variant === 'ordinary'
  let skipped = 0
  try {
    return schedule.blocks.flatMap(({ index, delay, redaction }) => {
      if (redaction.ordinary) skipped += redaction.frames
      if (![0, Math.floor(schedule.blocks.length / 2), schedule.blocks.length - 1].includes(index))
        return []
      const frame = ordinary ? delay.sourceFrame - skipped : delay.exportFrame
      const silence = ordinary ? 0 : delay.frames
      const pcm = Buffer.alloc(512)
      if (readSync(source, pcm, 0, 512, 44 + (delay.sourceFrame - 128) * 2) !== 512)
        throw new Error('Missing source')
      const decoded = execFileSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-ss',
          String((frame - 128) / schedule.rate),
          '-i',
          path,
          '-ac',
          '1',
          '-f',
          'f32le',
          '-frames:a',
          '64',
          '-',
        ],
        { maxBuffer: 4 * 1024 * 1024 },
      )
      const errors = [0, 0, 0]
      for (let i = 0; i < 256 + silence; i++) {
        const section = i < 128 ? 0 : i < 128 + silence ? 1 : 2
        // Both independent tracks contain this sample at unity.
        const expected =
          section === 1 ? 0 : pcm.readInt16LE((section === 0 ? i : i - silence) * 2) / 16384
        errors[section] = Math.max(errors[section], Math.abs(decoded.readFloatLE(i * 4) - expected))
      }
      return [{ frame, silence, errors }]
    })
  } finally {
    closeSync(source)
  }
}

export async function measureExport(ui: McpTestSession, root: string, variant: string) {
  await click(ui, 'header button:text-is("Export")')
  await ui.page.locator('label:has-text("Format") select').waitFor()
  await ui.call('browser_select_option', {
    target: 'label:has-text("Format") select',
    values: ['wav'],
  })
  const filename = `${variant}.wav`
  await ui.call('redencut_prepare_dialog', {
    request: { purpose: 'export-audio', selection: { type: 'export', filename, format: 'wav' } },
  })
  const started = performance.now()
  await click(ui, 'dialog footer button:text-is("Export")')
  await ui.page
    .getByRole('dialog')
    .getByRole('status')
    .filter({ hasText: 'Export complete' })
    .waitFor({ timeout: 480000 })
  const ms = performance.now() - started
  await ui.screenshot('export')
  const path = join(ui.directory, 'exports', filename)
  const stream = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', path], {
      encoding: 'utf8',
    }),
  ).streams[0]
  return { ms, stream, boundaries: boundaries(root, path, variant) }
}
