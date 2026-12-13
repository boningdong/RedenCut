import { z } from 'zod'

const repository = 'boningdong/RedenCut'
export const releasePage = (version: string) =>
  `https://github.com/${repository}/releases/tag/v${version}`
export const releaseDirectory = (version: string) =>
  `https://github.com/${repository}/releases/download/v${version}/`

export function highlights(body: string) {
  const lists = { en: [] as string[], 'zh-CN': [] as string[] }
  let section = false
  let list: string[] | undefined
  let fence = ''
  for (const line of body.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\r?\n/)) {
    if (fence) {
      if (line.trim().startsWith(fence)) fence = ''
      continue
    }
    const code = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (code) {
      fence = code[1]
      continue
    }
    const heading = line.trim()
    if (/^#{1,2}\s/.test(heading)) {
      section = heading === '## Highlights'
      list = undefined
    } else if (section && /^#{3,6}\s/.test(heading)) {
      list =
        heading === '### English' ? lists.en : heading === '### 中文' ? lists['zh-CN'] : undefined
    } else if (list && list.length < 3) {
      const text = /^ {0,3}[-*+]\s+(.+)/.exec(line)?.[1].trim()
      if (text) list.push(text.slice(0, 500))
    }
  }
  return lists
}

export function publishedTarget(data: unknown) {
  const release = z
    .object({
      draft: z.boolean(),
      prerelease: z.boolean(),
      tag_name: z.string(),
      body: z.string().nullish(),
    })
    .parse(data)
  if (
    release.draft ||
    release.prerelease ||
    !/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(release.tag_name)
  )
    return null
  return { version: release.tag_name.slice(1), highlights: highlights(release.body ?? '') }
}

export async function latestRelease() {
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    headers: { 'User-Agent': 'RedenCut' },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (response.status === 404) return null
  if (!response.ok || !response.body) throw new Error('Release unavailable')
  const chunks: Uint8Array[] = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.length
    if (length > 1048576) throw new Error('Oversized release metadata')
    chunks.push(chunk)
  }
  return publishedTarget(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}
