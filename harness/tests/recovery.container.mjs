import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { EofOnlyTransport } from './fixtures/EofOnlyTransport.mjs'

const project = { type: 'project', name: 'Episode.redencut' }
const audio = { type: 'file', filename: 'mandarin-short-female.wav' }

async function waitFor(label, observe, accept) {
  const deadline = Date.now() + 30_000
  let value
  do {
    value = await observe()
    if (accept(value)) return value
    await delay(250)
  } while (Date.now() < deadline)
  assert.fail(`${label}: ${JSON.stringify(value)}`)
}

async function exercise(context, saved, discard) {
  const container = `redencut-recovery-${randomUUID()}`
  const transport = new EofOnlyTransport(
    'sh',
    [
      'harness/container/docker-harness.sh',
      'mcp',
      'base',
      '--crash-recovery',
      '--models-path',
      '.runtime/ci-models',
    ],
    { ...process.env, REDENCUT_CONTAINER_NAME: container },
  )
  const client = new Client({ name: 'redencut-recovery', version: '1.0.0' })
  let identity
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args })
    assert.ok(!result.isError, `${name}: ${JSON.stringify(result.content)}`)
    return result
  }
  const tool = (name, args) => call(name, { ...identity, ...args })
  const click = (target) => tool('browser_click', { target })
  const prepare = (purpose, selection = project) =>
    tool('redencut_prepare_dialog', { request: { purpose, selection } })
  const action = (action) => tool('redencut_recovery', { action })
  const key = (key) => action({ kind: 'key', key })
  const capture = async () => {
    const result = await action({ kind: 'capture' })
    context.diagnostic(result.content[0].text)
  }
  // X11 can lose the dialog between xdotool's search and xprop's window lookup.
  // Retry only the observation, never the preceding key or click.
  const snapshot = () =>
    waitFor(
      'dialog dismissal',
      async () => {
        try {
          return await tool('browser_snapshot')
        } catch (error) {
          if (/BadWindow|NATIVE_DIALOG_PENDING/.test(error.message)) return undefined
          throw error
        }
      },
      Boolean,
    )
  const diagnostics = async () =>
    (await tool('redencut_read_diagnostics')).structuredContent.renderer
  const ready = (name, dirty) =>
    waitFor(
      `expected ${name}, dirty=${dirty}`,
      diagnostics,
      (state) =>
        !state.busy &&
        state.dirty === dirty &&
        (dirty || state.title.includes('Episode')) &&
        state.tracks?.length === 1 &&
        state.tracks[0].name === name &&
        state.tracks[0].clips[0]?.waveformReady,
    )
  const restart = async (stage, crash = false) => {
    const next = (await tool('redencut_restart', { discardUnsaved: crash })).structuredContent
    assert.equal(next.generation, identity.generation + 1)
    assert.equal(next.runId, identity.runId)
    identity.generation = next.generation
    context.diagnostic(`Generation ${next.generation}: ${next.stage}`)
    assert.equal(next.stage, stage)
    if (stage === 'recovery-dialog') await capture()
    else await snapshot()
  }
  const save = async (first, name) => {
    if (first) await prepare('save-project')
    await tool('browser_press_key', { key: 'Control+s' })
    await ready(name, false)
  }
  // Read private run files as the container user even when the runner has a different uid.
  const inspect = (...args) =>
    execFileSync('docker', ['exec', container, ...args], {
      encoding: 'utf8',
      timeout: 5000,
      maxBuffer: 8_000_000,
    })
  const read = (path) => inspect('cat', `.harness-runs/${identity.runId}/${path}`)
  const manifest = () => read(`projects/${project.name}/project.json`)
  const checkMedia = (draft) => {
    const [source] = Object.values(draft.project.audioSources)
    const path = `${draft.root}/${source.location.path}`
    const [copy, original] = inspect(
      'sha256sum',
      path,
      `e2e/fixtures/audio/${audio.filename}`,
    ).split('\n')
    assert.equal(copy.split(' ')[0], original.split(' ')[0])
    context.diagnostic(`Verified media ${copy}`)
  }
  try {
    // The container compiles the checkout before it starts the MCP server.
    await client.connect(transport, { timeout: 180_000 })
    const { runId, generation } = (await call('redencut_start')).structuredContent
    identity = { runId, generation }
    context.diagnostic(`${container} .harness-runs/container/${runId}`)
    await snapshot()
    await click('button:text-is("Set up later")')
    await prepare('import-audio', audio)
    await click('button:text-is("+ Add Track")')
    const imported = await waitFor(
      'import',
      diagnostics,
      (state) => !state.busy && state.tracks?.[0]?.clips[0]?.waveformReady,
    )
    if (saved) await save(true, 'Track 1')
    const baseline = saved ? manifest() : undefined
    await click('.track-name')
    await tool('browser_type', { target: 'input[aria-label="Track name"]', text: 'Unsaved edit' })
    await tool('browser_press_key', { key: 'Enter' })
    await ready('Unsaved edit', true)
    const draft = await waitFor(
      'periodic recovery snapshot',
      async () => {
        const folder = 'user-data/crash-recovery'
        const entry = inspect('ls', `.harness-runs/${runId}/${folder}`)
          .split('\n')
          .find((name) => name.endsWith('.json'))
        return entry && JSON.parse(read(`${folder}/${entry}`))
      },
      (draft) => draft?.project.tracks[0].name === 'Unsaved edit',
    )
    assert.equal(draft.temporary, !saved)
    assert.equal(typeof draft.savedAt === 'number', saved)
    context.diagnostic(`Captured ${draft.capturedAt}, last save ${draft.savedAt ?? 'none'}`)
    await action({ kind: 'crash' })
    assert.equal((await call('redencut_status')).structuredContent.state, 'failed')
    await restart('recovery-dialog', true)
    if (discard) {
      for (const confirm of [false, true]) {
        await key('Tab')
        await key('Return')
        await delay(400)
        await capture()
        if (confirm) {
          await key('Tab')
          await key('Return')
        } else {
          await key('Escape')
          await delay(400)
          await capture()
        }
      }
      await snapshot()
      assert.deepEqual((await diagnostics()).tracks, [])
    } else {
      await key('Escape')
      await snapshot()
      assert.deepEqual((await diagnostics()).tracks, [])
      await restart('recovery-dialog')
      await key('Return')
      await snapshot()
      const restored = await ready('Unsaved edit', true)
      assert.deepEqual(restored.tracks[0].clips, imported.tracks[0].clips)
      checkMedia(draft)
      if (!saved) assert.match(restored.title, /Untitled/)
    }
    if (saved) assert.equal(manifest(), baseline)
    if (!discard) await save(!saved, 'Unsaved edit')
    await restart('ready')
    if (!discard || saved) {
      await prepare('open-project')
      await click('.project-name')
      await click('role=menuitem[name="Open Project"]')
      const reopened = await ready(discard ? 'Track 1' : 'Unsaved edit', false)
      assert.deepEqual(reopened.tracks[0].clips, imported.tracks[0].clips)
      checkMedia({
        root: `.harness-runs/${runId}/projects/${project.name}`,
        project: JSON.parse(manifest()),
      })
    }
    await tool('redencut_stop')
    for (let i = 2; i <= identity.generation; i++) {
      const events = read(`generation-${i}/events.jsonl`)
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
      assert.ok(
        events.some(
          (event) =>
            event.kind === 'process-exit' && event.data.code === 0 && event.data.signal === null,
        ),
      )
      assert.ok(!events.some((event) => event.kind === 'forced-close'))
    }
  } catch (error) {
    context.diagnostic(transport.stderr)
    throw error
  } finally {
    await client.close()
  }
}

for (const saved of [true, false]) {
  for (const discard of [false, true]) {
    test(
      `${saved ? 'saved' : 'untitled'}: ${discard ? 'cancel and confirm discard' : 'postpone, restore and save'}`,
      { timeout: 360_000 },
      (context) => exercise(context, saved, discard),
    )
  }
}
