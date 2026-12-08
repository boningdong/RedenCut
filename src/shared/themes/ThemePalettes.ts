import dark from './dark.json'
import light from './light.json'
import { TRACK_COLORS } from '../trackColors'
import { type ThemeColors, type ThemeBase, type ThemeDescriptor } from './ThemeTypes'

const baseTokens = { dark, light }
const roleTokens = {
  workspace: 'color-bg-primary',
  panel: 'color-bg-secondary',
  raised: 'color-bg-elevated',
  'main-text': 'color-text-primary',
  'secondary-text': 'color-text-secondary',
  border: 'color-border',
  accent: 'color-accent',
  waveform: 'waveform-color',
  playhead: 'color-playhead',
} as const satisfies Record<string, keyof typeof dark>
type PreviewRole = keyof typeof roleTokens
const previewRoles = Object.keys(roleTokens) as PreviewRole[]

function preset(
  id: string,
  name: string,
  base: ThemeBase,
  values: string,
  trackColors: string,
  redaction: string,
): ThemeDescriptor {
  const colors: ThemeColors = { redaction }
  if (values) {
    const hexValues = values.split(' ')
    previewRoles.forEach((role, index) => {
      colors[role] = `#${hexValues[index]}`
    })
  }
  return {
    id,
    name,
    base,
    colors,
    source: 'built-in',
    trackColors: trackColors.split(' ').map((value) => `#${value}`),
  }
}

export const BuiltInThemes = [
  preset(
    'dark',
    'Dark',
    'dark',
    '',
    'D78BAE 7DBDB1 CFB477 AB9BE8 8EB1D0 D0997C A4B87D C5A3CA',
    '#BEAAD9',
  ),
  preset(
    'carbon',
    'Carbon',
    'dark',
    '181818 212121 2D2D2D F1F1F1 BDBDBD 555555 FFB681 D1D1D1 A4DCEF',
    'E991BD 82C3B7 D0B7A0 B6A9DE 8EB4D6 DC9D9C 9DC18C CBA7D3',
    '#B8C7DC',
  ),
  preset(
    'fjord',
    'Fjord',
    'dark',
    '101B24 172733 223746 E8F3F7 A8C1CD 3C5666 79D7C4 82B7F0 FFE19A',
    'EA96B1 75D5C5 82B7F0 CEB89F BDACF0 94CBAD CF9AD2 86C6D8',
    '#B5BAD7',
  ),
  preset(
    'plum-room',
    'Plum Room',
    'dark',
    '201722 2D2133 3B2C44 FAEDF7 D0B8CC 634E68 D9B2F2 F39C87 BFF3D1',
    'E78AC3 87C7BA D4B47E BAA0F0 92AEDC D39987 A9BA85 D6ABD9',
    '#C5AECD',
  ),
  preset(
    'evergreen',
    'Evergreen',
    'dark',
    '14201A 1E2E25 2C3D31 F0F7ED BACFBA 4E6956 A2D5A5 85CBAD F7CB86',
    'DE9BA7 8DCCA2 D7BD83 ACA3D5 8CB8CD D3A18A ADBF78 C1A7C5',
    '#B4B9DA',
  ),
  preset(
    'ink-and-gold',
    'Ink & Gold',
    'dark',
    '182027 232A32 303A45 F7F3E6 C9C5B7 56616C E9C581 D2D9E4 A6E3CC',
    'DCA197 78BFC3 E4C17D ADA1DB 8BB0DB D6A67C ADBE8A C5A4CC',
    '#BAC0DD',
  ),
  preset(
    'light',
    'Light',
    'light',
    '',
    'B92F78 08746C 925700 6E46BC 1D64A7 AA4836 357221 8B4394',
    '#6451A6',
  ),
  preset(
    'newsprint',
    'Newsprint',
    'light',
    'F1EBDD FAF6ED E7DECB 29251F 605648 B5A791 8A3D24 356D65 283D59',
    '8A3D24 356D65 3C61A0 875600 834796 3B6A34 A93A61 1D6684',
    '#555399',
  ),
  preset(
    'sea-salt',
    'Sea Salt',
    'light',
    'E6F0EF F5FAF9 D8E8E5 233534 4B6663 9AB4B0 275C56 316D82 783D39',
    'B42F62 007254 855900 6049A9 07678D A83F39 32712C 86458B',
    '#3B61A2',
  ),
  preset(
    'lilac-paper',
    'Lilac Paper',
    'light',
    'EEE9F5 F9F5FD E6DCF1 31253D 66536F B5A5C5 65448A 714B99 244E63',
    'AD2689 126C54 8B5400 743EC1 345BB0 AA3F50 406A23 913994',
    '#7851A0',
  ),
  preset(
    'glacier',
    'Glacier',
    'light',
    'E5EDF5 F5F9FD DBE6F2 233245 4B6178 99ACC2 355E8E 375B81 893E58',
    'AE2B69 006C81 895600 5749BB 115EB8 AA3E41 2B6D36 7F439E',
    '#375CA9',
  ),
  preset(
    'soft-graphite',
    'Soft Graphite',
    'light',
    'E9E9EC F7F7F8 DEDEE4 2B2B32 555762 A6A7B3 515C8A 59627B 783F49',
    '9F337B 166A63 825400 623EB0 235F9C A23F47 39682F 7E3D8F',
    '#5C5195',
  ),
]

