import { join } from 'node:path'

const removedVariables = ['PYTHONHOME', 'PYTHONUSERBASE', 'PYTHONPATH']

export function createSanitizedRuntimeEnvironment(sourceEnvironment = process.env) {
  const environment = { ...sourceEnvironment }
  for (const variable of Object.keys(environment)) {
    if (removedVariables.includes(variable.toUpperCase()) || /^(?:LD_|DYLD_)/.test(variable))
      delete environment[variable]
  }
  return environment
}

export function createManagedPythonEnvironment(runtimeRoot, sourceEnvironment = process.env) {
  const environment = createSanitizedRuntimeEnvironment(sourceEnvironment)
  environment.PYTHONNOUSERSITE = '1'
  environment.PYTHONDONTWRITEBYTECODE = '1'
  if (process.platform === 'win32') {
    for (const key of Object.keys(environment)) {
      if (/^(path|nltk_data|pythonutf8|pyannote_metrics_enabled)$/i.test(key))
        delete environment[key]
    }
    environment.PYTHONUTF8 = '1'
    environment.PYANNOTE_METRICS_ENABLED = '0'
  }
  environment.PATH = join(runtimeRoot, 'bin')
  environment.NLTK_DATA = join(runtimeRoot, 'nltk_data')
  return environment
}

/**
 * Developer-only environment for offline alignment checks, not application inference.
 * The caller supplies a fresh temporary directory and separately blocks network access.
 */
export function createOfflineAlignmentCheckEnvironment(
  runtimeRoot,
  temporaryDirectory,
  sourceEnvironment = process.env,
) {
  const environment = createManagedPythonEnvironment(runtimeRoot, sourceEnvironment)
  for (const key of Object.keys(environment)) {
    if (
      /^(HF_|HUGGINGFACE_|TRANSFORMERS_|PYTORCH_)/.test(key) ||
      /TOKEN|SECRET|PASSWORD/i.test(key)
    )
      delete environment[key]
  }
  return {
    ...environment,
    HOME: temporaryDirectory,
    ...(process.platform === 'win32' ? { USERPROFILE: temporaryDirectory } : {}),
    HF_HOME: join(temporaryDirectory, 'hf'),
    XDG_CACHE_HOME: join(temporaryDirectory, 'cache'),
    TORCH_HOME: join(temporaryDirectory, 'torch'),
    HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
    HF_HUB_DISABLE_IMPLICIT_TOKEN: '1',
    MPLCONFIGDIR: join(temporaryDirectory, 'matplotlib'),
  }
}
