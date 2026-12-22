import type { CSSProperties } from 'react'

const paths = {
  edits: 'M3 6l2 2 4-5m3 3h9M3 17l2 2 4-5m3 3h9',
  findPauses: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-9-2v4m4-4v4m3 3 6 6',
  enabled: 'M8 6h8a6 6 0 0 1 0 12H8A6 6 0 0 1 8 6Zm8 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  disabled: 'M8 6h8a6 6 0 0 1 0 12H8A6 6 0 0 1 8 6Zm0 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  warning: 'M12 3 2 21h20L12 3ZM12 9v5m0 3v.2',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2',
  monitor: 'M4 3h16a1 1 0 0 1 1 1v12H3V4a1 1 0 0 1 1-1M8 21h8M12 16v5',
  saveAs: 'M12 3v12m-5-5 5 5 5-5M4 16v5h9m6-5v6m-3-3h6',
  file: 'M14 2H4v20h16V8l-6-6M14 2v6h6M8 13h8M8 17h6',
  circleCheck: 'M22 12a10 10 0 1 1-6-9m6 1L12 14l-3-3',
  hierarchy:
    'M4.5 3h15A1.5 1.5 0 0 1 21 4.5v1A1.5 1.5 0 0 1 19.5 7h-15A1.5 1.5 0 0 1 3 5.5v-1A1.5 1.5 0 0 1 4.5 3ZM6 7v11a2 2 0 0 0 2 2h3M6 13h5M12.5 11h7a1.5 1.5 0 0 1 1.5 1.5v1a1.5 1.5 0 0 1-1.5 1.5h-7a1.5 1.5 0 0 1-1.5-1.5v-1a1.5 1.5 0 0 1 1.5-1.5ZM12.5 18h7a1.5 1.5 0 0 1 1.5 1.5v1a1.5 1.5 0 0 1-1.5 1.5h-7a1.5 1.5 0 0 1-1.5-1.5v-1a1.5 1.5 0 0 1 1.5-1.5Z',
  headphones: 'M3 14v-3a9 9 0 0 1 18 0v3M3 13h4v8H3zM17 13h4v8h-4z',
  sparkles: 'm12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3M20 2v4m-2-2h4',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 8 0 0 1 16 0v2',
  refresh: 'M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1',
  gear: 'M12.00,3.00 L13.17,3.08 L14.33,3.31 L15.44,3.69 L15.55,5.85 L16.32,6.37 L17.02,6.98 L17.63,7.68 L19.79,7.50 L20.31,8.56 L20.69,9.67 L20.92,10.83 L19.10,12.00 L19.04,12.93 L18.86,13.84 L18.56,14.72 L19.79,16.50 L19.14,17.48 L18.36,18.36 L17.48,19.14 L15.55,18.15 L14.72,18.56 L13.84,18.86 L12.93,19.04 L12.00,21.00 L10.83,20.92 L9.67,20.69 L8.56,20.31 L8.45,18.15 L7.68,17.63 L6.98,17.02 L6.37,16.32 L4.21,16.50 L3.69,15.44 L3.31,14.33 L3.08,13.17 L4.90,12.00 L4.96,11.07 L5.14,10.16 L5.44,9.28 L4.21,7.50 L4.86,6.52 L5.64,5.64 L6.52,4.86 L8.45,5.85 L9.28,5.44 L10.16,5.14 L11.07,4.96 Z M15 12a3 3 0 1 1-6 0a3 3 0 0 1 6 0',
  preview:
    'M3 8a3 3 0 0 1 3-3h3m6 0h3a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-3m-6 0H6a3 3 0 0 1-3-3V8M10 8l6 4-6 4V8Z',
  bookmark: 'M7 4h10a1 1 0 0 1 1 1v10l-6 5-6-5V5a1 1 0 0 1 1-1Z',
  bookmarkPlus: 'M7 4h10a1 1 0 0 1 1 1v10l-6 5-6-5V5a1 1 0 0 1 1-1ZM9 11h6m-3-3v6',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18',
  palette: 'M12 3a9 9 0 1 0 0 18h2a2 2 0 0 0 0-4h-1a2 2 0 0 1 0-4h3a5 5 0 0 0 0-10z',
  text: 'M4 5h16M4 10h12M4 15h16M4 20h9',
  download: 'M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  check: 'm5 12 4 4L19 6',
  folder: 'M3 7V4h7l3 3h8v13H3z',
  play: 'm7 4 14 8-14 8z',

  magnet: 'M5 3v10a7 7 0 0 0 14 0V3h-4v10a3 3 0 0 1-6 0V3zM5 7h4m6 0h4',
  clipEdges: 'M3 5v14m18-14v14M7 8h10v8H7z',
  playhead: 'M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM12 2v5m0 10v5M2 12h5m10 0h5M12 12h.01',
  lock: 'M7 11V7a5 5 0 0 1 10 0v4M5 11h14v10H5z',
  lockOpen: 'M7 11V7a5 5 0 0 1 9.75-1.5M5 11h14v10H5z',
  groupClips: 'M3 8V4h18v4M3 16v4h18v-4M5 9h6v6H5zM13 9h6v6h-6z',
  ungroupClips: 'M3 7h6v10H3zM15 7h6v10h-6zM12 4v3m0 3v4m0 3v3',
  rename: 'm5 15 11-11 4 4L9 19l-5 1zM14 6l4 4',
  insert: 'M3 5h5v14H3zM16 5h5v14h-5zM12 2v20m-3-10h6',
  split: 'M4 4l16 16M4 20 20 4M8 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0M8 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  mute: 'M11 4 5 9H2v6h3l6 5V4m5 5 6 6m0-6-6 6',
  unmute: 'M11 4 5 9H2v6h3l6 5V4m4 4a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  effects: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  fadeIn: 'M4 19h16M5 17q10 0 14-12',
  fadeOut: 'M4 19h16M5 5q4 12 14 12',
  copy: 'M9 8h10v12H9zM15 5H5v11',
  duplicate: 'M8 8h13v13H8zM16 4H4v12M14.5 11v7M11 14.5h7',
  paste: 'M9 5H5v16h14V5h-4M9 3h6v5H9z',
  redact: 'M4 6v12M20 6v12M7 10h10v4H7z',
  replace: 'M4 8h16m-4-4 4 4-4 4M20 16H4m4-4-4 4 4 4',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  wave: 'M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4',
  grip: 'M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01',
  undo: 'M9 5 4 10l5 5M4 10h10a6 6 0 0 1 6 6v3',
  redo: 'm15 5 5 5-5 5m5-5H10a6 6 0 0 0-6 6v3',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  moon: 'M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5Z',
  chevron: 'm8 10 4 4 4-4',
  close: 'm6 6 12 12M18 6 6 18',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5',
} as const

export type IconName = keyof typeof paths

export function Icon({
  name,
  size = 16,
  style,
}: {
  name: IconName
  size?: number
  style?: CSSProperties
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
    >
      <path d={paths[name]} />
    </svg>
  )
}
