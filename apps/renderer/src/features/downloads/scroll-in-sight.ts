// How far ViraUI's area fades at an edge past which there is more.
const FADE = 40;

// Where the row scrolls to for a chip to be clear of the fade on both sides: by the least, and never
// past an end.
export function scrollInSight({
  left,
  width,
  scroll,
  area,
  row,
}: {
  readonly left: number;
  readonly width: number;
  readonly scroll: number;
  readonly area: number;
  readonly row: number;
}): number {
  const clear = Math.min(left - FADE, Math.max(scroll, left + width + FADE - area));
  return Math.max(0, Math.min(clear, row - area));
}
