// A capture of the page, timed when it was asked for.
export interface Shot<T> {
  readonly picture: T;
  readonly at: number;
}

export interface Paced<T> {
  readonly picture: T;
  readonly ms: number;
}

export interface Pacing {
  // Frames closer than this are not told apart by a viewer, and each one makes the file larger.
  readonly frameMs: number;
  // How long the loop holds its first picture and its last.
  readonly openingMs: number;
  readonly closingMs: number;
  // The longest the loop may last: a film longer than the room it leaves between the first
  // picture and the last plays faster, all of it alike. How long the downloads took is the
  // runner's speed, not Scia's: a loaded runner filmed 10.26 s against a bound of 10 (#474).
  readonly longestMs: number;
}

// The frames a viewer is shown: one every `frameMs` at most, each for as long as the page kept it.
// The last capture, the page settled, takes the place of a frame kept less than `frameMs` before it.
export function paced<T>(shots: readonly Shot<T>[], pacing: Pacing): Paced<T>[] {
  const start = shots[0]?.at ?? 0;
  const span = (shots.at(-1)?.at ?? start) - start;
  const room = pacing.longestMs - pacing.openingMs - pacing.closingMs;
  if (room <= 0) {
    throw new RangeError(
      `A loop of ${String(pacing.longestMs)} ms leaves no room after its opening and closing.`,
    );
  }
  const scale = span > room ? room / span : 1;
  const timed = shots.map((shot) => ({ ...shot, at: (shot.at - start) * scale }));
  const settled = timed.at(-1);
  const spaced: Shot<T>[] = [];
  for (const shot of timed) {
    const last = spaced.at(-1);
    if (last === undefined || shot.at - last.at >= pacing.frameMs) spaced.push(shot);
  }
  if (settled !== undefined && spaced.at(-1) !== settled) {
    if (spaced.length > 1) spaced.pop();
    spaced.push(settled);
  }
  return spaced.map((shot, index) => {
    const next = spaced[index + 1];
    const shown = next === undefined ? pacing.closingMs : next.at - shot.at;
    return { picture: shot.picture, ms: index === 0 ? Math.max(shown, pacing.openingMs) : shown };
  });
}
