import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { BarActions } from './bar-actions.ts';
import type { SelectionBarHandle } from './action-bar.tsx';
import { SelectionBar } from './selection-bar.tsx';

const NONE = { downloads: [], magnets: [], bundles: [] };

// Five selected: one ready, one queued and two running, one paused; a failed magnet among them.
const mixed: BarActions = {
  total: 5,
  start: ['r'],
  startNow: { ids: ['a'], count: 1 },
  pause: ['a', 'b', 'c'],
  resume: ['p'],
  retry: { downloads: [], magnets: ['m'], bundles: [] },
  remove: { downloads: ['r', 'a', 'b', 'c'], magnets: ['m'], bundles: [] },
  unfinished: 3,
  trash: ['r'],
};

function handlers() {
  return {
    onStart: vi.fn(),
    onStartNow: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onRetry: vi.fn(),
    onRemove: vi.fn(),
    onTrash: vi.fn(),
    onSelectNone: vi.fn(),
    names: () => [],
    onCopied: vi.fn(),
  };
}

async function openMenu() {
  await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
  const menu = await screen.findByRole('menu');
  // It takes the focus, and with it the keys, a moment after it is drawn.
  await vi.waitFor(() => {
    expect(menu).toContainElement(document.activeElement as HTMLElement | null);
  });
}
const bar = () => screen.getByRole('toolbar', { name: 'Selected downloads' });

