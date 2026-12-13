import { create } from 'zustand'
import { useThemeStore } from './theme.store'
import type { AppPreferencesSnapshot } from '@shared/appPreferences.types'
import type { LocalePreference } from '@shared/i18n/locale.types'
import type { IElectronAPI } from '@shared/ipc.types'
import { BuiltInThemes } from '@shared/themes/ThemePalettes'
import { useThemeResultStore } from './ThemeResultStore'

type SaveFailure =
  'save-language' | 'save-theme' | 'save-preferences' | 'skip-onboarding' | 'complete-onboarding'

interface LocaleState extends AppPreferencesSnapshot {
  hydrated: boolean
  pending: boolean
  error: {
    reason: 'load-preferences' | SaveFailure
  } | null
  hydrate: () => Promise<void>
  applySnapshot: (snapshot: AppPreferencesSnapshot) => void
  setLocale: (preference: LocalePreference) => Promise<void>
  setTheme: (theme: AppPreferencesSnapshot['themeId']) => Promise<void>
  setFeaturePreferences: (features: {
    textEditingEnabled?: boolean
    speakerRecognitionEnabled?: boolean
  }) => Promise<void>
  setOnboardingDisposition: (
    disposition: AppPreferencesSnapshot['onboardingDisposition'],
  ) => Promise<void>
  dispose: () => void
}

export function createLocaleStore(getApi: () => IElectronAPI['appPreferences']) {
  let unsubscribe: (() => void) | null = null
  let hydration: Promise<void> | null = null
  let saveQueue = Promise.resolve()
  let pendingCount = 0
  let lifecycle = 0

  return create<LocaleState>()((set, get) => {
    const apply = (snapshot: AppPreferencesSnapshot) => {
      if (snapshot.revision < get().revision) return
      set({
        ...snapshot,
        themeBase: snapshot.themeBase,
        themeFilename: snapshot.themeFilename,
        themes: snapshot.themes,
        error: null,
      })
      const theme =
        BuiltInThemes.find((entry) => entry.id === snapshot.themeId) ??
        snapshot.themes?.custom.find((entry) => entry.id === snapshot.themeId) ??
        BuiltInThemes.find((entry) => entry.id === snapshot.themeBase) ??
        BuiltInThemes[0]
      useThemeStore.getState().setTheme(theme)
      if (snapshot.themeFileResult) useThemeResultStore.getState().receive(snapshot.themeFileResult)
    }
    const save = (operation: () => Promise<AppPreferencesSnapshot>, reason: SaveFailure) => {
      const generation = lifecycle
      pendingCount += 1
      set({ pending: true, error: null })
      saveQueue = saveQueue.then(async () => {
        if (generation !== lifecycle) return
        try {
          const snapshot = await operation()
          if (generation === lifecycle) apply(snapshot)
        } catch {
          if (generation === lifecycle) set({ error: { reason } })
        } finally {
          if (generation === lifecycle) {
            pendingCount -= 1
            set({ pending: pendingCount > 0 })
          }
        }
      })
      return saveQueue
    }
    return {
      themeId: 'dark',
      whisperModelId: 'transcription-default',
      themePreferenceSet: false,
      textEditingEnabled: true,
      speakerRecognitionEnabled: true,
      onboardingDisposition: 'pending',
      preference: 'system',
      resolvedLocale: 'en',
      revision: -1,
      warning: null,
      hydrated: false,
      pending: false,
      error: null,
      applySnapshot: apply,
      hydrate: () => {
        if (hydration) return hydration
        const generation = lifecycle
        const revision = get().revision
        const api = getApi()
        if (!unsubscribe)
          unsubscribe = api.onChanged((snapshot) => {
            if (generation === lifecycle) apply(snapshot)
          })
        hydration = api
          .get()
          .then(async (snapshot) => {
            if (generation !== lifecycle) return
            apply(snapshot)
            const legacy = localStorage.getItem('theme')
            if (!snapshot.themePreferenceSet && (legacy === 'dark' || legacy === 'light')) {
              try {
                const migrated = await api.migrateTheme(legacy)
                if (generation === lifecycle) apply(migrated)
                localStorage.removeItem('theme')
              } catch {
                if (generation === lifecycle) set({ error: { reason: 'save-theme' } })
              }
            }
          })
          .catch(() => {
            if (generation === lifecycle && get().revision === revision)
              set({ error: { reason: 'load-preferences' } })
          })
          .finally(() => {
            if (generation !== lifecycle) return
            set({ hydrated: true })
            hydration = null
          })
        return hydration
      },
      setLocale: (preference) => save(() => getApi().setLocale(preference), 'save-language'),
      setTheme: (theme) => save(() => getApi().setTheme(theme), 'save-theme'),
      setFeaturePreferences: (features) =>
        save(() => getApi().setFeaturePreferences(features), 'save-preferences'),
      setOnboardingDisposition: (value) =>
        save(
          () => getApi().setOnboardingDisposition(value),
          value === 'skipped' ? 'skip-onboarding' : 'complete-onboarding',
        ),
      dispose: () => {
        lifecycle += 1
        unsubscribe?.()
        unsubscribe = null
        hydration = null
        pendingCount = 0
        set({ pending: false })
      },
    }
  })
}
export const useLocaleStore = createLocaleStore(() => window.electronAPI.appPreferences)
