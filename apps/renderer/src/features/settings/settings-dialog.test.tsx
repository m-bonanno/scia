import { type Settings, settingsPatchSchema } from '@scia/contracts';
import type { ComponentProps } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api.ts';
import { SettingsDialog } from './settings-dialog.tsx';
import { useLearnedSettings } from './use-learned-settings.ts';

const settings = {
  maxConcurrentDownloads: 3,
  connectionsPerDownload: 8,
  downloadDirectory: '/home/me/Downloads',
  speedLimitBytesPerSecond: null,
  theme: 'black-tie',
  betaUpdates: false,
  watchClipboard: false,
} as const;
const MIB = 1024 * 1024;

const ignore = () => undefined;

// Settings as the page holds it: the settings learned and the series of asks are the page's.
function Dialog({
  onSettings = ignore,
  ...props
}: Omit<ComponentProps<typeof SettingsDialog>, 'settings' | 'learn'> & {
  readonly onSettings?: (learned: Settings) => void;
}) {
  const learned = useLearnedSettings(onSettings);
  return <SettingsDialog {...props} settings={learned.settings} learn={learned.learn} />;
}

describe('SettingsDialog', () => {
  beforeAll(() => {
    // jsdom does not open dialogs: enough of them for what is inside to be reachable.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });

  beforeEach(() => {
    vi.spyOn(api, 'settings').mockResolvedValue(settings);
    vi.spyOn(api, 'integrations').mockResolvedValue([
      { id: 'alldebrid', connected: false, account: null, failure: null, keyNotRead: false },
    ]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete window.scia;
  });

  function aShell(chooseDownloadFolder: () => Promise<unknown>) {
    window.scia = {
      apiToken: 'token',
      version: '1.0.0',
      platform: 'win32',
      revealDownload: vi.fn(async () => undefined),
      openDownload: vi.fn(async () => undefined),
      openGroupFolder: vi.fn(async () => undefined),
      trashDownloads: vi.fn(async () => ({ removed: 0, refused: 0 })),
      chooseDownloadFolder,
      themeChanged: vi.fn(async () => undefined),
      updateOffered: vi.fn(async () => null),
      onUpdateChanged: vi.fn(() => () => undefined),
      restartToUpdate: vi.fn(async () => 'nothing'),
      showUpdateFile: vi.fn(async (): Promise<unknown> => false),
      openCodePage: vi.fn(async () => undefined),
      openSupportPage: vi.fn(async () => undefined),
    };
  }

  // The room it keeps under its end, only where the notices would lie over it (#143). jsdom lays
  // nothing out: what the dialog shows is as tall as the spec says, and so is the window.
  describe('the room under the notices', () => {
    let shown = 900;
    let measureAgain: () => void = ignore;
    class Watching implements ResizeObserver {
      readonly #told: ResizeObserverCallback;
      constructor(told: ResizeObserverCallback) {
        this.#told = told;
      }
      observe() {
        measureAgain = () => {
          this.#told([], this);
        };
      }
      unobserve() {
        measureAgain = ignore;
      }
      disconnect() {
        measureAgain = ignore;
      }
    }
    beforeEach(() => {
      shown = 900;
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => shown);
      vi.stubGlobal('innerHeight', 720);
      vi.stubGlobal('ResizeObserver', Watching);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });
    const room = () => screen.getByRole('dialog').style.getPropertyValue('--notices-height');

    it('is what the notices cover of a dialog at its tallest, 38 px short of the window', () => {
      render(
        <Dialog
          open
          onClose={ignore}
          onError={ignore}
          onSettings={ignore}
          tell={ignore}
          noticesHeight={80}
        />,
      );

      // It ends 19 px above the window's bottom, at 701; the notices begin at 640.
      expect(room()).toBe('61px');
    });

    it('is measured again when what it shows grows', () => {
      shown = 300;
      render(
        <Dialog
          open
          onClose={ignore}
          onError={ignore}
          onSettings={ignore}
          tell={ignore}
          noticesHeight={80}
        />,
      );
      expect(room()).toBe('0px');

      shown = 900;
      act(() => {
        measureAgain();
      });

      expect(room()).toBe('61px');
    });

    it('is measured again when the window changes size', () => {
      vi.stubGlobal('innerHeight', 1000);
      shown = 640;
      render(
        <Dialog
          open
          onClose={ignore}
          onError={ignore}
          onSettings={ignore}
          tell={ignore}
          noticesHeight={80}
        />,
      );
      expect(room()).toBe('0px');

      vi.stubGlobal('innerHeight', 720);
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });

      expect(room()).toBe('61px');
    });
  });

  it('shows the limits and the folder', async () => {
    const onSettings = vi.fn();
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={onSettings} tell={ignore} />);

    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(await screen.findByText('Simultaneous downloads')).toBeInTheDocument();
    expect(screen.getByText('Connections per download')).toBeInTheDocument();
    expect(screen.getByText('/home/me/Downloads')).toBeInTheDocument();
    // Whoever opened it learns what was read, not only what is changed here.
    expect(onSettings).toHaveBeenCalledExactlyOnceWith(settings);
  });

  it('offers a way to support Scia, beside its version (#271)', async () => {
    aShell(async () => 'kept');
    const openSupportPage = vi.fn(async () => undefined);
    window.scia = { ...window.scia!, openSupportPage };
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Support Scia' }));

    expect(openSupportPage).toHaveBeenCalledOnce();
    expect(screen.getByText('Scia 1.0.0')).toBeInTheDocument();
  });

  it('reaches "Support Scia" by Tab, after the last setting', async () => {
    aShell(async () => 'kept');
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    (await screen.findByRole('switch', { name: 'Beta versions' })).focus();

    await userEvent.tab();

    expect(screen.getByRole('button', { name: 'Support Scia' })).toHaveFocus();
  });

  describe('the links of the clipboard', () => {
    it('are not taken until the person turns the switch on, and the engine keeps it', async () => {
      aShell(async () => 'kept');
      const updateSettings = vi
        .spyOn(api, 'updateSettings')
        .mockResolvedValue({ ...settings, watchClipboard: true });
      render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

      const watch = await screen.findByRole('switch', { name: 'Take links from the clipboard' });
      expect(watch).not.toBeChecked();
      expect(watch).toHaveAccessibleDescription(
        'Links to files and videos you copy appear in the list, ready to start.',
      );

      watch.focus();
      await userEvent.keyboard(' ');

      expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ watchClipboard: true });
      expect(
        await screen.findByRole('switch', { name: 'Take links from the clipboard' }),
      ).toBeChecked();
    });

    it('stay as the engine keeps them when it refuses the change, and the change lost is named', async () => {
      aShell(async () => 'kept');
      const update = vi.spyOn(api, 'updateSettings').mockRejectedValue(new Error('refused'));
      const tell = vi.fn();
      render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={tell} />);

      await userEvent.click(
        await screen.findByRole('switch', { name: 'Take links from the clipboard' }),
      );

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(
          'Scia could not change whether it takes links from the clipboard. Try again.',
        );
      });
      expect(update).toHaveBeenCalledExactlyOnceWith({ watchClipboard: true });
      expect(
        screen.getByRole('switch', { name: 'Take links from the clipboard' }),
      ).not.toBeChecked();
    });

    it('are offered only in the desktop app, which reads the clipboard', async () => {
      render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
      await screen.findByText('Simultaneous downloads');
      expect(
        screen.queryByRole('switch', { name: 'Take links from the clipboard' }),
      ).not.toBeInTheDocument();
    });
  });

  describe('the beta versions', () => {
    it('are off until the person turns them on, and the engine keeps the switch', async () => {
      aShell(async () => 'kept');
      const updateSettings = vi
        .spyOn(api, 'updateSettings')
        .mockResolvedValue({ ...settings, betaUpdates: true });
      render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

      const betas = await screen.findByRole('switch', { name: 'Beta versions' });
      expect(betas).not.toBeChecked();
      expect(betas).toHaveAccessibleDescription(
        'Also update to versions still being tried. Scia updates itself when you quit it.',
      );

      await userEvent.click(betas);

      expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ betaUpdates: true });
      expect(await screen.findByRole('switch', { name: 'Beta versions' })).toBeChecked();
    });

    it('are switched off again with the keyboard', async () => {
      aShell(async () => 'kept');
      vi.spyOn(api, 'settings').mockResolvedValue({ ...settings, betaUpdates: true });
      const updateSettings = vi.spyOn(api, 'updateSettings').mockResolvedValue(settings);
      render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

      const betas = await screen.findByRole('switch', { name: 'Beta versions' });
      expect(betas).toBeChecked();
      betas.focus();
      await userEvent.keyboard(' ');

      expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ betaUpdates: false });
      expect(await screen.findByRole('switch', { name: 'Beta versions' })).not.toBeChecked();
    });

    it('stay as the engine keeps them when it refuses the change, and the change lost is named', async () => {
      aShell(async () => 'kept');
      vi.spyOn(api, 'updateSettings').mockRejectedValue(new Error('The engine is restarting.'));
      const onError = vi.fn();
      const tell = vi.fn();
      render(<Dialog open onClose={ignore} onError={onError} onSettings={ignore} tell={tell} />);

      await userEvent.click(await screen.findByRole('switch', { name: 'Beta versions' }));

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(
          'Scia could not change whether it updates to beta versions. Try again.',
        );
      });
      expect(onError).not.toHaveBeenCalled();
      expect(screen.getByRole('switch', { name: 'Beta versions' })).not.toBeChecked();
    });

    it('are offered only where Scia updates itself', async () => {
      render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
      await screen.findByText('Simultaneous downloads');
      expect(screen.queryByRole('switch', { name: 'Beta versions' })).not.toBeInTheDocument();
    });

    it('are offered on Linux, whose AppImage and .deb update themselves', async () => {
      aShell(async () => 'kept');
      window.scia = { ...window.scia!, platform: 'linux' };
      render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
      expect(await screen.findByRole('switch', { name: 'Beta versions' })).toBeInTheDocument();
    });

    it('are not offered on a system whose releases carry no package', async () => {
      aShell(async () => 'kept');
      window.scia = { ...window.scia!, platform: 'darwin' };
      render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
      await screen.findByText('Simultaneous downloads');
      expect(screen.queryByRole('switch', { name: 'Beta versions' })).not.toBeInTheDocument();
    });
  });

  it('lists the services Scia connects to, after the settings', async () => {
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

    const integrations = await screen.findByRole('region', { name: 'Integrations' });
    expect(within(integrations).getByText('AllDebrid')).toBeInTheDocument();
    const folder = screen.getByText('Download folder');
    expect(folder.compareDocumentPosition(integrations)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('changes the folder through the desktop shell, naming no path itself, and shows what the engine kept', async () => {
    const chooseDownloadFolder = vi.fn(async () => 'changed');
    aShell(chooseDownloadFolder);
    vi.spyOn(api, 'settings')
      .mockResolvedValueOnce(settings)
      .mockResolvedValueOnce({ ...settings, downloadDirectory: '/media/films' });
    const onSettings = vi.fn();
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={onSettings} tell={ignore} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Change…' }));

    expect(chooseDownloadFolder).toHaveBeenCalledExactlyOnceWith();
    expect(await screen.findByText('/media/films')).toBeInTheDocument();
    expect(onSettings).toHaveBeenLastCalledWith({ ...settings, downloadDirectory: '/media/films' });
  });

  // The owner, #40: a button in words, like the others of Settings, not an icon whose words are
  // only a tooltip. Its one word is told what it changes by the setting it sits beside.
  it('offers to change the folder in words, described by the folder it changes', async () => {
    aShell(async () => 'kept');
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

    const change = await screen.findByRole('button', { name: 'Change…' });

    expect(change).toHaveTextContent(/^Change…$/);
    expect(change).not.toHaveAttribute('title');
    expect(change).toHaveAccessibleDescription('Download folder /home/me/Downloads');
  });

  // #40: a path cut at its end hid the name just chosen. Written right to left, the box cuts its
  // start; the path inside it keeps its own order. That the name shows is read in the built app
  // (`apps/desktop/e2e/settings.e2e.test.ts`): jsdom lays nothing out.
  it('cuts a long path at its start, so that the folder’s own name shows', async () => {
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

    const path = await screen.findByText('/home/me/Downloads');

    expect(path).toHaveAttribute('dir', 'ltr');
    expect(path.closest('output')).toHaveAttribute('dir', 'rtl');
    // The tooltip takes the direction of what carries the title: the path's own, left to right,
    // or its neutral ends — `D:\`, a leading `/` — would move to the other end (round 1 of #278).
    expect(path).toHaveAttribute('title', '/home/me/Downloads');
    expect(path.closest('output')).not.toHaveAttribute('title');
  });

  // The folder read again is the one before, as after a failure of main: the refusal is the
  // folder's to say, and a notice that the folder did not change would say it twice (#142).
  it('says so, by the folder, when the engine refused the one that was chosen', async () => {
    aShell(async () => 'refused');
    const onError = vi.fn();
    const onSettings = vi.fn();
    const tell = vi.fn();
    render(<Dialog open onClose={ignore} onError={onError} onSettings={onSettings} tell={tell} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Change…' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Scia could not use the folder you chose. Choose one it can write to.',
    );
    await vi.waitFor(() => {
      expect(onSettings).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText('/home/me/Downloads')).toBeInTheDocument();
    expect(tell).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  // A message that belongs to a control describes it (`apps/renderer/CLAUDE.md`, "Behaviour"): an
  // alert is said once, and whoever comes back to "Change…" hears the refusal with the folder.
  it('describes Change… by the refusal while the folder is refused, and no longer once it is chosen again', async () => {
    const chooseDownloadFolder = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce('refused')
      .mockResolvedValueOnce('kept');
    aShell(chooseDownloadFolder);
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const change = await screen.findByRole('button', { name: 'Change…' });

    await userEvent.click(change);
    await screen.findByRole('alert');

    expect(change).toHaveAccessibleDescription(
      'Download folder /home/me/Downloads Scia could not use the folder you chose. Choose one it can write to.',
    );

    await userEvent.click(change);
    await vi.waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    expect(change).toHaveAccessibleDescription('Download folder /home/me/Downloads');
  });

  // Main fails for the system's dialog as for an engine silent before or after it (#142): what is
  // true of every cause is that the folder did not change — once the engine, read again, says so.
  // Not "the engine is not responding", and not by the folder: nothing is wrong with the folder.
  it('tells that the folder did not change when main failed, and the folder read again is the same', async () => {
    aShell(async () => {
      throw new Error('Error invoking remote method: the dialog did not open');
    });
    const read = vi.spyOn(api, 'settings').mockResolvedValue(settings);
    const onError = vi.fn();
    const tell = vi.fn();
    render(<Dialog open onClose={ignore} onError={onError} onSettings={ignore} tell={tell} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Change…' }));

    await vi.waitFor(() => {
      expect(tell).toHaveBeenCalledExactlyOnceWith(
        'Scia could not change the download folder. Try again.',
      );
    });
    expect(onError).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('tells nothing of a failure of main when the folder read again shows that it changed', async () => {
    aShell(async () => {
      throw new Error('Error invoking remote method: the engine said nothing');
    });
    const read = vi
      .spyOn(api, 'settings')
      .mockResolvedValueOnce(settings)
      // The engine may have taken the folder after main stopped waiting for its answer.
      .mockResolvedValueOnce({ ...settings, downloadDirectory: '/media/films' });
    const onError = vi.fn();
    const tell = vi.fn();
    render(<Dialog open onClose={ignore} onError={onError} onSettings={ignore} tell={tell} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Change…' }));

    expect(await screen.findByText('/media/films')).toBeInTheDocument();
    expect(onError).not.toHaveBeenCalled();
    expect(tell).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('takes an answer it does not know as a failure, and reports a folder it cannot read again', async () => {
    aShell(async () => 'something else');
    const unread = new Error('the engine is restarting');
    vi.spyOn(api, 'settings').mockResolvedValueOnce(settings).mockRejectedValueOnce(unread);
    const onError = vi.fn();
    const tell = vi.fn();
    render(<Dialog open onClose={ignore} onError={onError} onSettings={ignore} tell={tell} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Change…' }));

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledExactlyOnceWith(unread);
    });
    expect(tell).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('/home/me/Downloads')).toBeInTheDocument();
  });

  it('tells that the folder did not change when main answered what it does not know', async () => {
    aShell(async () => 'something else');
    const tell = vi.fn();
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={tell} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Change…' }));

    await vi.waitFor(() => {
      expect(tell).toHaveBeenCalledExactlyOnceWith(
        'Scia could not change the download folder. Try again.',
      );
    });
  });

  // The folder read again is the one before, as after a failure of main, and nothing went wrong:
  // a notice that the folder did not change would answer a question nobody asked (#142).
  it('says nothing when the person closed the dialog without choosing', async () => {
    aShell(async () => 'kept');
    const onError = vi.fn();
    const onSettings = vi.fn();
    const tell = vi.fn();
    render(<Dialog open onClose={ignore} onError={onError} onSettings={onSettings} tell={tell} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Change…' }));

    await vi.waitFor(() => {
      expect(onSettings).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText('/home/me/Downloads')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(tell).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('forgets a refusal when Settings is closed, and when the folder is asked for again', async () => {
    const chooseDownloadFolder = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce('refused')
      .mockResolvedValueOnce('refused')
      .mockResolvedValueOnce('kept');
    aShell(chooseDownloadFolder);
    const { rerender } = render(
      <Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />,
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Change…' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    rerender(
      <Dialog open={false} onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />,
    );
    rerender(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: 'Change…' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Change…' }));
    await screen.findByText('/home/me/Downloads');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not offer to change the folder where there is no desktop shell to show the dialog', async () => {
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

    expect(await screen.findByText('/home/me/Downloads')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change…' })).not.toBeInTheDocument();
  });

  it('offers the ten themes by name, the default one first, and keeps the one chosen', async () => {
    const update = vi.spyOn(api, 'updateSettings').mockResolvedValue({ ...settings, theme: 'ice' });
    const onSettings = vi.fn();
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={onSettings} tell={ignore} />);
    const theme = await screen.findByRole('combobox', { name: 'Theme' });

    expect(
      within(theme)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Corallo',
      'Black Tie',
      'Brick',
      'Road Trip',
      'Earth',
      'Bookstore',
      'New Car',
      'Wood Floor',
      'Ice',
      'Space',
    ]);
    expect(theme).toHaveValue('black-tie');
    // Who chooses the variant is said nowhere else: the menu carries it as its description.
    expect(theme).toHaveAccessibleDescription('Light or dark, as your system is.');
    expect(screen.getByRole('combobox', { name: 'Speed limit' })).toHaveAccessibleDescription(
      'For all downloads together.',
    );

    await userEvent.selectOptions(theme, 'Ice');

    expect(update).toHaveBeenCalledExactlyOnceWith({ theme: 'ice' });
    expect(settingsPatchSchema.safeParse(update.mock.calls[0]![0]).success).toBe(true);
    await vi.waitFor(() => {
      expect(theme).toHaveValue('ice');
    });
    expect(onSettings).toHaveBeenLastCalledWith({ ...settings, theme: 'ice' });
  });

  it('keeps a change over a read that was asked before it and answers after it', async () => {
    let answerLate: (read: typeof settings) => void = ignore;
    vi.spyOn(api, 'settings')
      .mockResolvedValueOnce(settings)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answerLate = resolve;
        }),
      );
    vi.spyOn(api, 'updateSettings').mockResolvedValue({ ...settings, theme: 'ice' });
    const onSettings = vi.fn();
    const { rerender } = render(
      <Dialog open onClose={ignore} onError={ignore} onSettings={onSettings} tell={ignore} />,
    );
    const theme = await screen.findByRole('combobox', { name: 'Theme' });
    // Settings stays mounted: opened again, it shows what it knew while it reads anew.
    rerender(
      <Dialog
        open={false}
        onClose={ignore}
        onError={ignore}
        onSettings={onSettings}
        tell={ignore}
      />,
    );
    rerender(
      <Dialog open onClose={ignore} onError={ignore} onSettings={onSettings} tell={ignore} />,
    );

    await userEvent.selectOptions(theme, 'Ice');
    await vi.waitFor(() => {
      expect(theme).toHaveValue('ice');
    });
    answerLate(settings);
    await Promise.resolve();
    await Promise.resolve();

    expect(theme).toHaveValue('ice');
    expect(onSettings).toHaveBeenLastCalledWith({ ...settings, theme: 'ice' });
  });

  it('keeps a change over the read made after a folder was chosen, when that read answers after it', async () => {
    aShell(async () => 'changed');
    let answerLate: (read: typeof settings) => void = ignore;
    const read = vi
      .spyOn(api, 'settings')
      .mockResolvedValueOnce(settings)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answerLate = resolve;
        }),
      );
    vi.spyOn(api, 'updateSettings').mockResolvedValue({ ...settings, theme: 'ice' });
    const onSettings = vi.fn();
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={onSettings} tell={ignore} />);
    const theme = await screen.findByRole('combobox', { name: 'Theme' });

    await userEvent.click(screen.getByRole('button', { name: 'Change…' }));
    await vi.waitFor(() => {
      expect(read).toHaveBeenCalledTimes(2);
    });
    await userEvent.selectOptions(theme, 'Ice');
    await vi.waitFor(() => {
      expect(theme).toHaveValue('ice');
    });
    answerLate(settings);
    await Promise.resolve();
    await Promise.resolve();

    expect(theme).toHaveValue('ice');
    expect(onSettings).toHaveBeenLastCalledWith({ ...settings, theme: 'ice' });
  });

  it('sets a speed limit from ready values, and takes it away', async () => {
    const update = vi
      .spyOn(api, 'updateSettings')
      .mockResolvedValueOnce({ ...settings, speedLimitBytesPerSecond: 5 * MIB })
      .mockResolvedValueOnce(settings);
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const limit = await screen.findByRole('combobox', { name: 'Speed limit' });

    expect(
      within(limit)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'No limit',
      '256\u00a0KB/s',
      '512\u00a0KB/s',
      '1.0\u00a0MB/s',
      '2.0\u00a0MB/s',
      '5.0\u00a0MB/s',
      '10.0\u00a0MB/s',
      '25.0\u00a0MB/s',
      '50.0\u00a0MB/s',
    ]);
    expect(limit).toHaveValue('none');

    await userEvent.selectOptions(limit, String(5 * MIB));
    expect(update).toHaveBeenLastCalledWith({ speedLimitBytesPerSecond: 5 * MIB });
    await vi.waitFor(() => {
      expect(limit).toHaveValue(String(5 * MIB));
    });

    await userEvent.selectOptions(limit, 'none');
    expect(update).toHaveBeenLastCalledWith({ speedLimitBytesPerSecond: null });
  });

  it('keeps showing what the engine has when a change of the limit fails, and names the change lost', async () => {
    vi.spyOn(api, 'updateSettings').mockRejectedValue(new Error('refused'));
    const onError = vi.fn();
    const tell = vi.fn();
    render(<Dialog open onClose={ignore} onError={onError} onSettings={ignore} tell={tell} />);
    const limit = await screen.findByRole('combobox', { name: 'Speed limit' });

    await userEvent.selectOptions(limit, String(5 * MIB));

    await vi.waitFor(() => {
      expect(tell).toHaveBeenCalledExactlyOnceWith(
        'Scia could not change the speed limit. Try again.',
      );
    });
    expect(onError).not.toHaveBeenCalled();
    expect(limit).toHaveValue('none');
  });

  // Each stepper changes its own setting, and a change lost is told by that setting's name (#142).
  it.each([
    {
      stepper: 'Simultaneous downloads',
      patch: { maxConcurrentDownloads: 4 },
      kept: '3',
      told: 'Scia could not change the number of simultaneous downloads. Try again.',
    },
    {
      stepper: 'Connections per download',
      patch: { connectionsPerDownload: 9 },
      kept: '8',
      told: 'Scia could not change the number of connections per download. Try again.',
    },
  ])(
    'keeps showing what the engine has when a change of $stepper fails, and names it',
    async ({ stepper, patch, kept, told }) => {
      const update = vi.spyOn(api, 'updateSettings').mockRejectedValue(new Error('refused'));
      const onError = vi.fn();
      const tell = vi.fn();
      render(<Dialog open onClose={ignore} onError={onError} onSettings={ignore} tell={tell} />);
      const group = await screen.findByRole('group', { name: stepper });

      await userEvent.click(within(group).getByRole('button', { name: 'Increase' }));

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(told);
      });
      expect(update).toHaveBeenCalledExactlyOnceWith(patch);
      expect(onError).not.toHaveBeenCalled();
      expect(within(group).getByText(kept)).toBeInTheDocument();
    },
  );

  // A change whose answer was lost may have been kept all the same: the settings are read again,
  // and the change is told lost only when the value read is not the one asked for (#59, #321).
  describe('a change that fails is read again', () => {
    const THEME_LOST = 'Scia could not change the theme. Try again.';
    const failed = () => Promise.reject(new Error('lost'));

    it('shows the value read again, and names the change lost when it is not the one asked', async () => {
      vi.spyOn(api, 'updateSettings').mockImplementation(failed);
      const read = vi
        .spyOn(api, 'settings')
        .mockResolvedValueOnce(settings)
        .mockResolvedValue({ ...settings, speedLimitBytesPerSecond: 2 * MIB });
      const tell = vi.fn();
      render(<Dialog open onClose={ignore} onError={ignore} tell={tell} />);
      const limit = await screen.findByRole('combobox', { name: 'Speed limit' });

      await userEvent.selectOptions(limit, String(5 * MIB));

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(
          'Scia could not change the speed limit. Try again.',
        );
      });
      expect(read).toHaveBeenCalledTimes(2);
      expect(limit).toHaveValue(String(2 * MIB));
    });

    it('says nothing when the value read again is the one asked: the change landed', async () => {
      vi.spyOn(api, 'updateSettings').mockImplementation(failed);
      const read = vi
        .spyOn(api, 'settings')
        .mockResolvedValueOnce(settings)
        .mockResolvedValue({ ...settings, theme: 'space' });
      const tell = vi.fn();
      render(<Dialog open onClose={ignore} onError={ignore} tell={tell} />);
      const theme = await screen.findByRole('combobox', { name: 'Theme' });

      await userEvent.selectOptions(theme, 'Space');

      await vi.waitFor(() => {
        expect(theme).toHaveValue('space');
      });
      expect(read).toHaveBeenCalledTimes(2);
      expect(tell).not.toHaveBeenCalled();
    });

    it('names the change lost, and nothing else, when the read again fails too', async () => {
      vi.spyOn(api, 'updateSettings').mockImplementation(failed);
      vi.spyOn(api, 'settings')
        .mockResolvedValueOnce(settings)
        .mockRejectedValue(new Error('silent'));
      const tell = vi.fn();
      const onError = vi.fn();
      render(<Dialog open onClose={ignore} onError={onError} tell={tell} />);

      await userEvent.selectOptions(
        await screen.findByRole('combobox', { name: 'Theme' }),
        'Space',
      );

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(THEME_LOST);
      });
      expect(onError).not.toHaveBeenCalled();
    });

    it('says nothing when a change asked twice failed the second time and the first landed', async () => {
      let answerFirst: (kept: typeof settings | Record<string, unknown>) => void = ignore;
      vi.spyOn(api, 'updateSettings')
        .mockReturnValueOnce(
          new Promise((resolve) => {
            answerFirst = resolve as typeof answerFirst;
          }),
        )
        .mockImplementationOnce(failed);
      vi.spyOn(api, 'settings')
        .mockResolvedValueOnce(settings)
        .mockResolvedValue({ ...settings, maxConcurrentDownloads: 4 });
      const tell = vi.fn();
      render(<Dialog open onClose={ignore} onError={ignore} tell={tell} />);
      const group = await screen.findByRole('group', { name: 'Simultaneous downloads' });
      const increase = within(group).getByRole('button', { name: 'Increase' });

      await userEvent.click(increase);
      await userEvent.click(increase);
      await act(async () => {
        answerFirst({ ...settings, maxConcurrentDownloads: 4 });
        await Promise.resolve();
      });

      expect(await within(group).findByText('4')).toBeInTheDocument();
      await vi.waitFor(() => {
        expect(api.settings).toHaveBeenCalledTimes(2);
      });
      expect(tell).not.toHaveBeenCalled();
    });

    it('keeps the engine’s value of a stepper whose change landed before a change of the theme failed', async () => {
      let answerStepper: (kept: typeof settings | Record<string, unknown>) => void = ignore;
      vi.spyOn(api, 'updateSettings')
        .mockReturnValueOnce(
          new Promise((resolve) => {
            answerStepper = resolve as typeof answerStepper;
          }),
        )
        .mockImplementationOnce(failed);
      vi.spyOn(api, 'settings')
        .mockResolvedValueOnce(settings)
        .mockResolvedValue({ ...settings, maxConcurrentDownloads: 4 });
      const tell = vi.fn();
      render(<Dialog open onClose={ignore} onError={ignore} tell={tell} />);
      const group = await screen.findByRole('group', { name: 'Simultaneous downloads' });

      await userEvent.click(within(group).getByRole('button', { name: 'Increase' }));
      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Theme' }), 'Space');
      await act(async () => {
        answerStepper({ ...settings, maxConcurrentDownloads: 4 });
        await Promise.resolve();
      });

      expect(await within(group).findByText('4')).toBeInTheDocument();
      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(THEME_LOST);
      });
    });
  });

  it('offers no limit the engine would refuse', async () => {
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const limit = await screen.findByRole('combobox', { name: 'Speed limit' });

    const offered = within(limit)
      .getAllByRole<HTMLOptionElement>('option')
      .map((option) => (option.value === 'none' ? null : Number(option.value)));

    expect(offered).toHaveLength(9);
    for (const speedLimitBytesPerSecond of offered) {
      expect(
        settingsPatchSchema.safeParse({ speedLimitBytesPerSecond }).success,
        String(speedLimitBytesPerSecond),
      ).toBe(true);
    }
  });

  it('shows a limit the engine has that is not one of the ready values', async () => {
    vi.spyOn(api, 'settings').mockResolvedValue({ ...settings, speedLimitBytesPerSecond: 3 * MIB });
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const limit = await screen.findByRole('combobox', { name: 'Speed limit' });

    expect(limit).toHaveValue(String(3 * MIB));
    expect(within(limit).getByRole('option', { selected: true })).toHaveTextContent(
      /^3\.0\sMB\/s$/,
    );
  });

  it('raises a limit one step at a time and shows what the engine kept', async () => {
    const update = vi
      .spyOn(api, 'updateSettings')
      .mockResolvedValue({ ...settings, connectionsPerDownload: 9 });
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const connections = await screen.findByRole('group', { name: 'Connections per download' });

    await userEvent.click(within(connections).getByRole('button', { name: 'Increase' }));

    expect(update).toHaveBeenCalledWith({ connectionsPerDownload: 9 });
    expect(await within(connections).findByText('9')).toBeInTheDocument();
  });

  it('does not offer a step past a limit', async () => {
    vi.spyOn(api, 'settings').mockResolvedValue({ ...settings, maxConcurrentDownloads: 1 });
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const simultaneous = await screen.findByRole('group', { name: 'Simultaneous downloads' });

    expect(within(simultaneous).getByRole('button', { name: 'Decrease' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(within(simultaneous).getByRole('button', { name: 'Increase' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  // The extension is not published: a code to paste into it asks for a step nobody can take (the
  // owner, #152). The engine keeps the code; the section comes back with the extension.
  it('offers no code for a browser extension that cannot be installed yet', async () => {
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    await screen.findByText('Simultaneous downloads');

    expect(screen.queryByText(/extension/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy the code' })).not.toBeInTheDocument();
  });

  it('reports a failure to load instead of showing empty settings', async () => {
    const failure = new Error('offline');
    vi.spyOn(api, 'settings').mockRejectedValue(failure);
    const onError = vi.fn();
    render(<Dialog open onClose={ignore} onError={onError} onSettings={ignore} tell={ignore} />);

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith(failure);
    });
    expect(screen.queryByText('Simultaneous downloads')).not.toBeInTheDocument();
  });
});
