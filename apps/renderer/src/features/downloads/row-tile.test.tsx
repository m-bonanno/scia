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

  it('wears the accent and a check when its row is selected', () => {
    const tile = tileOf('all', true);

    expect(tile).toHaveClass('bg-accent', 'text-accent-foreground');
    expect(tile).not.toHaveClass('bg-tonal');
    expect(icons(tile)).toEqual([expect.stringContaining('lucide-check')]);
  });

  it('wears the accent and a minus when only some of a group’s files are selected', () => {
    const tile = tileOf('some', true);

    expect(tile).toHaveClass('bg-accent', 'text-accent-foreground');
    expect(icons(tile)).toEqual([expect.stringContaining('lucide-minus')]);
  });

  it('shows an empty box in place of its icon while other rows are selected', () => {
    const tile = tileOf('none', true);

    expect(tile).toHaveClass('bg-tonal');
    expect(tile).not.toHaveClass('bg-accent');
    expect(icons(tile)).toEqual([]);
    expect(tile.querySelector('[data-box]')).toHaveClass(
      'size-4',
      'rounded',
      'border-2',
      'border-muted-foreground',
    );
  });

  it('shows its kind at rest, and the empty box under the pointer only', () => {
    const tile = tileOf('none', false);

    expect(tile).toHaveClass('group/tile', 'bg-tonal', 'text-muted-foreground');
    const [icon] = tile.querySelectorAll('svg');
    expect(icon).toHaveClass('lucide-magnet', 'group-hover/tile:hidden');
    expect(tile.querySelector('[data-box]')).toHaveClass('hidden', 'group-hover/tile:block');
  });
});
