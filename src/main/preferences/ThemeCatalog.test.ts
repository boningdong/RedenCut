import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { BuiltInThemes, contrastRatio, resolveThemeTokens } from '../../shared/themes/ThemePalettes'
import { ThemeFileSchema, type ThemeBase } from '../../shared/themes/ThemeTypes'
import dark from '../../shared/themes/dark.json'
import light from '../../shared/themes/light.json'
import { AppPreferencesStore } from './AppPreferencesStore'
import { ThemeCatalog } from './ThemeCatalog'

let directory: string
let themesPath: string
let preferencesPath: string
let catalog: ThemeCatalog

beforeEach(async () => {
  directory = await fs.mkdtemp(join(tmpdir(), 'redencut-themes-'))
  themesPath = join(directory, 'themes')
  preferencesPath = join(directory, 'app-preferences.json')
  catalog = new ThemeCatalog(themesPath)
})
afterEach(() => fs.rm(directory, { recursive: true, force: true }))

const theme = (id: string, base: ThemeBase = 'dark', colors = {}) => ({
  version: 1,
  id,
  name: id,
  base,
  colors,
})

async function write(name: string, contents: object | string): Promise<string> {
  await fs.mkdir(themesPath, { recursive: true })
  const path = join(themesPath, name)
  await fs.writeFile(path, typeof contents === 'string' ? contents : JSON.stringify(contents))
  return path
}

test('publishes the runtime schema and preserves original tokens and all downloadable override keys', async () => {
  const compatibilityPath = 'e2e/fixtures/themes/compatibility-draft.theme.json'
  const schema = JSON.parse(await fs.readFile('docs/themes/theme-v1.schema.json', 'utf8'))
  expect(schema).toEqual(z.toJSONSchema(ThemeFileSchema))
  for (const path of [
    'docs/themes/examples/radio-night.theme.json',
    'docs/themes/examples/pencil-note.theme.json',
    compatibilityPath,
  ]) {
    expect(ThemeFileSchema.safeParse(JSON.parse(await fs.readFile(path, 'utf8'))).success).toBe(
      true,
    )
  }
  expect(BuiltInThemes.filter(({ base }) => base === 'dark')).toHaveLength(6)
  expect(BuiltInThemes.filter(({ base }) => base === 'light')).toHaveLength(6)
  expect(new Set(BuiltInThemes.map(({ id }) => id)).size).toBe(12)
  expect(resolveThemeTokens(BuiltInThemes.find(({ id }) => id === 'dark')!)).toEqual(dark)
  expect(resolveThemeTokens(BuiltInThemes.find(({ id }) => id === 'light')!)).toEqual(light)
  await write('draft.theme.json', await fs.readFile(compatibilityPath, 'utf8'))
  const [draft] = (await catalog.scan()).custom
  expect(resolveThemeTokens(draft)).toMatchObject({
    'color-text-primary': '#E8F3F7',
    'color-text-secondary': '#A8C1CD',
    'color-danger': dark['color-danger'],
    'color-warning': dark['color-warning'],
  })
  expect(contrastRatio('#FFFFFF', '#000000')).toBe(21)
  expect(contrastRatio('rgba(255,255,255,0.5)', '#000000')).toBeCloseTo(5.28)
})

test('gives every built-in theme a distinct, legible track palette and redaction ink', () => {
  const hex = /^#[\da-f]{6}$/i
  const palettes = new Set<string>()
  for (const theme of BuiltInThemes) {
    const { trackColors = [], colors } = theme
    expect(colors.redaction, theme.id).toMatch(hex)
    expect(trackColors, theme.id).toHaveLength(8)
    palettes.add(trackColors.join(' ').toLowerCase())
    const workspace = resolveThemeTokens(theme)['color-bg-primary']
    trackColors.forEach((ink, index) => {
      const slot = `${theme.id} track slot ${index + 1}`
      expect(ink, slot).toMatch(hex)
      // Match the normal .waveform-clip background in globals.css.
      const fill = [1, 3, 5]
        .map((start) => {
          const trackChannel = Number.parseInt(ink.slice(start, start + 2), 16)
          const workspaceChannel = Number.parseInt(workspace.slice(start, start + 2), 16)
          const mixedChannel = Math.round(trackChannel * 0.07 + workspaceChannel * 0.93)
          return mixedChannel.toString(16).padStart(2, '0')
        })
        .join('')
      expect(contrastRatio(ink, `#${fill}`), slot).toBeGreaterThanOrEqual(4.5)
    })
  }
  expect(palettes.size).toBe(12)
})

