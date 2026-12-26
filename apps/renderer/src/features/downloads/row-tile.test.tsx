import { render } from '@testing-library/react';
import { Magnet } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { RowTile } from './row-tile.tsx';
import type { SelectedState } from './selection.ts';

function tileOf(state: SelectedState, anySelected: boolean): HTMLElement {
  const { container } = render(<RowTile icon={Magnet} state={state} anySelected={anySelected} />);
  const tile = container.querySelector<HTMLElement>('[data-tile]');
  if (tile === null) throw new Error('no tile');
  return tile;
}

const icons = (tile: HTMLElement) =>
  [...tile.querySelectorAll('svg')].map((svg) => svg.getAttribute('class'));

describe('RowTile (#411)', () => {
  it('is hidden from a screen reader: the row says whether it is selected', () => {
    expect(tileOf('all', true)).toHaveAttribute('aria-hidden', 'true');
  });

  it('wears a check when its row is selected', () => {
    const tile = tileOf('all', true);

    expect(tile).toHaveAttribute('data-tile', 'all');
    expect(icons(tile)).toEqual([expect.stringContaining('lucide-check')]);
  });

  it('wears a minus when only some of a group’s files are selected', () => {
    const tile = tileOf('some', true);

    expect(tile).toHaveAttribute('data-tile', 'some');
    expect(icons(tile)).toEqual([expect.stringContaining('lucide-minus')]);
  });

  it('shows an empty box in place of its icon while other rows are selected', () => {
    const tile = tileOf('none', true);

    expect(icons(tile)).toEqual([]);
    expect(tile.querySelector('[data-box]')).not.toBeNull();
  });

  // Which of the two is seen is the style sheet's: the box under the pointer only.
  it('holds its kind and the empty box at rest', () => {
    const tile = tileOf('none', false);

    expect(tile).toHaveAttribute('data-tile', 'none');
    expect(icons(tile)).toEqual([expect.stringContaining('lucide-magnet')]);
    expect(tile.querySelector('[data-box]')).not.toBeNull();
  });
});
