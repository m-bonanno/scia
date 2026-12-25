import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SearchField, type SearchFieldHandle } from './search-field.tsx';

const handle = createRef<SearchFieldHandle>();

// The text is the app's, as in the page.
function Field({ initial = '', onText }: { initial?: string; onText?: (text: string) => void }) {
  const [text, setText] = useState(initial);
  return (
    <>
      <div
        onBlur={(event) => {
          handle.current?.lineBlurred(event);
        }}
      >
        <SearchField
          ref={handle}
          text={text}
          onText={(next) => {
            onText?.(next);
            setText(next);
          }}
        />
        <button type="button" tabIndex={-1}>
          Beside it
        </button>
      </div>
      <button type="button">Elsewhere</button>
      <button
        type="button"
        onClick={() => {
          setText('');
        }}
      >
        Add a link
      </button>
    </>
  );
}

const folded = () => screen.getByRole('button', { name: 'Search downloads' });
const searchbox = () => screen.getByRole('searchbox', { name: 'Search downloads' });

describe('SearchField (#489)', () => {
  it('says its shortcut in its tooltip (#536)', () => {
    render(<SearchField text="" onText={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Search downloads' });
    expect(button).toHaveAttribute('data-tip', 'Search downloads (Ctrl+F)');
    // Assistive technology is told the keys apart: it does not read the tooltip.
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+F');
  });

  it('is folded at rest, into a button', () => {
    render(<Field />);
    expect(folded()).toBeVisible();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('opens at a press, the focus in it, with a placeholder that says what it searches', async () => {
    render(<Field />);
    await userEvent.click(folded());
    expect(searchbox()).toHaveFocus();
    expect(searchbox()).toHaveAttribute('placeholder', 'Name or site');
  });

  it('says what is typed', async () => {
    const onText = vi.fn();
    render(<Field onText={onText} />);
    await userEvent.click(folded());
    await userEvent.keyboard('ab');
    expect(onText).toHaveBeenLastCalledWith('ab');
  });

  it('keeps the focus, and stays open, at a press on its icon', async () => {
    render(<Field />);
    await userEvent.click(folded());
    await userEvent.click(searchbox().parentElement!.querySelector('svg')!);
    expect(searchbox()).toHaveFocus();
  });

  it('is cleared by its ×, the focus kept in it', async () => {
    render(<Field initial="holiday" />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(searchbox()).toHaveValue('');
    expect(searchbox()).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it('keeps its × out of the Tab order: one Tab from the field leaves it', async () => {
    render(<Field initial="holiday" />);
    expect(screen.getByRole('button', { name: 'Clear search' })).toHaveAttribute('tabindex', '-1');
    searchbox().focus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
  });

  it('is emptied by Escape while it holds text, and stays open with the focus', async () => {
    render(<Field />);
    await userEvent.click(folded());
    await userEvent.keyboard('cat');
    const escape = fireEvent.keyDown(searchbox(), { key: 'Escape' });
    expect(escape).toBe(false);
    expect(searchbox()).toHaveValue('');
    expect(searchbox()).toHaveFocus();
  });

  it('folds at Escape while empty, the focus going to its button', async () => {
    render(<Field />);
    await userEvent.click(folded());
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(folded()).toHaveFocus();
  });

  it('folds when an empty field loses the focus, which stays where it went', async () => {
    render(<Field />);
    await userEvent.click(folded());
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
  });

  it('stays open while the focus is on what its line holds, which its fold would move (#545)', async () => {
    render(<Field />);
    await userEvent.click(folded());
    await userEvent.click(screen.getByRole('button', { name: 'Beside it' }));
    expect(searchbox()).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('folds nothing when the window loses the activation', async () => {
    render(<Field />);
    await userEvent.click(folded());
    fireEvent.blur(searchbox());
    expect(searchbox()).toBeVisible();
  });

  it('never folds while it holds text', async () => {
    render(<Field initial="cat" />);
    await userEvent.click(searchbox());
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(searchbox()).toHaveValue('cat');
  });

  it('reached again by Tab while it holds text, is emptied by Escape and stays open', async () => {
    render(<Field initial="cat" />);
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    await userEvent.tab({ shift: true });
    expect(searchbox()).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(searchbox()).toHaveValue('');
    expect(searchbox()).toHaveFocus();
  });

  it('folds by itself when its text is emptied from elsewhere while the focus is elsewhere', async () => {
    render(<Field initial="cat" />);
    await userEvent.click(screen.getByRole('button', { name: 'Add a link' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('opens, focused and its text selected, when asked: folded or open', async () => {
    render(<Field />);
    act(() => {
      handle.current?.open();
    });
    expect(searchbox()).toHaveFocus();
    await userEvent.keyboard('cat');
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    act(() => {
      handle.current?.open();
    });
    const box = searchbox() as HTMLInputElement;
    expect(box).toHaveFocus();
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, 3]);
  });
});
