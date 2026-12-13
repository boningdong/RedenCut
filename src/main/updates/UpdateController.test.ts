import { expect, it, vi, afterEach } from 'vitest'
import { UpdateController } from './UpdateController'

const target = { version: '1.1.0', highlights: { en: [], 'zh-CN': [] } }
it('serializes refresh with a requested download and never substitutes a new version', async () => {
  const { controller, source } = fixture()
  await controller.check()
  source.check.mockResolvedValueOnce({ ...target, version: '1.2.0' })
  await Promise.all([controller.check(), controller.action('download', target.version)])
  expect(source.stage).not.toHaveBeenCalled()
  await Promise.all([controller.check(), controller.action('download', '1.2.0')])
  expect(source.stage).not.toHaveBeenCalled()
  await Promise.all([
    controller.check(),
    controller.action('download', target.version),
    controller.action('download', target.version),
  ])
  expect(source.stage).toHaveBeenCalledOnce()
})
function fixture() {
  const source = {
    check: vi.fn(async () => target),
    stage: vi.fn(async (report: (percent: number) => void) => report(42)),
    install: vi.fn(),
    open: vi.fn(async () => {}),
  }
  const restart = vi.fn()
  return { controller: new UpdateController('1.0.0', source, vi.fn(), restart), source, restart }
}
afterEach(() => {
  vi.useRealTimers()
})
it('schedules once and limits Later to the running session and version', async () => {
  vi.useFakeTimers()
  const { controller, source } = fixture()
  controller.start()
  controller.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(controller.snapshot.notice).toBe('details')
  await controller.action('dismiss', target.version)
  await vi.advanceTimersByTimeAsync(86400000)
  expect(source.check).toHaveBeenCalledTimes(2)
  expect(controller.snapshot.notice).toBeNull()
  await controller.check(true)
  expect(controller.snapshot.notice).toBe('details')
  await controller.action('dismiss', target.version)
  source.check.mockResolvedValue({ ...target, version: '1.2.0' })
  await vi.advanceTimersByTimeAsync(86400000)
  expect(controller.snapshot.notice).toBe('details')
  controller.stop()
  expect(vi.getTimerCount()).toBe(0)
})
it('promotes a shared check to manual and keeps automatic errors quiet', async () => {
  const { controller, source } = fixture()
  source.check.mockRejectedValue(new Error('private'))
  await controller.check()
  expect(controller.snapshot.notice).toBeNull()
  await Promise.all([controller.check(), controller.check(true)])
  expect(source.check).toHaveBeenCalledTimes(2)
  expect(controller.snapshot.notice).toBe('checkFailed')
})
it('rejects stale actions, retries staging, and only requests guarded installation once ready', async () => {
  const { controller, source, restart } = fixture()
  await controller.check()
  await controller.action('notes', 'https://example.org')
  expect(source.open).not.toHaveBeenCalled()
  await controller.action('notes', target.version)
  expect(source.open).toHaveBeenCalledWith(
    'https://github.com/boningdong/RedenCut/releases/tag/v1.1.0',
  )
  source.stage.mockRejectedValueOnce(new Error())
  await controller.action('download', target.version)
  expect(controller.snapshot.notice).toBe('downloadFailed')
  const pending = controller.action('download', target.version)
  expect(controller.snapshot.progress).toBe(42)
  void controller.action('download', target.version)
  void controller.action('restart', target.version)
  expect(restart).not.toHaveBeenCalled()
  await pending
  expect(source.stage).toHaveBeenCalledTimes(2)
  await controller.action('restart', target.version)
  expect(restart).toHaveBeenCalledOnce()
  expect(source.install).not.toHaveBeenCalled()
  expect(controller.snapshot.phase).toBe('ready')
})
