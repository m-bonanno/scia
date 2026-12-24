import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { CheckBox } from './check-box.tsx';
import { IconButton } from './icon-button.tsx';
import { InGrid } from './in-grid.ts';

function controls(): ReactNode {
  return (
    <>
      <IconButton label="Pause">
        <svg aria-hidden="true" />
      </IconButton>
      <CheckBox checked onChange={() => undefined}>
        Day 1.mkv
      </CheckBox>
    </>
  );
}

function between(inside: ReactNode) {
  render(
    <>
      <button type="button">Before</button>
      {inside}
      <button type="button">After</button>
    </>,
  );
}

describe('InGrid', () => {
  it('takes an icon button and a box out of the Tab order: Tab passes over them', async () => {
    between(<InGrid value>{controls()}</InGrid>);

    expect(screen.getByRole('button', { name: 'Pause' })).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('checkbox', { name: 'Day 1.mkv' })).toHaveAttribute('tabindex', '-1');

    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Before' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  it('keeps a tab index the caller gives an icon button', () => {
    between(
      <InGrid value>
        <IconButton label="Pause" tabIndex={0}>
          <svg aria-hidden="true" />
        </IconButton>
      </InGrid>,
    );

    expect(screen.getByRole('button', { name: 'Pause' })).toHaveAttribute('tabindex', '0');
  });

  it('changes nothing outside a grid: the controls stay in the Tab order', async () => {
    between(controls());

    expect(screen.getByRole('button', { name: 'Pause' })).not.toHaveAttribute('tabindex');
    expect(screen.getByRole('checkbox', { name: 'Day 1.mkv' })).toHaveAttribute('tabindex', '0');

    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('checkbox', { name: 'Day 1.mkv' })).toHaveFocus();
  });
});
