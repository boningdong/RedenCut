import { classifyProbe } from './RuntimeProbe.mjs'

// A test oracle for the outer installer, with no filesystem, process or network operations.
export const status = Object.freeze({
  continue: 0,
  cancel: 1602,
  restart: 3010,
  unmet: 5101,
  infrastructure: 5102,
  download: 5103,
  trust: 5104,
  servicing: 5105,
  reboot: 5106,
})

function trusted(receipt) {
  return (
    receipt?.directHttps === true &&
    receipt.size === true &&
    receipt.digest === true &&
    receipt.packageIdentity === true &&
    receipt.terms === true &&
    Array.isArray(receipt.signatures) &&
    receipt.signatures.length > 0 &&
    Array.from(receipt.signatures).every(
      (signature) =>
        signature?.microsoft === true &&
        signature.signingChain === true &&
        signature.timestampChain === true &&
        signature.revocation === 'good',
    )
  )
}

function service(input, events) {
  events.push('launch')
  if (input.result === 'launch-error') return status.infrastructure
  if (input.terminated !== true) {
    events.push('wait-for-exit')
    return status.servicing
  }
  events.push('exited')
  switch (input.result) {
    case 'denied':
    case 1602:
      return status.cancel
    case 3010:
      return status.restart
    case 1641:
      return status.reboot
    case 0:
    case 'verified-benign-race':
      events.push('postcheck')
      return classifyProbe(input.after) === 'compatible' ? status.continue : status.servicing
    default:
      return status.servicing
  }
}

function acquire(input, action, events) {
  events.push('progress')
  if (input.transfer === 'cancel') return status.cancel
  if (input.transfer === 'redirect' || input.transfer === 'oversize') return status.trust
  if (input.transfer !== 'complete') return status.download
  events.push('verify')
  if (input.verifyCancelled) return status.cancel
  if (!trusted(input.receipt)) return status.trust

  events.push('recheck')
  const current = classifyProbe(input.beforeLaunch)
  if (current === 'error' || input.controllerReleased !== true) return status.infrastructure
  if (current === 'compatible') return status.continue
  if (current !== action || input.installOnly !== true) return status.unmet
  if (input.lockedIdentity !== true) return status.trust
  return service(input, events)
}

function decide(input, events) {
  if (input.operation === 'uninstall') return status.continue
  if (!['fresh', 'upgrade', 'reinstall'].includes(input.operation)) return status.infrastructure
  events.push('probe')
  const action = classifyProbe(input.initial)
  if (action === 'error') return status.infrastructure
  if (action === 'compatible') return status.continue
  if (action === 'guidance' || input.silent !== false || input.desktop !== true) return status.unmet

  events.push('prompt-default-cancel')
  if (input.response !== 'download-and-open') return status.cancel
  return acquire(input, action, events)
}

export function evaluateGate(input) {
  const events = []
  const code = decide(input, events)
  if (events.includes('progress') && !events.includes('wait-for-exit')) events.push('cleanup')
  return { code, events }
}
