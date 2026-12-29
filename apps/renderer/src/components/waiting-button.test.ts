import { expect, it } from 'vitest';
import { onWaitingButton } from './waiting-button.ts';

function aRow(busy: 'true' | 'false'): HTMLElement {
  const row = document.createElement('div');
  const button = document.createElement('button');
  button.setAttribute('aria-busy', busy);
  button.getBoundingClientRect = () => new DOMRect(100, 10, 80, 32);
  row.append(button);
  return row;
}

it.each([
  { what: 'on it', busy: 'true', x: 140, y: 20, is: true },
  { what: 'on its edge', busy: 'true', x: 180, y: 42, is: true },
  { what: 'beside it', busy: 'true', x: 90, y: 20, is: false },
  { what: 'under it', busy: 'true', x: 140, y: 50, is: false },
  { what: 'on one that waits for nothing', busy: 'false', x: 140, y: 20, is: false },
] as const)('says of a press $what that it is on a waiting button: $is', ({ busy, x, y, is }) => {
  expect(onWaitingButton(aRow(busy), { clientX: x, clientY: y })).toBe(is);
});
