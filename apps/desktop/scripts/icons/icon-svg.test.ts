import { expect, it } from 'vitest';
import type { Mark } from '@scia/contracts/mark';
import { iconSvg } from './icon-svg.ts';

// Every field that can differ does: a value of Scia's own mark written in the drawing would show.
const OTHER: Mark = {
  size: 48,
  fill: 'none',
  strokeWidth: 5,
  lineCap: 'square',
  lineJoin: 'bevel',
  strokes: [{ d: 'M1 2v3' }, { d: 'M4 5h6', opacity: 0.25 }],
};

it('draws the mark it is given, every part of it (#295)', () => {
  expect(iconSvg(OTHER, { background: '#010203', foreground: '#0a0b0c' })).toBe(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">',
      '  <rect width="48" height="48" rx="7" fill="#010203" />',
      '  <g fill="none" stroke="#0a0b0c" stroke-width="5" stroke-linecap="square" stroke-linejoin="bevel">',
      '    <path d="M1 2v3" />',
      '    <path d="M4 5h6" opacity="0.25" />',
      '  </g>',
      '</svg>',
      '',
    ].join('\n'),
  );
});