test('scans files independently, rejects duplicate IDs and keeps low-contrast themes selectable', async () => {
  await write('one.theme.json', theme('low-contrast', 'light', { 'main-text': '#FAF9FC' }))
  await write('reserved.theme.json', theme('plum-room'))
  await write('a.theme.json', theme('same'))
  await write('b.theme.json', theme('same'))
  await write('broken.theme.json', '{')
  await write('unknown.theme.json', theme('unknown', 'dark', { text: '#FFFFFF' }))
  await write('hex.theme.json', theme('bad-hex', 'dark', { 'main-text': '#FFF' }))
  await write('future.theme.json', { ...theme('future'), version: 2 })
  await write('huge.theme.json', 'x'.repeat(32 * 1024 + 1))
  await write('unrelated.json', '{')
  const result = await catalog.scan()
  expect(result.custom.map(({ id }) => id)).toEqual(['low-contrast'])
  expect(result.warnings).toContainEqual({
    filename: 'one.theme.json',
    foreground: 'main-text',
    background: 'panel',
    ratio: 1,
  })
  expect(result.issues).toEqual(
    expect.arrayContaining([
      { filename: 'reserved.theme.json', reason: 'duplicate', detail: 'plum-room' },
      { filename: 'a.theme.json', reason: 'duplicate', detail: 'same' },
      { filename: 'b.theme.json', reason: 'duplicate', detail: 'same' },
      { filename: 'broken.theme.json', reason: 'json' },
      { filename: 'unknown.theme.json', reason: 'role', detail: 'text' },
      { filename: 'hex.theme.json', reason: 'hex', detail: 'main-text' },
      { filename: 'future.theme.json', reason: 'version' },
      { filename: 'huge.theme.json', reason: 'size' },
    ]),
  )
  expect(result.issues).toHaveLength(8)
})

test('accepts the v1 extensions, warns about their rendered roles, and rejects malformed arrays', async () => {
  const trackColors = Array.from({ length: 8 }, () => '#1C1C1F')
  await write('palette.theme.json', {
    ...theme('palette', 'dark', { redaction: '#151516', waveform: '#FFFFFF' }),
    trackColors,
  })
  await write('short.theme.json', { ...theme('short'), trackColors: trackColors.slice(1) })
  await write('invalid-slot.theme.json', {
    ...theme('invalid-slot'),
    trackColors: ['blue', ...trackColors.slice(1)],
  })
  await write(
    'invalid-redaction.theme.json',
    theme('invalid-redaction', 'light', { redaction: '#FFFF' }),
  )
  const result = await catalog.scan()
  expect(result.custom).toMatchObject([
    { id: 'palette', colors: { redaction: '#151516' }, trackColors },
  ])
  expect(result.issues).toEqual(
    expect.arrayContaining([
      { filename: 'short.theme.json', reason: 'trackColors' },
      { filename: 'invalid-slot.theme.json', reason: 'hex', detail: 'trackColors[1]' },
      { filename: 'invalid-redaction.theme.json', reason: 'hex', detail: 'redaction' },
    ]),
  )
  expect(result.warnings).toContainEqual(
    expect.objectContaining({ foreground: 'redaction', background: 'workspace', ratio: 1 }),
  )
  expect(
    result.warnings
      .filter((warning) => warning.foreground === 'track')
      .map(({ trackSlot }) => trackSlot),
  ).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  expect(result.warnings.some((warning) => warning.foreground === 'waveform')).toBe(false)
})

