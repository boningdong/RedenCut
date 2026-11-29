import type { SyntheticEvent } from 'react'

export function preventTranscriptTextEdit(event: SyntheticEvent<HTMLDivElement>) {
  const { target, currentTarget } = event
  // Portal events follow the React tree, but only the transcript's own DOM is read-only.
  if (
    target instanceof Element &&
    target.closest('[contenteditable]') === currentTarget &&
    !target.closest('input, textarea, select')
  )
    event.preventDefault()
}
