import { copyFile, chmod, access } from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { startRedenCut } from '../../src/main/Application'
import { getFfmpegPath } from '../../src/main/runtime/AppRuntimeLocator'
import { runtimeEnvironment } from '../../src/main/runtime/RuntimeEnvironment'
import {
  AudioDropMailboxRequestSchema,
  audioDropMailbox,
  readAudioDropMessage,
  writeAudioDropMessage,
} from './AudioDropMailbox'
import { resolveHarnessAudioFixture } from '../dialogs/prepareDialog'

const generation = Number(process.env.REDENCUT_HARNESS_GENERATION)
const runId = process.env.REDENCUT_HARNESS_RUN_ID
const runDirectory = process.env.REDENCUT_HARNESS_RUN_DIRECTORY
if (
  process.platform !== 'linux' ||
  !runId ||
  !runDirectory ||
  !Number.isSafeInteger(generation) ||
  generation < 1
)
  throw new Error('AUDIO_DROP_TEST_ENTRY_REQUIRES_ISOLATED_LINUX_RUN')
const mailbox = audioDropMailbox(runDirectory, generation)
const repository = process.cwd()
const run = promisify(execFile)

async function stageFixture(
  fixture: 'short.wav' | 'tiny.wav' | 'mandarin-short-female.wav' | 'mandarin-short-female.m4a',
) {
  const destination = join(mailbox, fixture)
  if (
    await access(destination).then(
      () => true,
      () => false,
    )
  )
    return destination
  if (fixture === 'short.wav' || fixture === 'tiny.wav') {
    const original = resolveHarnessAudioFixture(repository, 'mandarin-short-female.wav')
    await run(
      getFfmpegPath(),
      [
        '-loglevel',
        'error',
        '-n',
        '-i',
        original,
        '-t',
        fixture === 'tiny.wav' ? '0.08' : '1.25',
        destination,
      ],
      {
        env: runtimeEnvironment(process.env),
        timeout: 1000,
      },
    )
  } else {
    await copyFile(resolveHarnessAudioFixture(repository, fixture), destination)
  }
  await chmod(destination, 0o400)
  return destination
}

startRedenCut(
  (_window, dispatch) => {
    let active = false
    let busy = false
    let closed = false
    const timer = setInterval(() => {
      if (busy || closed) return
      busy = true
      void (async () => {
        const parsed = AudioDropMailboxRequestSchema.safeParse(
          await readAudioDropMessage(mailbox, 'request'),
        )
        if (!parsed.success || parsed.data.runId !== runId || parsed.data.generation !== generation)
          return
        const { action, id } = parsed.data
        let dispatched = false
        try {
          if (action.kind === 'begin') {
            const path = await stageFixture(action.fixture)
            if (closed) return
            dispatch({ kind: 'enter', path, point: action.point })
            active = true
            dispatched = true
          } else if (active) {
            dispatch(action)
            active = action.kind === 'move'
            dispatched = true
          }
        } finally {
          if (!closed) await writeAudioDropMessage(mailbox, 'reply', { id, dispatched })
        }
      })()
        .catch((error: unknown) => console.error('Harness audio drag dispatch failed', error))
        .finally(() => {
          busy = false
        })
    }, 25)
    timer.unref()
    return () => {
      closed = true
      clearInterval(timer)
    }
  },
  join(repository, 'out/main'),
)
