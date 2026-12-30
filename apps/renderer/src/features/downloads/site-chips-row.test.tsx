import type { LinkPlace } from '@scia/contracts';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SiteChip } from './site-chips.ts';
import { SiteChipsRow } from './site-chips-row.tsx';

const REDDIT: SiteChip = { place: 'reddit', count: 1234 };
const VIMEO: SiteChip = { place: 'vimeo', count: 12 };
const OTHER: SiteChip = { place: 'other', count: 3 };
const ALL = [REDDIT, VIMEO, OTHER];

const chip = (name: RegExp) => screen.getByRole('button', { name });
const names = () => screen.getAllByRole('button').map(({ textContent }) => textContent);

function Row({ chips = ALL }: { readonly chips?: readonly SiteChip[] }) {
  const [on, setOn] = useState<LinkPlace | null>(null);
  return (
    <>
      <button type="button">Before</button>
      <SiteChipsRow chips={chips} on={on} onChange={setOn} />
      <button type="button">After</button>
    </>
  );
}

describe('SiteChipsRow (#900)', () => {
  it('names each chip by its site and its number, in the order given', () => {
    render(<SiteChipsRow chips={ALL} on="vimeo" onChange={vi.fn()} />);

    expect(screen.getByRole('group', { name: 'Filter by site' })).toBeVisible();
    expect(names()).toEqual(['Reddit1,234', 'Vimeo12', 'Other3']);
    expect(chip(/^Reddit/)).toHaveAttribute('aria-pressed', 'false');
    expect(chip(/^Vimeo/)).toHaveAttribute('aria-pressed', 'true');
    expect(chip(/^Reddit/).querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('wears the accent on the chip that is on, and nothing on the others', () => {
    render(<SiteChipsRow chips={ALL} on="vimeo" onChange={vi.fn()} />);

    expect(chip(/^Vimeo/)).toHaveAttribute('data-variant', 'primary');
    expect(chip(/^Reddit/)).toHaveAttribute('data-variant', 'flat');
    expect(chip(/^Reddit/)).toHaveAttribute('data-pill', 'true');
  });

  it('has one on at a time, and none after a second press', async () => {
    render(<Row />);

    await userEvent.click(chip(/^Reddit/));
    await userEvent.click(chip(/^Vimeo/));
    expect(chip(/^Reddit/)).toHaveAttribute('aria-pressed', 'false');
    expect(chip(/^Vimeo/)).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(chip(/^Vimeo/));
    expect(chip(/^Vimeo/)).toHaveAttribute('aria-pressed', 'false');
  });

  it('is pressed once by Enter held down', async () => {
    const onChange = vi.fn();
    render(<SiteChipsRow chips={ALL} on={null} onChange={onChange} />);
    act(() => {
      chip(/^Reddit/).focus();
    });

    await userEvent.keyboard('{Enter>5/}');

    expect(onChange).toHaveBeenCalledExactlyOnceWith('reddit');
  });

  it('is one Tab stop, walked by the arrows, which press nothing', async () => {
    render(<Row />);
    act(() => {
      screen.getByRole('button', { name: 'Before' }).focus();
    });

    await userEvent.tab();
    expect(chip(/^Reddit/)).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(chip(/^Vimeo/)).toHaveFocus();
    expect(chip(/^Vimeo/)).toHaveAttribute('aria-pressed', 'false');
    await userEvent.keyboard(' ');
    expect(chip(/^Vimeo/)).toHaveAttribute('aria-pressed', 'true');

    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  describe('the focus of a chip that leaves', () => {
    it.each([
      ['the chip now in its place', [REDDIT, VIMEO, OTHER], /^Vimeo/, [REDDIT, OTHER], /^Other/],
      ['the one before, for the last', [REDDIT, VIMEO, OTHER], /^Other/, [REDDIT, VIMEO], /^Vimeo/],
    ])('goes to %s', (_, before, focused, after, next) => {
      const { rerender } = render(<Row chips={before} />, { wrapper: StrictMode });
      act(() => {
        chip(focused).focus();
      });

      rerender(<Row chips={after} />);

      expect(chip(next)).toHaveFocus();
    });

    it('stays where it is when it was elsewhere, or when the chips only change places', () => {
      const { rerender } = render(<Row />);
      act(() => {
        chip(/^Vimeo/).focus();
      });
      rerender(<Row chips={[VIMEO, REDDIT, OTHER]} />);
      expect(chip(/^Vimeo/)).toHaveFocus();

      act(() => {
        screen.getByRole('button', { name: 'After' }).focus();
      });
      rerender(<Row chips={[REDDIT, OTHER]} />);
      expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    });
  });

  describe('brings into sight', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    // jsdom lays nothing out: chips of 100px in an area of 240, in their order.
    const laidOut = () => {
      vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return [...(this.parentElement?.children ?? [])].indexOf(this) * 100;
      });
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(240);
      vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(700);
    };
    const MANY = (['reddit', 'instagram', 'tiktok', 'x', 'youtube', 'vimeo', 'other'] as const).map(
      (place): SiteChip => ({ place, count: 1 }),
    );
    const area = () => {
      const found = screen.getByRole('group').closest('[data-id$="-viewport"]');
      if (found === null) throw new Error('No area');
      return found;
    };

    it('the chip that is on, as the order changes and not as a number does', () => {
      laidOut();
      const shown = (chips: readonly SiteChip[]) => (
        <SiteChipsRow chips={chips} on="reddit" onChange={vi.fn()} />
      );
      const { rerender } = render(shown(MANY));
      const [reddit, ...others] = MANY.slice(0, -1);
      const other = MANY.slice(-1);

      rerender(shown([...others, reddit!, ...other]));
      expect(area().scrollLeft).toBe(400);

      area().scrollLeft = 0;
      rerender(shown([...others.map((each) => ({ ...each, count: 9 })), reddit!, ...other]));
      expect(area().scrollLeft).toBe(0);
    });

    it('none as the order changes with none on', () => {
      laidOut();
      const { rerender } = render(<SiteChipsRow chips={MANY} on={null} onChange={vi.fn()} />);
      area().scrollLeft = 30;

      rerender(<SiteChipsRow chips={[...MANY].reverse()} on={null} onChange={vi.fn()} />);

      expect(area().scrollLeft).toBe(30);
    });

    it.each([
      ['the chip the keys reach', true, 200],
      ['not the one a pointer presses', false, 0],
    ])('%s', (_, byKeys, scrolled) => {
      laidOut();
      render(<SiteChipsRow chips={MANY} on={null} onChange={vi.fn()} />);
      const x = chip(/^X/);
      // jsdom does not tell a focus of the keys from one of the pointer.
      vi.spyOn(x, 'matches').mockImplementation(
        (selector) => selector === ':focus-visible' && byKeys,
      );

      act(() => {
        x.focus();
      });

      expect(area().scrollLeft).toBe(scrolled);
    });
  });
});
