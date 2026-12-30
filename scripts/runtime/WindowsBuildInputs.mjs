import { resolve } from 'node:path'
import { downloadRuntimeSource } from './DownloadRuntimeSource.mjs'

export function validateWindowsInputs(component, inputs) {
  for (const [name, pin] of Object.entries(inputs)) {
    if (
      !pin?.version ||
      !pin.archive ||
      !pin.url?.startsWith('https://') ||
      !/^[a-f0-9]{64}$/.test(pin.sha256)
    ) {
      throw new Error(`Missing Windows ${component} pin: ${name}`)
    }
  }
  return inputs
}

export async function downloadWindowsInputs(projectRoot, inputs) {
  const downloads = resolve(projectRoot, '.runtime', 'build-cache', 'downloads')
  const archives = {}
  for (const [name, pin] of Object.entries(inputs)) {
    archives[name] = await downloadRuntimeSource(pin, downloads)
    console.log(pin.archive, pin.sha256)
  }
  return archives
}
