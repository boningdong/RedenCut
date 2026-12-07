import { constants } from 'node:fs'
import * as fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import { BuiltInThemes, contrastRatio, previewThemeColors } from '../../shared/themes/ThemePalettes'
import {
  ThemeColorRoles,
  ThemeDropMaxFiles,
  ThemeFileMaxBytes,
  ThemeFileSchema,
  ThemeFileSuffix,
  type DroppedThemeFile,
  type ThemeCatalogSnapshot,
  type ThemeContrastWarning,
  type ThemeDescriptor,
  type ThemeIssue,
} from '../../shared/themes/ThemeTypes'

interface ParsedTheme {
  filename: string
  theme: ThemeDescriptor
  bytes: Uint8Array
}

const builtInIds = new Set(BuiltInThemes.map(({ id }) => id))
const allowedRoles = new Set<string>(ThemeColorRoles)
const contrastPairs = [
  ...(['workspace', 'panel', 'raised'] as const).flatMap((background) =>
    (['main-text', 'secondary-text', 'accent'] as const).map(
      (foreground) => [foreground, background, foreground === 'accent' ? 3 : 4.5] as const,
    ),
  ),
  ['playhead', 'panel', 3],
  ['playhead', 'workspace', 3],
] as const

export class ThemeCatalog {
  private entries = new Map<string, string>()
  private seenIds = new Set<string>()
  private snapshot: ThemeCatalogSnapshot = {
    custom: [],
    issues: [],
    warnings: [],
    scanFailed: false,
  }

  constructor(private readonly directory: string) {}

  filename(id: string): string | undefined {
    return this.entries.get(id)
  }

  async openFolder(openPath: (path: string) => Promise<string>): Promise<void> {
    await this.ensureDirectory()
    if (await openPath(this.directory)) throw new Error('Could not open the themes directory')
  }

  async scan(): Promise<ThemeCatalogSnapshot> {
    let filenames: string[]
    try {
      await this.assertDirectory()
      filenames = (await fs.readdir(this.directory))
        .filter((name) => name.endsWith(ThemeFileSuffix))
        .sort()
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') return { ...this.snapshot, scanFailed: true }
      filenames = []
    }
    const candidates: ParsedTheme[] = []
    const issues: ThemeIssue[] = []
    for (const filename of filenames) {
      const file = isThemeFilename(filename)
        ? await readCandidate(join(this.directory, filename), filename)
        : { name: filename }
      const parsed = parseCandidate(file)
      if ('theme' in parsed) candidates.push(parsed)
      else issues.push(parsed)
    }
    this.seenIds = new Set(candidates.map(({ theme }) => theme.id))
    const entries = uniqueThemes(candidates, builtInIds, issues)
    this.entries = new Map(entries.map(({ filename, theme }) => [theme.id, filename]))
    this.snapshot = {
      custom: entries.map(({ theme }) => theme),
      warnings: entries.flatMap(contrastWarnings),
      issues,
      scanFailed: false,
    }
    return this.snapshot
  }

  async installFiles(files: readonly DroppedThemeFile[]): Promise<ThemeCatalogSnapshot> {
    const before = await this.scan()
    const candidates: ParsedTheme[] = []
    const issues: ThemeIssue[] = []
    for (const file of files) {
      const parsed = parseCandidate(file)
      if ('theme' in parsed) candidates.push(parsed)
      else issues.push(parsed)
    }
    const accepted = uniqueThemes(candidates, new Set([...builtInIds, ...this.seenIds]), issues)
    const installedNames = new Set<string>()
    for (const entry of accepted) {
      try {
        if (before.scanFailed) throw new Error('Catalog unavailable')
        await this.publish(entry)
        installedNames.add(`${entry.theme.id}${ThemeFileSuffix}`)
      } catch (error) {
        issues.push({
          filename: entry.filename,
          reason: errorCode(error) === 'EEXIST' ? 'destination' : 'write',
        })
      }
    }
    const current = installedNames.size ? await this.scan() : before
    const warnings = current.warnings.filter(({ filename }) => installedNames.has(filename))
    return { ...current, install: { count: installedNames.size, issues, warnings } }
  }

  async installNativePaths(paths: readonly string[]): Promise<ThemeCatalogSnapshot> {
    const files: DroppedThemeFile[] = []
    for (const path of paths.slice(0, ThemeDropMaxFiles)) {
      const name = basename(path)
      files.push(isThemeFilename(name) ? await readCandidate(path, name) : { name })
    }
    return this.installFiles(files)
  }

