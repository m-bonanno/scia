import { LinkPlace } from '@scia/contracts';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SITE_ICONS } from './site-icons.ts';

const PLACES = Object.values(LinkPlace);

function drawn(place: LinkPlace): SVGSVGElement {
  const Icon = SITE_ICONS[place];
  const svg = render(<Icon />).container.querySelector('svg');
  if (svg === null) throw new Error(`No icon for ${place}`);
  return svg;
}

describe('the icons of the sites (#900)', () => {
  it.each(PLACES)(
    'draws %s on the grid and with the stroke of the other icons, in no colour of its own',
    (place) => {
      const svg = drawn(place);

      expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
      expect(svg).toHaveAttribute('stroke', 'currentColor');
      expect(svg).toHaveAttribute('stroke-width', '2');
      expect(svg).toHaveAttribute('fill', 'none');
      expect(svg.childElementCount).toBeGreaterThan(0);
      for (const shape of svg.children) {
        for (const colour of ['fill', 'stroke', 'style', 'class']) {
          expect(shape).not.toHaveAttribute(colour);
        }
      }
    },
  );

  it('draws no two alike', () => {
    expect(new Set(PLACES.map((place) => drawn(place).innerHTML)).size).toBe(PLACES.length);
  });
});