describe('SelectionBar', () => {
  it('says how many are selected, then the actions that apply in their order, then "Select none"', () => {
    render(<SelectionBar actions={mixed} {...handlers()} />);

    expect(within(bar()).getByText('5 selected')).toBeInTheDocument();
    const inOrder = [
      'Start 1',
      'Pause 3',
      'Resume 1',
      'Retry 1',
      'Remove',
      'More actions',
      'Select none',
    ].map((name) => within(bar()).getByRole('button', { name }));
    expect(within(bar()).getAllByRole('button')).toEqual(inOrder);
  });

  it('draws no action that applies to none of the rows, and no count for one that applies to all', () => {
    render(
      <SelectionBar
        actions={{
          ...mixed,
          total: 3,
          start: [],
          startNow: { ids: [], count: 0 },
          resume: [],
          retry: NONE,
          trash: [],
          remove: { ...NONE, downloads: ['a', 'b', 'c'] },
        }}
        {...handlers()}
      />,
    );

    expect(within(bar()).getByText('3 selected')).toBeInTheDocument();
    expect(within(bar()).getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    expect(within(bar()).queryByRole('button', { name: /^Start/ })).not.toBeInTheDocument();
    expect(within(bar()).queryByRole('button', { name: /^Resume/ })).not.toBeInTheDocument();
    expect(within(bar()).queryByRole('button', { name: /^Retry/ })).not.toBeInTheDocument();
    expect(within(bar()).getAllByRole('button')).toHaveLength(3);
  });

  it('hands each action the ids it applies to, by kind for Retry', async () => {
    const on = handlers();
    render(<SelectionBar actions={mixed} {...on} />);

    await userEvent.click(screen.getByRole('button', { name: 'Start 1' }));
    await openMenu();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Start 1 now' }));
    await userEvent.click(screen.getByRole('button', { name: 'Pause 3' }));
    await userEvent.click(screen.getByRole('button', { name: 'Resume 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Retry 1' }));
    const none = screen.getByRole('button', { name: 'Select none' });
    // Its keys are said where a person looks for what a button does (#536).
    expect(none).toHaveAttribute('data-tip', 'Select none (Esc)');
    expect(none).toHaveAttribute('aria-keyshortcuts', 'Escape');
    const remove = screen.getByRole('button', { name: 'Remove' });
    expect(remove).toHaveAttribute('data-tip', 'Remove (Delete)');
    expect(remove).toHaveAttribute('aria-keyshortcuts', 'Delete');
    await userEvent.click(none);

    expect(on.onStart).toHaveBeenCalledExactlyOnceWith(['r']);
    expect(on.onStartNow).toHaveBeenCalledExactlyOnceWith(['a']);
    expect(on.onPause).toHaveBeenCalledExactlyOnceWith(['a', 'b', 'c']);
    expect(on.onResume).toHaveBeenCalledExactlyOnceWith(['p']);
    expect(on.onRetry).toHaveBeenCalledExactlyOnceWith(mixed.retry);
    expect(on.onSelectNone).toHaveBeenCalledOnce();
  });

  it('asks before it removes, destructive while unfinished bytes would go, and acts at the second press only', async () => {
    const on = handlers();
    render(<SelectionBar actions={mixed} {...on} />);
    const remove = screen.getByRole('button', { name: 'Remove' });

    await userEvent.click(remove);
    expect(remove).toHaveAccessibleName('Delete 3 unfinished');
    expect(remove).toHaveAttribute('data-variant', 'destructive');
    expect(on.onRemove).not.toHaveBeenCalled();
    await userEvent.click(remove);

    expect(on.onRemove).toHaveBeenCalledExactlyOnceWith(mixed.remove);
  });

  it('asks "Remove N", on the tonal ground, when nothing unfinished would go', async () => {
    render(
      <SelectionBar
        actions={{
          ...mixed,
          start: [],
          startNow: { ids: [], count: 0 },
          pause: [],
          resume: [],
          retry: NONE,
          unfinished: 0,
        }}
        {...handlers()}
      />,
    );
    const remove = screen.getByRole('button', { name: 'Remove' });

    await userEvent.click(remove);

    expect(remove).toHaveAccessibleName('Remove 5');
    expect(remove).toHaveAttribute('data-variant', 'secondary');
    expect(remove).not.toHaveAttribute('data-variant', 'destructive');
  });

  it('takes a held Enter on an action as one press', async () => {
    const on = handlers();
    render(<SelectionBar actions={mixed} {...on} />);
    screen.getByRole('button', { name: 'Pause 3' }).focus();

    await userEvent.keyboard('{Enter>5/}');

    expect(on.onPause).toHaveBeenCalledOnce();
  });

  // Base UI presses at Space's keydown in a toolbar, so at each repeat of it too.
  it.each([
    ['Enter', '{Enter>5/}'],
    ['Space', '{ >5/}'],
  ])('asks once at %s held on Remove, and never answers', async (_, held) => {
    const on = handlers();
    render(<SelectionBar actions={mixed} {...on} />);
    screen.getByRole('button', { name: 'Remove' }).focus();

    await userEvent.keyboard(held);

    expect(screen.getByRole('button', { name: 'Delete 3 unfinished' })).toHaveFocus();
    expect(on.onRemove).not.toHaveBeenCalled();
  });

  describe('as a toolbar, one Tab stop', () => {
    const button = (name: string) => screen.getByRole('button', { name });
    const between = (actions: BarActions) => (
      <>
        <button type="button">Before</button>
        <SelectionBar actions={actions} {...handlers()} />
        <button type="button">After</button>
      </>
    );

    it('is entered at its first button, walked with the arrows, Home and End, and left by Tab', async () => {
      render(between(mixed));
      button('Before').focus();

      await userEvent.tab();
      expect(button('Start 1')).toHaveFocus();
      await userEvent.keyboard('{ArrowRight}');
      expect(button('Pause 3')).toHaveFocus();
      await userEvent.keyboard('{ArrowLeft}');
      expect(button('Start 1')).toHaveFocus();
      await userEvent.keyboard('{End}');
      expect(button('Select none')).toHaveFocus();
      await userEvent.keyboard('{Home}');
      expect(button('Start 1')).toHaveFocus();
      await userEvent.tab();
      expect(button('After')).toHaveFocus();
    });

    it('is entered again at the button last used, from either side', async () => {
      render(between(mixed));
      button('Remove').focus();

      await userEvent.tab();
      expect(button('After')).toHaveFocus();
      await userEvent.tab({ shift: true });
      expect(button('Remove')).toHaveFocus();
      await userEvent.tab({ shift: true });
      expect(button('Before')).toHaveFocus();
      await userEvent.tab();
      expect(button('Remove')).toHaveFocus();
    });

    it('keeps one Tab stop when the button that was it leaves, the focus in it or not', async () => {
      const { rerender } = render(between(mixed));
      const stops = () =>
        within(bar())
          .getAllByRole('button')
          .filter((each) => each.tabIndex === 0);
      button('Pause 3').focus();
      rerender(between({ ...mixed, pause: [] }));
      expect(button('Resume 1')).toHaveFocus();
      expect(stops()).toEqual([button('Resume 1')]);

      button('After').focus();
      rerender(between({ ...mixed, pause: [], resume: [] }));
      expect(stops()).toHaveLength(1);
      await userEvent.tab({ shift: true });
      expect(bar()).toContainElement(document.activeElement as HTMLElement);
    });

    it('takes its question back when an arrow leaves it', async () => {
      render(between(mixed));
      button('Remove').focus();

      await userEvent.keyboard('{Enter}');
      expect(button('Delete 3 unfinished')).toHaveFocus();
      await userEvent.keyboard('{ArrowRight}');

      expect(button('More actions')).toHaveFocus();
      expect(button('Remove')).toBeInTheDocument();
    });
  });

  it('selects none at Escape', async () => {
    const on = handlers();
    render(<SelectionBar actions={mixed} {...on} />);
    screen.getByRole('button', { name: 'Pause 3' }).focus();

    await userEvent.keyboard('{Escape}');

    expect(on.onSelectNone).toHaveBeenCalledOnce();
  });

  it('asks from elsewhere with its Remove, which takes the focus and never answers', () => {
    const on = handlers();
    const ref = createRef<SelectionBarHandle>();
    render(<SelectionBar ref={ref} actions={mixed} {...on} />);

    act(() => {
      ref.current?.askRemove();
    });
    act(() => {
      ref.current?.askRemove();
    });

    expect(screen.getByRole('button', { name: 'Delete 3 unfinished' })).toHaveFocus();
    expect(on.onRemove).not.toHaveBeenCalled();
  });

  describe('when an action leaves under the focus', () => {
    it('hands the focus to the next action present', () => {
      const on = handlers();
      const { rerender } = render(<SelectionBar actions={mixed} {...on} />);
      screen.getByRole('button', { name: 'Pause 3' }).focus();

      rerender(<SelectionBar actions={{ ...mixed, pause: [] }} {...on} />);

      expect(screen.getByRole('button', { name: 'Resume 1' })).toHaveFocus();
    });

    it('hands it to Remove, at worst, which is always there', () => {
      const on = handlers();
      const { rerender } = render(
        <SelectionBar actions={{ ...mixed, resume: [], retry: NONE }} {...on} />,
      );
      screen.getByRole('button', { name: 'Pause 3' }).focus();

      rerender(
        <SelectionBar
          actions={{ ...mixed, pause: [], resume: [], retry: NONE, trash: [] }}
          {...on}
        />,
      );

      expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();
    });

    it('keeps a focus that was elsewhere', () => {
      const on = handlers();
      const { rerender } = render(
        <>
          <SelectionBar actions={mixed} {...on} />
          <button type="button">Elsewhere</button>
        </>,
      );
      screen.getByRole('button', { name: 'Elsewhere' }).focus();

      rerender(
        <>
          <SelectionBar actions={{ ...mixed, pause: [] }} {...on} />
          <button type="button">Elsewhere</button>
        </>,
      );

      expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
    });
  });

  describe('the actions seldom asked, in a menu', () => {
    const item = (name: string) => screen.getByRole('menuitem', { name });

    it('are "Start now" and "Move to trash", and the menu is not there with neither', async () => {
      const on = handlers();
      const { rerender } = render(<SelectionBar actions={mixed} {...on} />);
      await openMenu();
      expect(screen.getAllByRole('menuitem').map((each) => each.textContent)).toEqual([
        'Start 1 now',
        'Move to trash',
      ]);

      rerender(
        <SelectionBar actions={{ ...mixed, startNow: { ids: [], count: 0 }, trash: [] }} {...on} />,
      );
      expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      // The focus was in the menu, which left under it.
      await vi.waitFor(() => {
        expect(screen.getByRole('button', { name: 'Select none' })).toHaveFocus();
      });
    });

    it('asks before it moves the finished files to the trash, and sends them alone at the second press', async () => {
      const on = handlers();
      render(<SelectionBar actions={mixed} {...on} />);
      await openMenu();
      const trash = item('Move to trash');

      await userEvent.click(trash);
      expect(trash).toHaveAccessibleName('Move 1 to trash');
      expect(on.onTrash).not.toHaveBeenCalled();
      await userEvent.click(trash);

      expect(on.onTrash).toHaveBeenCalledExactlyOnceWith(['r']);
      await vi.waitFor(() => {
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      });
      expect(on.onSelectNone).not.toHaveBeenCalled();
    });

    it('never takes a double click, nor a held Enter, as the answer', async () => {
      const on = handlers();
      render(<SelectionBar actions={mixed} {...on} />);
      await openMenu();
      await userEvent.dblClick(item('Move to trash'));
      expect(item('Move 1 to trash')).toBeVisible();

      await userEvent.keyboard('{Escape}');
      await openMenu();
      item('Move to trash').focus();
      await userEvent.keyboard('{Enter>6/}');

      expect(item('Move 1 to trash')).toBeVisible();
      expect(on.onTrash).not.toHaveBeenCalled();
    });

    it('neither acts nor asks at a Space held on its button', async () => {
      const on = handlers();
      render(<SelectionBar actions={{ ...mixed, startNow: { ids: [], count: 0 } }} {...on} />);
      const user = userEvent.setup();
      screen.getByRole('button', { name: 'More actions' }).focus();

      await user.keyboard('{ >}');
      await vi.waitFor(() => {
        expect(item('Move to trash')).toHaveFocus();
      });
      for (let repeat = 0; repeat < 3; repeat++) {
        fireEvent.keyDown(screen.getByRole('menuitem'), { key: ' ', code: 'Space', repeat: true });
      }
      await user.keyboard('{/ }');

      expect(item('Move to trash')).toBeVisible();
      expect(on.onTrash).not.toHaveBeenCalled();
    });

    it('starts once at a double click', async () => {
      const on = handlers();
      render(<SelectionBar actions={mixed} {...on} />);
      await openMenu();
      const start = item('Start 1 now');

      // The item is still under the pointer while the menu goes away.
      const closing = { finished: new Promise(() => undefined), pending: false };
      Object.assign(Element.prototype, { getAnimations: () => [closing] });
      try {
        fireEvent.click(start, { detail: 1 });
        expect(start).toBeInTheDocument();
        fireEvent.click(start, { detail: 2 });
      } finally {
        Reflect.deleteProperty(Element.prototype, 'getAnimations');
      }

      expect(on.onStartNow).toHaveBeenCalledOnce();
    });

    it('takes the question back when it is left', async () => {
      render(<SelectionBar actions={mixed} {...handlers()} />);
      await openMenu();
      await userEvent.click(item('Move to trash'));

      await userEvent.keyboard('{ArrowUp}');

      expect(item('Start 1 now')).toHaveFocus();
      expect(item('Move to trash')).toBeVisible();
    });

    it('closes alone at Escape: the selection stays, and the focus is on its button', async () => {
      const on = handlers();
      render(<SelectionBar actions={mixed} {...on} />);
      await openMenu();

      await userEvent.keyboard('{Escape}');

      expect(on.onSelectNone).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(screen.getByRole('button', { name: 'More actions' })).toHaveFocus();
      });
    });

    it('keeps its keys to itself: Delete asks nothing of the bar', async () => {
      render(<SelectionBar actions={mixed} {...handlers()} />);
      await openMenu();

      await userEvent.keyboard('{Delete}{End}');

      expect(item('Move to trash')).toHaveFocus();
      expect(screen.getByText('Delete 3 unfinished')).toHaveAttribute('aria-hidden', 'true');
    });
  });
});
