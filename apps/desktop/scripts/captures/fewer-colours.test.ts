import { describe, expect, it } from 'vitest';
import type { Picture } from './decode-png.ts';
import { withFewerColours } from './fewer-colours.ts';

type Colour = readonly [number, number, number];

const CORAL: Colour = [255, 127, 80];
const NEARLY_CORAL: Colour = [250, 125, 82];
const BLACK: Colour = [7, 7, 7];
const NEARLY_BLACK: Colour = [9, 9, 9];

const row = (...colours: readonly Colour[]): Picture => ({
  width: colours.length,
  height: 1,
  rgba: Uint8Array.from(colours.flatMap((colour) => [...colour, 255])),
});

describe('pictures with fewer colours', () => {
  it('keep the most used of all of them, and move every other pixel to the nearest', () => {
    const film = [
      row(CORAL, CORAL, NEARLY_BLACK, NEARLY_CORAL),
      row(BLACK, BLACK, BLACK, NEARLY_CORAL),
    ];

    expect(withFewerColours(film, 3)).toEqual([
      row(CORAL, CORAL, BLACK, NEARLY_CORAL),
      row(BLACK, BLACK, BLACK, NEARLY_CORAL),
    ]);
    expect(
      withFewerColours([row(CORAL, CORAL, NEARLY_CORAL, NEARLY_BLACK, BLACK, BLACK)], 2),
    ).toEqual([row(CORAL, CORAL, CORAL, BLACK, BLACK, BLACK)]);
  });

  it('are the same when they hold no more than they may', () => {
    const film = [row(CORAL, BLACK), row(NEARLY_CORAL, BLACK)];

    expect(withFewerColours(film, 3)).toEqual(film);
  });

  it('leave the pictures they were made from as they are', () => {
    const film = [row(CORAL, CORAL, NEARLY_CORAL)];

    withFewerColours(film, 1);

    expect(film).toEqual([row(CORAL, CORAL, NEARLY_CORAL)]);
  });
});
