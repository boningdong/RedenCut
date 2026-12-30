import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import type { Locator } from 'playwright'
import { TRACK_COLORS } from '../src/shared/trackColors'
import { McpTestSession } from './support/McpTestSession'

const palette = [
  '#EB9E81',
  '#79D7C4',
  '#82B7F0',
  '#DFB779',
  '#BDACF0',
  '#9ECE91',
  '#E7A3C3',
  '#86C6D8',
]

async function openTheme(ui: McpTestSession) {
  await ui.call('browser_click', { target: 'button[aria-label="Settings"]' })
  await ui.call('browser_click', { target: 'button[data-value="theme"]' })
}

async function stageTheme(ui: McpTestSession, id: string, properties: object) {
  const directory = join(ui.directory, 'user-data', 'themes')
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, `${id}.theme.json`),
    JSON.stringify({
      version: 1,
      id,
      name: id,
      base: 'dark',
      colors: {},
      ...properties,
    }),
  )
}

const canvasContains = (canvas: Locator, hex: string) =>
  canvas.evaluate((node: HTMLCanvasElement, value) => {
    const [r, g, b] = [1, 3, 5].map((start) => Number.parseInt(value.slice(start, start + 2), 16))
    const pixels = node.getContext('2d')!.getImageData(0, 0, node.width, node.height).data
    for (let i = 0; i < pixels.length; i += 4)
      if (
        pixels[i + 3] > 180 &&
        Math.abs(pixels[i] - r) <= 2 &&
        Math.abs(pixels[i + 1] - g) <= 2 &&
        Math.abs(pixels[i + 2] - b) <= 2
      )
        return true
    return false
  }, hex)

