import { UpdateRestart } from '@scia/contracts/bridge';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { UpdateOffer } from './update-offer.tsx';

// What the note says while something downloads, and still says once nothing does (#159, #257).
const NOTE =
  '1.0.0-\u2060beta.18 installs when you quit Scia. Pause your downloads to restart now.';

function offer(overrides: Partial<Parameters<typeof UpdateOffer>[0]> = {}) {
  const props = {
    version: '1.0.0-beta.17',
    offered: '1.0.0-beta.18',
    downloading: false,
    onRestart: vi.fn(async (): Promise<unknown> => UpdateRestart.Restarting),
    onGone: vi.fn(),
    notInstalled: false,
    onShowFile: vi.fn(async (): Promise<unknown> => true),
    home: () => screen.queryByRole('textbox', { name: 'Links to download' }),
    ...overrides,
  };
  return {
    props,
    ...render(
      <>
        <input aria-label="Links to download" />
        <UpdateOffer {...props} />
        <p>Something that takes no focus</p>
      </>,
    ),
  };
}

// ViraUI moves the focus as the question opens and as it closes, a moment later.
async function focusOn(name: string) {
  await waitFor(() => {
    expect(screen.getByRole('button', { name })).toHaveFocus();
  });
}

describe('UpdateOffer', () => {
  it('says the version Scia is, and nothing to press, when no update is offered', () => {
    offer({ offered: null });

    expect(screen.getByText('1.0.0-beta.17')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('becomes a button that names the version it leads to, once one is downloaded', () => {
    offer();

    const button = screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAttribute('data-tip', 'Scia 1.0.0-beta.17');
    expect(button).toHaveAccessibleDescription('Scia 1.0.0-beta.17');
    expect(screen.queryByText('1.0.0-beta.17')).not.toBeInTheDocument();
  });

  it('asks before restarting, and restarts on "Restart now"', async () => {
    const { props } = offer();

    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
    const question = screen.getByRole('dialog', {
      name: 'Restart now to install 1.0.0-\u2060beta.18?',
    });
    const opener = screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' });
    expect(opener).toHaveAttribute('aria-expanded', 'true');
    // Its tooltip would cover the question.
    expect(opener).not.toHaveAttribute('data-tip');
    await focusOn('Later');
    expect(props.onRestart).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Restart now' })).toHaveAttribute(
      'data-variant',
      'primary',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));

    expect(props.onRestart).toHaveBeenCalledOnce();
    expect(within(question).getByRole('status')).toHaveTextContent('Restarting…');
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: 'Restart now' })).toHaveAttribute(
        'aria-busy',
        'true',
      );
    });
  });

  it('goes back with "Later", and the focus with it', async () => {
    const { props } = offer();
    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    await userEvent.click(screen.getByRole('button', { name: 'Later' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await focusOn('Update to 1.0.0-beta.18');
    expect(props.onRestart).not.toHaveBeenCalled();
  });

  it('goes back with Escape', async () => {
    offer();
    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await focusOn('Update to 1.0.0-beta.18');
  });

  it('goes back when the person presses elsewhere', async () => {
    render(
      <>
        <UpdateOffer
          version="1.0.0-beta.17"
          offered="1.0.0-beta.18"
          notInstalled={false}
          downloading={false}
          onRestart={vi.fn(async () => UpdateRestart.Restarting)}
          onShowFile={vi.fn(async () => true)}
          onGone={vi.fn()}
          home={() => null}
        />
        <button type="button">Elsewhere</button>
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('offers no restart while something downloads, says the update installs at the quit, and how to restart now', async () => {
    const { props } = offer({ downloading: true });

    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    expect(screen.getByRole('dialog')).toHaveAccessibleName(NOTE);
    expect(screen.queryByRole('button', { name: 'Restart now' })).not.toBeInTheDocument();
    await focusOn('Close');
    expect(props.onRestart).not.toHaveBeenCalled();
  });

  it('becomes the note, with the focus on Close, when a download starts while it asks', async () => {
    const { props, rerender } = offer();
    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
    await focusOn('Later');

    rerender(
      <>
        <input aria-label="Links to download" />
        <UpdateOffer {...props} downloading />
        <p>Something that takes no focus</p>
      </>,
    );

    expect(screen.getByRole('dialog')).toHaveAccessibleName(NOTE);
    await focusOn('Close');
  });

  it('says so when main does not restart, in words true whatever kept it', async () => {
    offer({ onRestart: vi.fn(async () => UpdateRestart.Busy) });
    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));

    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Scia could not restart now. 1.0.0-\u2060beta.18 installs when you quit Scia.',
    );
    // Pausing is no remedy when the engine is what did not answer.
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Pause');
    await focusOn('Close');
  });

  it('says the same when main fails to answer', async () => {
    offer({
      onRestart: vi.fn(async () => {
        throw new Error('main said nothing');
      }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));

    expect(screen.getByRole('dialog')).toHaveTextContent('Scia could not restart now.');
  });

  it('closes, and says the offer is gone, when main has nothing to restart for', async () => {
    const { props } = offer({ onRestart: vi.fn(async () => UpdateRestart.Nothing) });
    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(props.onGone).toHaveBeenCalledOnce();
  });

  it('offers no way back while it restarts: "Later" does nothing then, and says so', async () => {
    offer({ onRestart: vi.fn(() => new Promise<unknown>(() => undefined)) });
    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));

    const later = screen.getByRole('button', { name: 'Later' });
    expect(later).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Restart now' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await userEvent.click(later);

    expect(screen.getByRole('dialog')).toHaveTextContent('Restarting…');
  });

  it('asks once for a burst of presses on "Restart now"', async () => {
    const { props } = offer({ onRestart: vi.fn(() => new Promise<unknown>(() => undefined)) });
    await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    await userEvent.dblClick(screen.getByRole('button', { name: 'Restart now' }));

    expect(props.onRestart).toHaveBeenCalledOnce();
  });

  describe('a key held, and a restart on its way', () => {
    it.each(['Update to 1.0.0-beta.18', 'Later'])(
      'does not restart for Enter held on %s',
      async (name) => {
        const { props } = offer();
        if (name === 'Later') {
          await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
        }
        screen.getByRole('button', { name }).focus();

        await userEvent.keyboard('{Enter>6/}');

        expect(props.onRestart).not.toHaveBeenCalled();
      },
    );

    it('does not open the question again for Enter held on Close', async () => {
      offer({ downloading: true });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      screen.getByRole('button', { name: 'Close' }).focus();

      await userEvent.keyboard('{Enter>6/}');

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    async function restarting() {
      const run = offer({ onRestart: vi.fn(() => new Promise<unknown>(() => undefined)) });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));
      return run;
    }

    it('stays while it restarts: Escape', async () => {
      await restarting();
      await userEvent.keyboard('{Escape}');
      expect(screen.getByRole('dialog')).toHaveTextContent('Restarting…');
    });

    it('stays while it restarts: a press elsewhere', async () => {
      await restarting();
      await userEvent.click(screen.getByText('Something that takes no focus'));
      expect(screen.getByRole('dialog')).toHaveTextContent('Restarting…');
    });

    it('stays while it restarts: the focus going elsewhere', async () => {
      await restarting();
      act(() => {
        screen.getByRole('textbox', { name: 'Links to download' }).focus();
      });
      expect(screen.getByRole('dialog')).toHaveTextContent('Restarting…');
    });

    it('stays while it restarts: a press of the button it hangs from', async () => {
      await restarting();
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      expect(screen.getByRole('dialog')).toHaveTextContent('Restarting…');
    });
  });

  describe('going away', () => {
    const page = (props: Parameters<typeof UpdateOffer>[0]) => (
      <>
        <input aria-label="Links to download" />
        <UpdateOffer {...props} />
        <p>Something that takes no focus</p>
      </>
    );

    it('goes for a press on something that takes no focus', async () => {
      offer();
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      await userEvent.click(screen.getByText('Something that takes no focus'));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('goes when the focus leaves for elsewhere', async () => {
      offer();
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      await focusOn('Later');
      act(() => {
        screen.getByRole('textbox', { name: 'Links to download' }).focus();
      });

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });

    it('hears Escape after a press on its text', async () => {
      offer();
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      await userEvent.click(screen.getByText('Restart now to install 1.0.0-\u2060beta.18?'));

      await userEvent.keyboard('{Escape}');

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('closes with Escape from the button it hangs from', async () => {
      offer();
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }).focus();

      await userEvent.keyboard('{Escape}');

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('gives the focus back to the button with Close', async () => {
      offer({ downloading: true });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      await userEvent.click(screen.getByRole('button', { name: 'Close' }));

      await focusOn('Update to 1.0.0-beta.18');
    });

    it('stays the note when the download ends: Close does not become Restart now', async () => {
      const { props, rerender } = offer({ downloading: true });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      rerender(page({ ...props, downloading: false }));

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Restart now' })).not.toBeInTheDocument();
    });

    // The note stays open after the last download ends, so it says nothing of whether Scia is
    // downloading now (#257).
    it('keeps words that stay true once the downloads end', async () => {
      const { props, rerender } = offer({ downloading: true });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      rerender(page({ ...props, downloading: false }));

      expect(screen.getByRole('dialog')).toHaveAccessibleName(NOTE);
      expect(screen.getByRole('dialog')).not.toHaveTextContent('Scia is downloading');
    });

    it('hands the focus to the field when main has nothing to restart for and the offer goes', async () => {
      const { props, rerender } = offer({ onRestart: vi.fn(async () => UpdateRestart.Nothing) });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));
      await focusOn('Update to 1.0.0-beta.18');

      rerender(page({ ...props, offered: null }));

      expect(screen.getByRole('textbox', { name: 'Links to download' })).toHaveFocus();
    });

    it('leaves a focus that went elsewhere where it is when the offer goes', async () => {
      const props = {
        version: '1.0.0-beta.17',
        offered: '1.0.0-beta.18',
        notInstalled: false,
        downloading: false,
        onRestart: vi.fn(async () => UpdateRestart.Restarting),
        onShowFile: vi.fn(async () => true),
        onGone: vi.fn(),
        home: () => screen.queryByRole('textbox', { name: 'Links to download' }),
      };
      const page = (offered: string | null) => (
        <>
          <input aria-label="Links to download" />
          <UpdateOffer {...props} offered={offered} />
          <button type="button">Elsewhere</button>
        </>
      );
      const { rerender } = render(page('1.0.0-beta.18'));
      act(() => {
        screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }).focus();
      });
      act(() => {
        screen.getByRole('button', { name: 'Elsewhere' }).focus();
      });

      rerender(page(null));

      expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
    });

    it('closes with the offer, hands the focus on, and does not come back open with the next', async () => {
      const { props, rerender } = offer();
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      rerender(page({ ...props, offered: null }));
      expect(screen.getByRole('textbox', { name: 'Links to download' })).toHaveFocus();

      rerender(page({ ...props, offered: '1.0.0-beta.19' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  // The window losing the activation blurs the focused control and leaves it the document's focus.
  describe('while the window is in the background', () => {
    const page = (props: Parameters<typeof UpdateOffer>[0]) => (
      <>
        <input aria-label="Links to download" />
        <UpdateOffer {...props} />
      </>
    );

    it('hands the focus of its button to the field when the offer goes', () => {
      const { props, rerender } = offer();
      const button = screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' });
      act(() => {
        button.focus();
      });

      fireEvent.blur(button);
      rerender(page({ ...props, offered: null }));

      expect(screen.getByRole('textbox', { name: 'Links to download' })).toHaveFocus();
    });

    it('hands the focus of its question to the button when a newer version closes it', async () => {
      const { props, rerender } = offer({ notInstalled: true });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      await focusOn('Close');
      const close = screen.getByRole('button', { name: 'Close' });

      fireEvent.blur(close);
      rerender(page({ ...props, offered: '1.0.0-beta.19', notInstalled: false }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await focusOn('Update to 1.0.0-beta.19');
    });
  });

  describe('a focus that moved on', () => {
    const base = {
      version: '1.0.0-beta.17',
      offered: '1.0.0-beta.18' as string | null,
      notInstalled: false,
      downloading: false,
      onShowFile: vi.fn(async (): Promise<unknown> => true),
      onGone: vi.fn(),
      home: () => screen.queryByRole('textbox', { name: 'Links to download' }),
    };
    const page = (props: Parameters<typeof UpdateOffer>[0]) => (
      <>
        <input aria-label="Links to download" />
        <UpdateOffer {...props} />
        <button type="button">Elsewhere</button>
      </>
    );

    it('is not pulled back to Close when main refuses after the person went elsewhere', async () => {
      let answer: (value: unknown) => void = () => undefined;
      const onRestart = vi.fn(
        () =>
          new Promise<unknown>((resolve) => {
            answer = resolve;
          }),
      );
      render(page({ ...base, onRestart }));
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));
      act(() => {
        screen.getByRole('textbox', { name: 'Links to download' }).focus();
      });

      await act(async () => {
        answer(UpdateRestart.Busy);
        await Promise.resolve();
      });

      expect(screen.getByRole('dialog')).toHaveTextContent('Scia could not restart now.');
      expect(screen.getByRole('textbox', { name: 'Links to download' })).toHaveFocus();
    });

    it('does not come back open after an offer that left while main was restarting', async () => {
      let answer: (value: unknown) => void = () => undefined;
      const onRestart = vi.fn(
        () =>
          new Promise<unknown>((resolve) => {
            answer = resolve;
          }),
      );
      const { rerender } = render(page({ ...base, onRestart }));
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));

      rerender(page({ ...base, onRestart, offered: null }));
      await act(async () => {
        answer(UpdateRestart.Busy);
        await Promise.resolve();
      });
      rerender(page({ ...base, onRestart, offered: '1.0.0-beta.19' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('does not come back open after an offer that left while main was restarting, and main failed', async () => {
      let fail: (error: unknown) => void = () => undefined;
      const onRestart = vi.fn(
        () =>
          new Promise<unknown>((_, reject) => {
            fail = reject;
          }),
      );
      const { rerender } = render(page({ ...base, onRestart }));
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));

      rerender(page({ ...base, onRestart, offered: null }));
      await act(async () => {
        fail(new Error('main said nothing'));
        await Promise.resolve();
      });
      rerender(page({ ...base, onRestart, offered: '1.0.0-beta.19' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('keeps the focus on "Restart now" while main restarts, not on a "Later" that does nothing', async () => {
      const onRestart = vi.fn(() => new Promise<unknown>(() => undefined));
      render(page({ ...base, onRestart }));
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));

      expect(screen.getByRole('button', { name: 'Restart now' })).toHaveFocus();
    });

    it('leaves a focus elsewhere alone when a second offer comes and goes untouched', () => {
      const onRestart = vi.fn(async () => UpdateRestart.Restarting);
      const { rerender } = render(page({ ...base, onRestart }));
      act(() => {
        screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }).focus();
      });
      rerender(page({ ...base, onRestart, offered: null }));
      act(() => {
        screen.getByRole('button', { name: 'Elsewhere' }).focus();
      });

      rerender(page({ ...base, onRestart, offered: '1.0.0-beta.19' }));
      rerender(page({ ...base, onRestart, offered: null }));

      expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
    });
  });

  describe('an update a quit before could not install (#455)', () => {
    const SAID =
      'Scia could not install 1.0.0-\u2060beta.18. Its file is downloaded: install it yourself from its folder.';
    const NOT_SHOWN =
      'Scia could not open the folder. Download 1.0.0-\u2060beta.18 from github.com/m-bonanno/scia/releases.';

    it('says it was not installed and offers its folder, not a restart', async () => {
      offer({ notInstalled: true });

      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      expect(screen.getByRole('dialog', { name: SAID })).toBeVisible();
      await focusOn('Close');
      expect(screen.getByRole('button', { name: 'Show in folder' })).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Restart now' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Later' })).not.toBeInTheDocument();
    });

    it('says the same while something downloads: no restart is offered to wait for', async () => {
      offer({ notInstalled: true, downloading: true });

      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      expect(screen.getByRole('dialog', { name: SAID })).toBeVisible();
      expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    });

    it('asks main to show the file, and stays open with the focus where it was', async () => {
      const { props } = offer({ notInstalled: true });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      await userEvent.click(screen.getByRole('button', { name: 'Show in folder' }));

      expect(props.onShowFile).toHaveBeenCalledOnce();
      expect(screen.getByRole('dialog', { name: SAID })).toBeVisible();
      await focusOn('Show in folder');
      expect(screen.getByRole('status')).toHaveTextContent('');
      expect(props.onRestart).not.toHaveBeenCalled();
    });

    it.each([
      ['main could not show it', async (): Promise<unknown> => false],
      ['main failed', async (): Promise<unknown> => Promise.reject(new Error('no'))],
    ])('says where to get it when %s', async (_case, onShowFile) => {
      offer({ notInstalled: true, onShowFile });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      await userEvent.click(screen.getByRole('button', { name: 'Show in folder' }));

      expect(await screen.findByRole('status')).toHaveTextContent(NOT_SHOWN);
    });

    // Two asks of the same thing: an answer for a popover closed meanwhile says nothing.
    it('says nothing of an answer that comes back once the popover closed', async () => {
      let answer: (shown: unknown) => void = () => undefined;
      offer({
        notInstalled: true,
        onShowFile: () =>
          new Promise<unknown>((resolve) => {
            answer = resolve;
          }),
      });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      await userEvent.click(screen.getByRole('button', { name: 'Show in folder' }));
      await userEvent.click(screen.getByRole('button', { name: 'Close' }));

      await act(async () => {
        answer(false);
        await Promise.resolve();
      });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      expect(screen.getByRole('status')).toHaveTextContent('');
    });

    it('goes back with "Close", and the focus with it', async () => {
      offer({ notInstalled: true });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      await userEvent.click(screen.getByRole('button', { name: 'Close' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await focusOn('Update to 1.0.0-beta.18');
    });

    it('offers the next version as ever, its question closed', async () => {
      const { rerender, props } = offer({ notInstalled: true });
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));

      rerender(
        <>
          <input aria-label="Links to download" />
          <UpdateOffer {...props} offered="1.0.0-beta.19" notInstalled={false} />
          <p>Something that takes no focus</p>
        </>,
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      // The focus the popover held goes to the button that stays.
      await focusOn('Update to 1.0.0-beta.19');
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.19' }));

      expect(
        screen.getByRole('dialog', { name: 'Restart now to install 1.0.0-\u2060beta.19?' }),
      ).toBeVisible();
    });
  });

  describe('a newer version offered', () => {
    function newer(props: Parameters<typeof UpdateOffer>[0], rerender: (ui: ReactNode) => void) {
      rerender(
        <>
          <input aria-label="Links to download" />
          <UpdateOffer {...props} offered="1.0.0-beta.19" />
          <p>Something that takes no focus</p>
        </>,
      );
    }

    it('leaves a focus that is elsewhere where it is', async () => {
      const { rerender, props } = offer();
      await userEvent.click(screen.getByRole('textbox', { name: 'Links to download' }));

      newer(props, rerender);

      expect(screen.getByRole('textbox', { name: 'Links to download' })).toHaveFocus();
    });

    it('leaves the focus in a question that stays open', async () => {
      const { rerender, props } = offer();
      await userEvent.click(screen.getByRole('button', { name: 'Update to 1.0.0-beta.18' }));
      await focusOn('Later');

      newer(props, rerender);

      await focusOn('Later');
    });
  });
});
