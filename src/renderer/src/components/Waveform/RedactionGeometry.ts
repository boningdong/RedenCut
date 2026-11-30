export const REDACTION_PIXEL_SCALE = '--redaction-pixel-scale'

export function redactionPixelLength(seconds: number, pixelsPerSecond?: number) {
  return pixelsPerSecond === undefined
    ? `calc(var(${REDACTION_PIXEL_SCALE}) * ${seconds})`
    : `${seconds * pixelsPerSecond}px`
}

export function redactionSecondsForPixels(
  element: HTMLElement,
  pixels: number,
  pixelsPerSecond?: number,
) {
  const scale =
    pixelsPerSecond ??
    Number.parseFloat(getComputedStyle(element).getPropertyValue(REDACTION_PIXEL_SCALE))
  return scale > 0 ? pixels / scale : 0
}
