import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { highlights, publishedTarget, releasePage } from './ReleaseFeed'

it('consumes only the first three bullets in each published template section', () => {
  const template = readFileSync('scripts/release/ReleaseNotes.md', 'utf8')
  expect(highlights(template)).toEqual({ en: [], 'zh-CN': [] })
  const body =
    template
      .replace(
        '### English',
        '### English\n<!--\n- ignored\n-->\n```\n- code\n```\n- A\n* B\n+ C\n- D',
      )
      .replace('### 中文', '### 中文\n- 甲\n- 乙') + '\n- change'
  expect(highlights(body)).toEqual({ en: ['A', 'B', 'C'], 'zh-CN': ['甲', '乙'] })
})

it('accepts published stable tags only', () => {
  const stable = { tag_name: 'v1.2.3', draft: false, prerelease: false }
  expect(releasePage(publishedTarget(stable)!.version)).toBe(
    'https://github.com/boningdong/RedenCut/releases/tag/v1.2.3',
  )
  for (const override of [
    { draft: true },
    { prerelease: true },
    { tag_name: 'v1.2.3-beta' },
    { tag_name: 'v1.2.3/../evil' },
  ])
    expect(publishedTarget({ ...stable, ...override })).toBeNull()
})
