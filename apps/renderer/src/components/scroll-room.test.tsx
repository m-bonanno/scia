import { render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ScrollRoom } from './scroll-room.tsx';

it('hands out what scrolls, which is no Tab stop of its own, not even once ViraUI makes it one', async () => {
  let area: HTMLElement | null = null;
  render(
    <ScrollRoom
      areaRef={(element) => {
        area = element;
      }}
    >
      <p>Shown</p>
    </ScrollRoom>,
  );

  expect(area).toContainElement(screen.getByText('Shown'));
  expect(area).not.toHaveAttribute('tabindex');

  // As ViraUI does once what it holds is taller than it.
  (area as HTMLElement | null)?.setAttribute('tabindex', '0');
  await waitFor(() => {
    expect(area).not.toHaveAttribute('tabindex');
  });
});
