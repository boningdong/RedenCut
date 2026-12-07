import * as fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import {
  LocalePreferenceSchema,
  OnboardingDispositionSchema,
  FeaturePreferencesSchema,
  type ThemeId,
  type OnboardingDisposition,
  type FeaturePreferences,
  StoredAppPreferencesSchema,
  type AppPreferencesSnapshot,
} from '../../shared/appPreferences.types'
import type { LocalePreference } from '../../shared/i18n/locale.types'
import { resolveLocale } from '../../shared/i18n/resolveLocale'
import { BuiltInThemes } from '../../shared/themes/ThemePalettes'
import {
  ThemeBaseSchema,
  ThemeIdSchema,
  type DroppedThemeFile,
  type ThemeCatalogSnapshot,
  type ThemeFileResult,
} from '../../shared/themes/ThemeTypes'
import type { ThemeCatalog } from './ThemeCatalog'

export class AppPreferencesStore {
  private readonly listeners = new Set<(snapshot: AppPreferencesSnapshot) => void>()

  subscribe(listener: (snapshot: AppPreferencesSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private writes: Promise<void> = Promise.resolve()
  private hydration: Promise<void> | null = null
  private themeMetadataNeedsSave = false
  private themeResultId = 0
  private snapshot: AppPreferencesSnapshot = {
    whisperModelId: 'transcription-default',
    themeId: 'dark',
    themePreferenceSet: false,
    textEditingEnabled: true,
    speakerRecognitionEnabled: true,
    onboardingDisposition: 'pending',
    preference: 'system',
    resolvedLocale: 'en',
    revision: 0,
    warning: null,
  }

  constructor(
    private readonly filePath: string,
    private readonly getSystemLanguages: () => readonly string[],
    private readonly themes?: ThemeCatalog,
    private readonly reportError: (error: unknown) => void = () => {},
  ) {}

  getSnapshot(): AppPreferencesSnapshot {
    return this.snapshot.themes ? structuredClone(this.snapshot) : { ...this.snapshot }
  }

  async read(): Promise<AppPreferencesSnapshot> {
    // A read observes all previously admitted writes, including failed writes.
    await this.writes
    await this.hydrate()
    return this.getSnapshot()
  }

  setLocale(input: LocalePreference): Promise<AppPreferencesSnapshot> {
    const parsed = LocalePreferenceSchema.safeParse(input)
    if (!parsed.success) return Promise.reject(parsed.error)
    return this.update({ preference: parsed.data })
  }

  setWhisperModel(whisperModelId: string): Promise<AppPreferencesSnapshot> {
    return this.update({ whisperModelId })
  }

  setTheme(input: ThemeId): Promise<AppPreferencesSnapshot> {
    return this.selectTheme(ThemeIdSchema.parse(input), false)
  }

  migrateTheme(input: ThemeId): Promise<AppPreferencesSnapshot> {
    return this.selectTheme(ThemeBaseSchema.parse(input), true)
  }

  refreshThemes(): Promise<AppPreferencesSnapshot> {
    return this.updateCatalog('refresh', (catalog) => catalog.scan())
  }

  installThemes(files: readonly DroppedThemeFile[]): Promise<AppPreferencesSnapshot> {
    return this.updateCatalog('install', (catalog) => catalog.installFiles(files))
  }

  installNativeThemes(paths: readonly string[]): Promise<AppPreferencesSnapshot> {
    return this.updateCatalog('install', (catalog) => catalog.installNativePaths(paths))
  }

  private updateCatalog(
    kind: 'refresh' | 'install',
    operation: (catalog: ThemeCatalog) => Promise<ThemeCatalogSnapshot>,
  ) {
    return this.enqueue(async () => {
      if (!this.themes) return this.getSnapshot()
      const next = await this.reconcileCatalog(await operation(this.themes))
      next.themeFileResult = this.themeResult(kind, next)
      return this.publish({ ...next, revision: this.snapshot.revision + 1 })
    })
  }

  private themeResult(
    kind: ThemeFileResult['kind'],
    next: AppPreferencesSnapshot,
  ): ThemeFileResult | undefined {
    const themes = next.themes!
    const fallback =
      kind !== 'install' || themes.fallback !== this.snapshot.themes?.fallback
        ? themes.fallback
        : undefined
    const issues = themes.install?.issues ?? themes.issues
    const warnings = themes.install?.warnings ?? themes.warnings
    if (kind === 'startup' && !issues.length && !warnings.length && !themes.scanFailed && !fallback)
      return undefined
    return {
      id: ++this.themeResultId,
      kind,
      issues,
      warnings,
      scanFailed: themes.scanFailed,
      ...(themes.install
        ? { installed: themes.install.count, skipped: themes.install.issues.length }
        : {}),
      fallback,
    }
  }

  private selectTheme(id: ThemeId, migration: boolean): Promise<AppPreferencesSnapshot> {
    return this.enqueue(async () => {
      if (migration && this.snapshot.themePreferenceSet) return this.getSnapshot()
      const theme = this.findTheme(id, this.snapshot.themes)
      if (!theme) throw new Error('Theme is not available')
      const next = this.withSelection(
        this.snapshot,
        theme.id,
        theme.base,
        this.themes?.filename(id),
      )
      if (next.themes) next.themes = { ...next.themes, fallback: undefined }
      return this.commit(next)
    })
  }

  setFeaturePreferences(input: FeaturePreferences): Promise<AppPreferencesSnapshot> {
    return this.update(FeaturePreferencesSchema.parse(input))
  }

  setOnboardingDisposition(input: OnboardingDisposition): Promise<AppPreferencesSnapshot> {
    return this.update({ onboardingDisposition: OnboardingDispositionSchema.parse(input) })
  }

  private update(
    patch: Partial<
      Pick<
        AppPreferencesSnapshot,
        | 'whisperModelId'
        | 'preference'
        | 'textEditingEnabled'
        | 'speakerRecognitionEnabled'
        | 'onboardingDisposition'
      >
    >,
  ): Promise<AppPreferencesSnapshot> {
    return this.enqueue(() => this.commit({ ...this.snapshot, ...patch }))
  }

  private enqueue(run: () => Promise<AppPreferencesSnapshot>): Promise<AppPreferencesSnapshot> {
    const operation = this.writes.then(async () => {
      await this.hydrate()
      return run()
    })
    this.writes = operation.then(
      () => undefined,
      () => undefined,
    )
    return operation
  }

  private async commit(next: AppPreferencesSnapshot): Promise<AppPreferencesSnapshot> {
    next.resolvedLocale = resolveLocale(
      next.preference,
      next.preference === 'system' ? this.getSystemLanguages() : [],
    )
    next.revision++
    next.warning = null
    await this.persist(next)
    this.themeMetadataNeedsSave = false
    if (next.themes?.fallback?.saveFailed) {
      next.themes = { ...next.themes, fallback: { ...next.themes.fallback, saveFailed: false } }
    }
    return this.publish(next)
  }

  private publish(next: AppPreferencesSnapshot): AppPreferencesSnapshot {
    this.snapshot = next
    for (const listener of this.listeners) listener(this.getSnapshot())
    return this.getSnapshot()
  }

  private findTheme(id: ThemeId, catalog?: ThemeCatalogSnapshot) {
    return (
      BuiltInThemes.find((theme) => theme.id === id) ??
      catalog?.custom.find((theme) => theme.id === id)
    )
  }

  private withSelection(
    snapshot: AppPreferencesSnapshot,
    id: ThemeId,
    base: NonNullable<AppPreferencesSnapshot['themeBase']>,
    filename?: string,
  ): AppPreferencesSnapshot {
    const next = { ...snapshot, themeId: id, themePreferenceSet: true }
    delete next.themeBase
    delete next.themeFilename
    if (id !== base) next.themeBase = base
    if (filename) next.themeFilename = filename
    return next
  }

  private async reconcileCatalog(themes: ThemeCatalogSnapshot): Promise<AppPreferencesSnapshot> {
    const previous = this.snapshot
    const previousFallback = previous.themes?.fallback
    let next = { ...previous, themes: { ...themes, fallback: previousFallback } }
    if (themes.scanFailed) return next
    const active = this.findTheme(previous.themeId, themes)
    if (!active) {
      const invalid = themes.issues.some(
        (issue) =>
          issue.filename === previous.themeFilename ||
          (issue.reason === 'duplicate' && issue.detail === previous.themeId),
      )
      const base = previous.themeBase ?? 'dark'
      next = {
        ...this.withSelection(next, base, base),
        themes: {
          ...themes,
          fallback: {
            id: previous.themeId,
            base,
            reason: invalid ? 'invalid' : 'missing',
            saveFailed: false,
          },
        },
      }
    } else if (active.id !== active.base) {
      next = {
        ...this.withSelection(next, active.id, active.base, this.themes?.filename(active.id)),
        themes: next.themes,
      }
    }
    if (
      next.themeId === previous.themeId &&
      next.themeBase === previous.themeBase &&
      next.themeFilename === previous.themeFilename &&
      !this.themeMetadataNeedsSave
    )
      return next
    try {
      await this.persist(next)
      this.themeMetadataNeedsSave = false
      if (next.themes.fallback)
        next.themes.fallback = { ...next.themes.fallback, saveFailed: false }
    } catch (error) {
      this.reportError(error)
      this.themeMetadataNeedsSave = true
      if (next.themes.fallback) next.themes.fallback = { ...next.themes.fallback, saveFailed: true }
    }
    return next
  }

  private hydrate(): Promise<void> {
    if (!this.hydration) {
      this.hydration = this.load().catch((error: unknown) => {
        // Filesystem failures stay observable; a later request can retry loading.
        this.hydration = null
        throw error
      })
    }
    return this.hydration
  }

  private async load(): Promise<void> {
    let preference: LocalePreference = 'system'
    let stored: ReturnType<typeof StoredAppPreferencesSchema.parse> | undefined
    let warning: AppPreferencesSnapshot['warning'] = null
    let raw: string | undefined
    try {
      raw = await fs.readFile(this.filePath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (raw !== undefined) {
      let input: unknown
      try {
        input = JSON.parse(raw)
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        warning = 'invalid-preferences'
      }
      const parsed = StoredAppPreferencesSchema.safeParse(input)
      if (parsed.success) {
        stored = parsed.data
        preference = parsed.data.localePreference
      } else warning = 'invalid-preferences'
    }
    this.snapshot = {
      whisperModelId: stored?.whisperModelId ?? 'transcription-default',
      themeId: stored?.themeId ?? 'dark',
      ...(stored?.themeBase ? { themeBase: stored.themeBase } : {}),
      ...(stored?.themeFilename ? { themeFilename: stored.themeFilename } : {}),
      themePreferenceSet: stored?.themeId !== undefined,
      textEditingEnabled: stored?.textEditingEnabled ?? true,
      speakerRecognitionEnabled: stored?.speakerRecognitionEnabled ?? true,
      onboardingDisposition: stored?.onboardingDisposition ?? 'pending',
      preference,
      resolvedLocale: resolveLocale(
        preference,
        preference === 'system' ? this.getSystemLanguages() : [],
      ),
      revision: 0,
      warning,
    }
    if (this.themes) {
      const next = await this.reconcileCatalog(await this.themes.scan())
      next.themeFileResult = this.themeResult('startup', next)
      this.snapshot = next
    }
  }

  private async persist(snapshot: AppPreferencesSnapshot): Promise<void> {
    const directory = dirname(this.filePath)
    await fs.mkdir(directory, { recursive: true })
    const temporary = join(directory, `.${basename(this.filePath)}.${randomUUID()}.tmp`)
    // Cleanup is safe only after this write exclusively creates its temporary file.
    const handle = await fs.open(temporary, 'wx', 0o600)
    try {
      try {
        await handle.writeFile(
          JSON.stringify(
            {
              version: 1,
              whisperModelId: snapshot.whisperModelId,
              localePreference: snapshot.preference,
              ...(snapshot.themePreferenceSet ? { themeId: snapshot.themeId } : {}),
              ...(snapshot.themeBase ? { themeBase: snapshot.themeBase } : {}),
              ...(snapshot.themeFilename ? { themeFilename: snapshot.themeFilename } : {}),
              textEditingEnabled: snapshot.textEditingEnabled,
              speakerRecognitionEnabled: snapshot.speakerRecognitionEnabled,
              onboardingDisposition: snapshot.onboardingDisposition,
            },
            null,
            2,
          ) + '\n',
        )
      } finally {
        await handle.close()
      }
      await fs.rename(temporary, this.filePath)
    } catch (error) {
      try {
        await fs.rm(temporary, { force: true })
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'App preferences could not be saved or cleaned up.',
          { cause: cleanupError },
        )
      }
      throw error
    }
  }
}