test('theme slots repaint real track waveforms and independent redaction without editing the project', async () => {
  const ui = new McpTestSession()
  try {
    await ui.start()
    const projectName = 'transcript-editing-high-precision.redencut'
    const target = join(ui.directory, 'projects', projectName)
    await mkdir(join(ui.directory, 'projects'), { recursive: true })
    await cp(join('e2e/fixtures/projects', projectName), target, { recursive: true })
    const projectPath = join(target, 'project.json')
    const project = JSON.parse(await readFile(projectPath, 'utf8'))
    const track = project.tracks[0]
    const clip = track.clips[0]
    project.tracks = Array.from({ length: 10 }, (_, index) => ({
      ...track,
      id: `theme-track-${index}`,
      name: `Track ${index + 1}`,
      color:
        index === 9
          ? '#CC6622'
          : index === 0
            ? '#6366f1'
            : TRACK_COLORS[index % TRACK_COLORS.length],
      clips: [
        {
          ...clip,
          id: `theme-clip-${index}`,
          trackId: `theme-track-${index}`,
          ...(index < 2
            ? {
                redactions: [
                  { id: `fixture-redaction-${index}`, sourceStart: 2, sourceEnd: index ? 2.4 : 22 },
                ],
              }
            : {}),
        },
      ],
    }))
    const original = JSON.stringify(project)
    await writeFile(projectPath, original)
    await ui.call('redencut_prepare_dialog', {
      request: { purpose: 'open-project', selection: { type: 'project', name: projectName } },
    })
    await ui.call('browser_click', { target: '.project-name' })
    await ui.call('browser_click', { target: 'role=menuitem[name="Open Project"]' })
    await expect.poll(() => ui.page.locator('.track-header').count()).toBe(10)

    async function assertLane(index: number, color: string) {
      const header = ui.page.locator('.track-header').nth(index)
      const node = ui.page.locator(`[data-clip-id="theme-clip-${index}"]`)
      expect(
        await header.evaluate((element) =>
          getComputedStyle(element).getPropertyValue('--track-color').trim().toLowerCase(),
        ),
      ).toBe(color.toLowerCase())
      expect(
        await node.evaluate((element) =>
          getComputedStyle(element).getPropertyValue('--track-color').trim().toLowerCase(),
        ),
      ).toBe(color.toLowerCase())
      expect(
        await node.locator('.clip-label').evaluate((element) => getComputedStyle(element).color),
      ).toBe(
        `rgb(${[1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16)).join(', ')})`,
      )
      await expect
        .poll(() => canvasContains(node.locator('canvas[data-waveform-ready="true"]'), color))
        .toBe(true)
    }
    const assertCommunityDefaults = async () => {
      await assertLane(0, TRACK_COLORS[0])
      await assertLane(1, TRACK_COLORS[1])
      await assertLane(8, TRACK_COLORS[0])
      await assertLane(9, '#CC6622')
    }
    const redaction = ui.page.locator('.clip-redaction').first()
    const overview = ui.page.locator('.redaction-overview-canvas').first()
    const readPattern = () =>
      redaction.evaluate((element) => getComputedStyle(element).backgroundImage)
    const assertBuiltInDark = async () => {
      await assertLane(0, '#D78BAE')
      await assertLane(1, '#7DBDB1')
      await assertLane(8, '#D78BAE')
      await assertLane(9, '#CC6622')
      await expect.poll(() => canvasContains(overview, '#BEAAD9')).toBe(true)
    }
    const select = async (name: string) => {
      await openTheme(ui)
      await ui.call('browser_click', { target: '.theme-actions button:last-child' })
      await ui.call('browser_click', { target: `.theme-card[aria-label="${name}"]` })
      await expect
        .poll(() => ui.page.getByRole('button', { name, exact: true }).getAttribute('aria-pressed'))
        .toBe('true')
      await ui.call('browser_press_key', { key: 'Escape' })
    }
    await select('Dark')
    await assertBuiltInDark()
    const darkPattern = await readPattern()
    expect(darkPattern).toContain('repeating-linear-gradient')
    await stageTheme(ui, 'legacy-waveform', { colors: { waveform: '#FFFFFF' } })
    await select('legacy-waveform')
    await assertCommunityDefaults()
    const basePattern = await readPattern()
    expect(basePattern).toContain('repeating-linear-gradient')
    expect(basePattern).not.toBe(darkPattern)
    await ui.screenshot('legacy-waveform-track-hues')
    await stageTheme(ui, 'track-only', { trackColors: palette })
    await select('track-only')
    await assertLane(0, palette[0])
    await assertLane(1, palette[1])
    await assertLane(8, palette[0])
    await assertLane(9, '#CC6622')
    await ui.screenshot('themed-track-palette')
    expect(await readPattern()).toBe(basePattern)
    const editedPalette = ['#F7D8A6', ...palette.slice(1)]
    await stageTheme(ui, 'track-only', { trackColors: editedPalette })
    await openTheme(ui)
    await ui.call('browser_click', { target: '.theme-actions button:last-child' })
    await expect
      .poll(() => ui.page.locator('footer .theme-result strong').textContent())
      .toBe('Theme files refreshed.')
    expect(
      await ui.page
        .getByRole('button', { name: 'track-only', exact: true })
        .getAttribute('aria-pressed'),
    ).toBe('true')
    await ui.call('browser_press_key', { key: 'Escape' })
    await assertLane(0, editedPalette[0])
    await assertLane(8, editedPalette[0])
    await stageTheme(ui, 'redaction-only', { colors: { redaction: '#DC9C57' } })
    await select('redaction-only')
    await assertCommunityDefaults()
    const themedPattern = await readPattern()
    expect(themedPattern).toContain('repeating-linear-gradient')
    expect(themedPattern).not.toBe(basePattern)
    await expect.poll(() => canvasContains(overview, '#DC9C57')).toBe(true)
    await ui.screenshot('independent-redaction')
    await select('Newsprint')
    await assertLane(0, '#8A3D24')
    await assertLane(1, '#356D65')
    await ui.screenshot('newsprint-track-palette')
    await select('Dark')
    await assertBuiltInDark()
    expect(await readPattern()).toBe(darkPattern)
    expect(await ui.page.locator('[data-redencut-dirty]').getAttribute('data-redencut-dirty')).toBe(
      'false',
    )
    expect(await readFile(projectPath, 'utf8')).toBe(original)
  } finally {
    await ui.close()
  }
})

