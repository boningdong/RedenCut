import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { resolveModelsPath } from './ModelsPath'

it('shares the macOS application root and applies explicit, environment, then userData precedence', () => {
  const defaults = { platform: 'darwin' as const, home: '/home/developer', environment: {} }
  expect(resolveModelsPath(defaults)).toBe(
    resolve('/home/developer/Library/Application Support/RedenCut/models'),
  )
  expect(resolveModelsPath({ ...defaults, userData: '/isolated' })).toBe(
    resolve('/isolated/models'),
  )
  expect(
    resolveModelsPath({
      ...defaults,
      userData: '/isolated',
      environment: { REDENCUT_MODELS_PATH: '/shared models' },
    }),
  ).toBe(resolve('/shared models'))
  expect(
    resolveModelsPath({
      ...defaults,
      modelsPath: '/explicit',
      environment: { REDENCUT_MODELS_PATH: '/shared' },
    }),
  ).toBe(resolve('/explicit'))
})
