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

it('keeps what it holds as wide as itself, and sideways as wide as what it holds', () => {
  render(
    <>
      <ScrollRoom data-testid="down">
        <p>A list</p>
      </ScrollRoom>
      <ScrollRoom data-testid="across" sideways>
        <p>A row</p>
      </ScrollRoom>
    </>,
  );

  expect(screen.getByText('A list').parentElement).toHaveStyle({ contain: 'inline-size' });
  const holder = screen.getByText('A row').parentElement;
  expect(holder).not.toHaveStyle({ contain: 'inline-size' });
  expect(holder).toHaveStyle({ width: 'max-content' });
});

it('fades at its edges, over a thin bar, only sideways', () => {
  render(
    <>
      <ScrollRoom data-testid="down" />
      <ScrollRoom data-testid="across" sideways />
    </>,
  );

  expect(screen.getByTestId('down')).toHaveAttribute('data-fade-content', 'false');
  const across = screen.getByTestId('across');
  expect(across).toHaveAttribute('data-fade-content', 'true');
  expect(across).toHaveAttribute('data-scroll-area-scrollbar-size', 's');
});

it('is no Tab stop sideways either', () => {
  render(<ScrollRoom data-testid="across" sideways />);

  expect(screen.getByTestId('across').firstElementChild).not.toHaveAttribute('tabindex');
});
