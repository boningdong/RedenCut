// Fictional tuples for exercising ordering only. No Windows registry schema is assumed.
const minimum = {
  registration: [14, 10, 5, 0],
  msvcp: [14, 10, 3, 0],
  vcomp: [14, 9, 12, 0],
}

function compare(version, floor) {
  if (!Array.isArray(version) || version.length !== 4 || version[0] !== 14) return null
  let difference = 0
  for (const [index, value] of version.entries()) {
    if (!Number.isInteger(value) || value < 0 || value > 65535) return null
    difference ||= value - floor[index]
  }
  return difference
}

function systemComponent(file) {
  return file?.machine === 'amd64' && file.ordinary === true && file.loadedFrom === 'system'
}

// null means confirmed absent. Missing evidence must never count as absence.
export function classifyProbe(probe) {
  if (probe?.exited !== true || probe.released !== true) return 'error'
  if (probe.os !== 'amd64' || probe.helper !== 'amd64' || probe.view !== 'authoritative')
    return 'guidance'

  const { registration, msvcp, vcomp } = probe
  if (registration === null && msvcp === null && vcomp === null) return 'install'
  if (registration?.installed !== true || !systemComponent(msvcp) || !systemComponent(vcomp))
    return 'guidance'

  const differences = Object.entries(minimum).map(([key, floor]) =>
    compare(probe[key].version, floor),
  )
  if (differences.includes(null)) return 'guidance'
  if (differences.every((value) => value >= 0)) return 'compatible'
  if (differences.every((value) => value < 0) && probe.safeUpgrade === true) return 'upgrade'
  return 'guidance'
}
