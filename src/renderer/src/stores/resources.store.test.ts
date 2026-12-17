import { expect, it, vi } from 'vitest'
import { createResourcesStore } from './resources.store'
import type { IElectronAPI } from '@shared/ipc.types'
import type { ResourceSnapshot } from '@shared/resources.types'
it('subscribes before hydration and protects newer events and disposal without authentication', async () => {
  let resolve!: (value: ResourceSnapshot) => void
  let listener!: (value: ResourceSnapshot) => void
  const unsubscribe = vi.fn()
  const api = {
    resourcesGet: vi.fn(
      () =>
        new Promise<ResourceSnapshot>((done) => {
          resolve = done
        }),
    ),
    onResourcesChanged: (next: typeof listener) => {
      listener = next
      return unsubscribe
    },
  } as unknown as IElectronAPI
  const store = createResourcesStore(() => api)
  const hydration = store.getState().hydrate()
  const newer = { revision: 2, baseReady: true, resources: [] }
  listener(newer)
  resolve({ revision: 1, baseReady: false, resources: [] })
  await hydration
  expect(store.getState().snapshot).toEqual(newer)
  store.getState().dispose()
  expect(unsubscribe).toHaveBeenCalledOnce()
  listener({ revision: 3, baseReady: false, resources: [] })
  expect(store.getState().snapshot).toEqual(newer)
})
it('refresh errors are recoverable and never start a download', async () => {
  const api = {
    resourcesGet: vi.fn().mockRejectedValue(Error('transport')),
    resourcesPrepare: vi.fn(),
  } as unknown as IElectronAPI
  const store = createResourcesStore(() => api)
  await store.getState().refresh()
  expect(store.getState().error).toBe(true)
  expect(store.getState().pending).toBe(false)
  expect(api.resourcesPrepare).not.toHaveBeenCalled()
})

function deferredSnapshot() {
  let resolve!: (snapshot: ResourceSnapshot) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<ResourceSnapshot>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}

it('tracks overlapping checks separately from actions and ignores disposed reads', async () => {
  const first = deferredSnapshot()
  const second = deferredSnapshot()
  const action = deferredSnapshot()
  const stale = deferredSnapshot()
  const retry = deferredSnapshot()
  const api = {
    onResourcesChanged: () => vi.fn(),
    resourcesGet: vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(retry.promise),
    resourcesCancel: () => action.promise,
  } as unknown as IElectronAPI
  const store = createResourcesStore(() => api)
  const snapshot = { revision: 1, baseReady: true, resources: [] }
  const hydration = store.getState().hydrate()
  const refresh = store.getState().refresh()
  const cancel = store.getState().cancel()
  first.resolve(snapshot)
  await hydration
  expect(store.getState().reading).toBe(true)
  second.reject(Error('transport'))
  await refresh
  expect(store.getState()).toMatchObject({ reading: false, pending: true, error: true })
  action.resolve(snapshot)
  await cancel
  const previous = store.getState().hydrate()
  store.getState().dispose()
  expect(store.getState().reading).toBe(false)
  const current = store.getState().hydrate()
  stale.reject(Error('disposed'))
  await previous
  expect(store.getState().hydrate()).toBe(current)
  expect(store.getState()).toMatchObject({ reading: true, error: false })
  retry.resolve(snapshot)
  await current
  expect(store.getState()).toMatchObject({ reading: false, pending: false, error: false })
})