const accentAlpha = {
  'color-accent-muted': [0.15, 0.12],
  'color-accent-clip-border': [0.25, 0.35],
  'color-accent-clip-bg': [0.08, 0.1],
  'color-accent-ghost': [0.2, 0.2],
  'color-accent-split': [0.85, 0.9],
  'color-accent-track-btn': [0.3, 0.2],
  'color-accent-button-bg': [0.12, 0.12],
  'color-accent-button-border': [0.45, 0.45],
  'color-accent-dropdown-hover': [0.1, 0.08],
} as const

export function resolveThemeTokens(theme: ThemeDescriptor) {
  const tokens = { ...baseTokens[theme.base] }
  const { colors } = theme
  for (const role of previewRoles) {
    const value = colors[role]
    if (value) tokens[roleTokens[role]] = value
  }
  if (colors.border)
    tokens['color-border-subtle'] = mix(colors.border, tokens['color-bg-secondary'], 0.53)
  if (colors['secondary-text'])
    tokens['color-text-muted'] = mix(colors['secondary-text'], tokens['color-bg-primary'], 0.9)
  if (colors.accent) {
    const index = theme.base === 'dark' ? 0 : 1
    for (const key of Object.keys(accentAlpha) as (keyof typeof accentAlpha)[]) {
      tokens[key] = `rgba(${rgb(colors.accent).join(', ')}, ${accentAlpha[key][index]})`
    }
    tokens['color-accent-light'] = mix(
      colors.accent,
      theme.base === 'dark' ? '#ffffff' : '#000000',
      0.82,
    )
    tokens['color-accent-fill'] = colors.accent
    tokens['color-text-on-accent'] = luminance(rgb(colors.accent)) > 0.179 ? '#000000' : '#ffffff'
  }
  return tokens
}

export function previewThemeColors(theme: ThemeDescriptor): Record<PreviewRole, string> {
  const tokens = resolveThemeTokens(theme)
  const colors = Object.fromEntries(
    previewRoles.map((role) => [role, tokens[roleTokens[role]]]),
  ) as Record<PreviewRole, string>
  return { ...colors, waveform: theme.trackColors?.[0] ?? TRACK_COLORS[0] }
}

function rgb(hex: string): number[] {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16))
}

function mix(color: string, background: string, weight: number): string {
  const under = rgb(background)
  const channels = rgb(color).map((value, index) =>
    Math.round(value * weight + under[index] * (1 - weight)),
  )
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

function luminance(channels: number[]): number {
  const [r, g, b] = channels.map((channel) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(foreground: string, background: string): number {
  const under = rgb(background)
  const color = foreground.startsWith('#')
    ? rgb(foreground)
    : foreground.slice(5, -1).split(',').map(Number)
  const alpha = color[3] ?? 1
  const front = luminance(
    under.map((channel, index) => color[index] * alpha + channel * (1 - alpha)),
  )
  const back = luminance(under)
  return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05)
}