test('installs a mixed batch without overwriting an existing ID, destination, or source', async () => {
  const folder = vi.fn(async () => '')
  await catalog.openFolder(folder)
  expect(folder).toHaveBeenCalledExactlyOnceWith(themesPath)
  const existing = await write('old-name.theme.json', theme('installed'))
  const destination = await write('taken.theme.json', 'invalid contents')
  const imported = Buffer.from(JSON.stringify(theme('new-theme', 'light')))
  const result = await catalog.installFiles([
    { name: 'elsewhere.theme.json', bytes: imported },
    { name: 'duplicate.theme.json', bytes: Buffer.from(JSON.stringify(theme('installed'))) },
    { name: 'taken.theme.json', bytes: Buffer.from(JSON.stringify(theme('taken'))) },
    { name: 'broken.theme.json', bytes: Buffer.from('{') },
  ])
  expect(result.install).toEqual({
    count: 1,
    warnings: [],
    issues: [
      { filename: 'broken.theme.json', reason: 'json' },
      { filename: 'duplicate.theme.json', reason: 'duplicate', detail: 'installed' },
      { filename: 'taken.theme.json', reason: 'destination' },
    ],
  })
  expect(await fs.readFile(join(themesPath, 'new-theme.theme.json'))).toEqual(imported)
  expect(await fs.readFile(existing, 'utf8')).toBe(JSON.stringify(theme('installed')))
  expect(await fs.readFile(destination, 'utf8')).toBe('invalid contents')
  const source = join(directory, 'native.theme.json')
  await fs.writeFile(source, JSON.stringify(theme('native')))
  expect((await catalog.installNativePaths([source])).install?.count).toBe(1)
  expect(await fs.readFile(source, 'utf8')).toBe(JSON.stringify(theme('native')))
})

test('retains selected identity on update, serializes selection, and explains a durable fallback', async () => {
  const path = await write('custom.theme.json', theme('off-air', 'light'))
  const store = new AppPreferencesStore(preferencesPath, () => ['en'], catalog)
  expect((await store.read()).themes?.custom[0].id).toBe('off-air')
  await store.setTheme('off-air')
  expect(
    (await new AppPreferencesStore(preferencesPath, () => [], new ThemeCatalog(themesPath)).read())
      .themeId,
  ).toBe('off-air')
  await write('custom.theme.json', {
    ...theme('off-air', 'light', { waveform: '#031425' }),
    name: 'Off Air',
  })
  expect(await store.refreshThemes()).toMatchObject({
    themeId: 'off-air',
    themes: { custom: [{ id: 'off-air', name: 'Off Air', colors: { waveform: '#031425' } }] },
  })
  await fs.writeFile(path, '{')
  const refresh = store.refreshThemes()
  const unavailable = store.setTheme('off-air')
  await expect(unavailable).rejects.toThrow('not available')
  expect(await refresh).toMatchObject({
    themeId: 'light',
    themes: { fallback: { id: 'off-air', base: 'light', reason: 'invalid', saveFailed: false } },
  })
  await fs.unlink(path)
  const files = [
    { name: 'again.theme.json', bytes: Buffer.from(JSON.stringify(theme('off-air', 'light'))) },
  ]
  expect(await store.installThemes(files)).toMatchObject({
    themeId: 'light',
    themes: { install: { count: 1 } },
  })
  expect(
    (await new AppPreferencesStore(preferencesPath, () => [], new ThemeCatalog(themesPath)).read())
      .themeId,
  ).toBe('light')
})

test('preserves the last catalog on directory errors and retries a failed fallback save', async () => {
  const file = await write('base.theme.json', theme('selected', 'light'))
  const report = vi.fn()
  const store = new AppPreferencesStore(preferencesPath, () => ['en'], catalog, report)
  await store.setTheme('selected')
  await fs.rename(themesPath, join(directory, 'parked'))
  await fs.writeFile(themesPath, 'not a directory')
  expect(await store.refreshThemes()).toMatchObject({
    themeId: 'selected',
    themes: { scanFailed: true, custom: [{ id: 'selected' }] },
  })
  await fs.unlink(themesPath)
  await fs.rename(join(directory, 'parked'), themesPath)
  await fs.unlink(file)
  const backup = join(directory, 'saved-preferences')
  await fs.rename(preferencesPath, backup)
  await fs.mkdir(preferencesPath)
  expect(await store.refreshThemes()).toMatchObject({
    themeId: 'light',
    themes: { fallback: { reason: 'missing', saveFailed: true } },
  })
  expect(report).toHaveBeenCalledOnce()
  await fs.rmdir(preferencesPath)
  await fs.rename(backup, preferencesPath)
  expect(await store.refreshThemes()).toMatchObject({
    themeId: 'light',
    themes: { fallback: { saveFailed: false } },
  })
  expect(JSON.parse(await fs.readFile(preferencesPath, 'utf8')).themeId).toBe('light')
})