  private async publish({ theme, bytes }: ParsedTheme): Promise<void> {
    await this.ensureDirectory()
    const staged = join(this.directory, `.${randomUUID()}.tmp`)
    const handle = await fs.open(staged, 'wx', 0o600)
    try {
      try {
        await handle.writeFile(bytes)
      } finally {
        await handle.close()
      }
      // Linking the complete file publishes atomically without replacing an existing name.
      await fs.link(staged, join(this.directory, `${theme.id}${ThemeFileSuffix}`))
    } finally {
      await fs.unlink(staged).catch(() => undefined)
    }
  }

  private async ensureDirectory(): Promise<void> {
    await fs.mkdir(this.directory, { recursive: true })
    await this.assertDirectory()
  }

  private async assertDirectory(): Promise<void> {
    if (!(await fs.lstat(this.directory)).isDirectory())
      throw new Error('Themes folder is not a regular directory')
  }
}

function isThemeFilename(name: string): boolean {
  return (
    name.endsWith(ThemeFileSuffix) &&
    basename(name) === name &&
    !name.includes('\\') &&
    !Array.from(name).some((character) => character.charCodeAt(0) < 32)
  )
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

async function readCandidate(path: string, name: string): Promise<DroppedThemeFile> {
  try {
    if (!(await fs.lstat(path)).isFile()) return { name, failure: 'unreadable' }
    const handle = await fs.open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
    try {
      const info = await handle.stat()
      if (!info.isFile()) return { name, failure: 'unreadable' }
      if (info.size > ThemeFileMaxBytes) return { name, failure: 'size' }
      const bytes = Buffer.alloc(ThemeFileMaxBytes + 1)
      let length = 0
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length)
        if (!bytesRead) break
        length += bytesRead
      }
      if (length > ThemeFileMaxBytes) return { name, failure: 'size' }
      return { name, bytes: bytes.subarray(0, length) }
    } finally {
      await handle.close()
    }
  } catch {
    return { name, failure: 'unreadable' }
  }
}

function parseCandidate({
  name: filename,
  bytes,
  failure,
}: DroppedThemeFile): ParsedTheme | ThemeIssue {
  if (!isThemeFilename(filename)) return { filename, reason: 'filename' }
  if (!bytes) return { filename, reason: failure ?? 'unreadable' }
  if (bytes.length > ThemeFileMaxBytes) return { filename, reason: 'size' }
  let input: unknown
  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return { filename, reason: 'json' }
  }
  if (input && typeof input === 'object' && 'version' in input && input.version !== 1)
    return { filename, reason: 'version' }
  const result = ThemeFileSchema.safeParse(input)
  if (!result.success) {
    for (const issue of result.error.issues) {
      if (issue.path[0] === 'trackColors') {
        const index = issue.path[1]
        return typeof index === 'number'
          ? { filename, reason: 'hex', detail: `trackColors[${index + 1}]` }
          : { filename, reason: 'trackColors' }
      }
      const role = issue.path[1]
      if (issue.path[0] !== 'colors') continue
      if (issue.code === 'unrecognized_keys')
        return { filename, reason: 'role', detail: issue.keys[0] }
      if (typeof role === 'string' && allowedRoles.has(role))
        return { filename, reason: 'hex', detail: role }
    }
    return { filename, reason: 'format' }
  }
  const { id, name, base, colors, trackColors } = result.data
  return {
    filename,
    bytes,
    theme: { id, name: name.trim(), base, colors, trackColors, source: 'custom' },
  }
}

function uniqueThemes(
  candidates: ParsedTheme[],
  reserved: Set<string>,
  issues: ThemeIssue[],
): ParsedTheme[] {
  const counts = new Map<string, number>()
  for (const { theme } of candidates) counts.set(theme.id, (counts.get(theme.id) ?? 0) + 1)
  return candidates.filter(({ filename, theme }) => {
    if (!reserved.has(theme.id) && counts.get(theme.id) === 1) return true
    issues.push({ filename, reason: 'duplicate', detail: theme.id })
    return false
  })
}

function contrastWarnings({ filename, theme }: ParsedTheme): ThemeContrastWarning[] {
  const colors = previewThemeColors(theme)
  const warnings: ThemeContrastWarning[] = []
  function check(
    foreground: ThemeContrastWarning['foreground'],
    color: string,
    background: 'workspace' | 'panel' | 'raised',
    minimum: number,
    trackSlot?: number,
  ) {
    const ratio = contrastRatio(color, colors[background])
    if (ratio < minimum) warnings.push({ filename, foreground, background, ratio, trackSlot })
  }
  for (const [foreground, background, minimum] of contrastPairs)
    check(foreground, colors[foreground], background, minimum)
  if (theme.colors.redaction) check('redaction', theme.colors.redaction, 'workspace', 3)
  theme.trackColors?.forEach((color, index) => check('track', color, 'panel', 3, index + 1))
  return warnings
}
