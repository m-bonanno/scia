import type { Picture } from './decode-png.ts';
import { colourAt } from './gif.ts';

const channelsOf = (colour: number) => [colour >> 16, (colour >> 8) & 0xff, colour & 0xff] as const;

function distance(one: number, other: number): number {
  const to = channelsOf(other);
  return channelsOf(one).reduce((sum, channel, at) => sum + (channel - (to[at] ?? 0)) ** 2, 0);
}

// The pictures of one film with `most` colours among them all: the most used stay, and a pixel of
// any other, such as the edge of a letter, takes the nearest of those. One choice for the whole
// film: chosen frame by frame, a still pixel would change its tone as the film plays. A GIF holds
// 256 colours a frame (gif.ts), and Corallo's loop has 700 to 900 in one.
export function withFewerColours(pictures: readonly Picture[], most: number): Picture[] {
  const uses = new Map<number, number>();
  for (const { rgba } of pictures) {
    for (let pixel = 0; pixel < rgba.length / 4; pixel++) {
      const colour = colourAt(rgba, pixel);
      uses.set(colour, (uses.get(colour) ?? 0) + 1);
    }
  }
  const kept = [...uses]
    .sort(([, a], [, b]) => b - a)
    .slice(0, most)
    .map(([colour]) => colour);
  const moved = new Map(
    [...uses.keys()]
      .filter((colour) => !kept.includes(colour))
      .map((colour) => [
        colour,
        channelsOf(
          kept.reduce((best, one) => (distance(one, colour) < distance(best, colour) ? one : best)),
        ),
      ]),
  );
  return pictures.map((picture) => {
    const rgba = Uint8Array.from(picture.rgba);
    for (let pixel = 0; pixel < rgba.length / 4; pixel++) {
      const to = moved.get(colourAt(rgba, pixel));
      if (to !== undefined) rgba.set(to, pixel * 4);
    }
    return { ...picture, rgba };
  });
}