test.each(['no-preference', 'reduce'] as const)(
  'footer expires success, bounds persistent details and restores focus on dismissal with motion preference %s',
  async (reducedMotion) => {
    const ui = new McpTestSession()
    try {
      await ui.start()
      await ui.page.emulateMedia({ reducedMotion })
      await ui.call('browser_resize', { width: 900, height: 600 })
      await openTheme(ui)
      const themeButtonStyle = (button: Locator) =>
        button.evaluate((node) => {
          const {
            backgroundColor,
            borderColor,
            borderRadius,
            boxShadow,
            color,
            fontSize,
            minHeight,
          } = getComputedStyle(node)
          return {
            backgroundColor,
            borderColor,
            borderRadius,
            boxShadow,
            color,
            fontSize,
            minHeight,
          }
        })
      const themeActions = ui.page.locator('.theme-actions button')
      const themeActionStyles = await Promise.all([
        themeButtonStyle(themeActions.first()),
        themeButtonStyle(themeActions.last()),
      ])
      await ui.call('browser_click', { target: 'button[data-value="resources"]' })
      const recheck = ui.page.locator('.resource-actions .recheck-action')
      // First access checks the speech runtime, including Python imports, as in onboarding.
      await expect.poll(() => recheck.isEnabled(), { timeout: 70_000 }).toBe(true)
      const recheckStyle = await themeButtonStyle(recheck)
      expect(themeActionStyles).toEqual([recheckStyle, recheckStyle])
      await ui.call('browser_click', { target: 'button[data-value="theme"]' })
      const refresh = ui.page.getByRole('button', { name: 'Refresh', exact: true })
      const result = ui.page.locator('footer .theme-result')
      const shell = ui.page.locator('.theme-result-shell')
      await ui.call('browser_click', { target: 'role=button[name="Refresh"]' })
      await expect.poll(() => result.getByRole('status').innerText()).toBe('Theme files refreshed.')
      await expect.poll(() => result.count(), { timeout: 5_000 }).toBe(0)
      await expect.poll(() => shell.evaluate((node) => node.getBoundingClientRect().height)).toBe(0)
      expect(await refresh.evaluate((node) => node === document.activeElement)).toBe(true)

      const folder = join(ui.directory, 'user-data', 'themes')
      await mkdir(folder, { recursive: true })
      await Promise.all(
        Array.from({ length: 18 }, (_, index) =>
          writeFile(join(folder, `invalid-${index}.theme.json`), '{'),
        ),
      )
      const transitions = await shell.evaluateHandle((element) => {
        const observed: string[] = []
        new MutationObserver((records) =>
          records.forEach((record) => {
            observed.push(record.oldValue ?? 'appeared')
          }),
        ).observe(element, {
          attributes: true,
          attributeFilter: ['data-animating'],
          attributeOldValue: true,
        })
        return observed
      })
      await ui.call('browser_click', { target: 'role=button[name="Refresh"]' })
      await expect.poll(() => result.textContent()).toContain('invalid-0.theme.json')
      expect(await ui.page.locator('.theme-previews').textContent()).not.toContain(
        'invalid-0.theme.json',
      )
      await ui.call('browser_click', { target: 'button:text-is("Show file details")' })
      const details = ui.page.locator('.theme-result-details')
      expect(await details.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
      const action = ui.page.locator('.theme-actions')
      const pane = ui.page.locator('.theme-pane')
      const buttons = (await action.boundingBox())!
      const bounds = (await pane.boundingBox())!
      expect(buttons.y + buttons.height).toBeLessThan(bounds.y + bounds.height)
      await ui.screenshot(`footer-detail-${reducedMotion}`)
      await ui.call('browser_click', { target: 'button:text-is("Hide file details")' })
      expect(await details.isVisible()).toBe(false)
      await ui.call('browser_click', { target: 'button:text-is("Show file details")' })
      // Actionable warnings must outlive the former ten-second expiry.
      await wait(10_100)
      expect(await details.isVisible()).toBe(true)
      expect(await result.innerText()).toContain('invalid-0.theme.json')
      await ui.screenshot(`footer-retained-${reducedMotion}`)
      await ui.call('browser_click', { target: 'role=button[name="Dismiss result"]' })
      await expect.poll(() => result.count()).toBe(0)
      expect(await refresh.evaluate((node) => node === document.activeElement)).toBe(true)
      await expect
        .poll(() => shell.evaluate((element) => element.getBoundingClientRect().height))
        .toBe(0)
      const count = await transitions.evaluate(
        (entries) => entries.filter((entry) => entry === 'appeared').length,
      )
      if (reducedMotion === 'reduce') expect(count).toBe(0)
      else expect(count).toBeGreaterThanOrEqual(4)
    } finally {
      await ui.close()
    }
  },
)
