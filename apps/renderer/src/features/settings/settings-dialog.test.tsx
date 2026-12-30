import { type Settings, SETTINGS_LIMITS, settingsPatchSchema } from '@scia/contracts';
import { UpdateCheck, UpdateStage } from '@scia/contracts/bridge';
import type { ComponentProps } from 'react';
import { cleanup, act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api.ts';
import { choose } from '@/test/choose.ts';
import { updateState } from '@/test/update-state.ts';
import { SettingsDialog } from './settings-dialog.tsx';
import { useLearnedSettings } from './use-learned-settings.ts';

const settings = {
  maxConcurrentDownloads: 3,
  connectionsPerDownload: 8,
  downloadDirectory: '/home/me/Downloads',
  speedLimitBytesPerSecond: null,
  theme: 'black-tie',
  font: 'oxanium',
  betaUpdates: false,
  watchClipboard: false,
  windowClose: 'ask',
} as const;
const MIB = 1024 * 1024;

const ignore = () => undefined;

// Settings as the page holds it: the settings learned and the series of asks are the page's.
function Dialog({
  onSettings = ignore,
  update = updateState({ selfUpdating: false }),
  checkForUpdates = async () => ({ answer: UpdateCheck.Nothing, update }),
  ...props
}: Omit<
  ComponentProps<typeof SettingsDialog>,
  'settings' | 'learn' | 'update' | 'checkForUpdates'
> &
  Partial<Pick<ComponentProps<typeof SettingsDialog>, 'update' | 'checkForUpdates'>> & {
    readonly onSettings?: (learned: Settings) => void;
  }) {
  const learned = useLearnedSettings(onSettings);
  return (
    <SettingsDialog
      {...props}
      update={update}
      checkForUpdates={checkForUpdates}
      settings={learned.settings}
      learn={learned.learn}
    />
  );
}

describe('SettingsDialog', () => {
  beforeEach(() => {
    vi.spyOn(api, 'settings').mockResolvedValue(settings);
    vi.spyOn(api, 'siteSessions').mockResolvedValue([]);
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
      revealDownload: vi.fn(async (): Promise<unknown> => 'opened'),
      openDownload: vi.fn(async (): Promise<unknown> => 'opened'),
      openGroupFolder: vi.fn(async (): Promise<unknown> => 'opened'),
      trashDownloads: vi.fn(async () => ({ removed: 0, refused: 0 })),
      chooseDownloadFolder,
      chooseFolderOf: vi.fn(async () => 'kept'),
      chooseFolderForLinks: vi.fn(async (): Promise<unknown> => 'kept'),
      themeChanged: vi.fn(async () => undefined),
      updateOffered: vi.fn(async () => null),
      onUpdateChanged: vi.fn(() => () => undefined),
      checkForUpdates: vi.fn(async (): Promise<unknown> => 'nothing'),
      restartToUpdate: vi.fn(async () => 'nothing'),
      showUpdateFile: vi.fn(async (): Promise<unknown> => false),
      openCodePage: vi.fn(async () => undefined),
      openSupportPage: vi.fn(async () => undefined),
      reportProblem: vi.fn(async () => 'opened'),
      takeOpened: vi.fn(async () => null),
      onOpened: vi.fn(() => () => undefined),
      onCloseAsked: vi.fn(() => () => undefined),
      takeCloseQuestion: vi.fn(async () => null),
      closeWindow: vi.fn(async () => undefined),
      takeRowAsked: vi.fn(async () => null),
      onRowAsked: vi.fn(() => () => undefined),
    };
  }

  // jsdom lays nothing out: that the last setting scrolls clear of the notices is read in the built
  // app (`apps/desktop/e2e/notices.e2e.test.ts`).
  it('keeps room under its end as tall as the notices, which lie over it', async () => {
    render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} noticesHeight={80} />);

    const sheet = await screen.findByRole('dialog', { name: 'Settings' });

    const held = sheet.querySelector('.room-under-notices');
    if (held === null) throw new Error('Nothing in the sheet keeps the room.');
    expect(getComputedStyle(held).getPropertyValue('--notices-height')).toBe('80px');
  });

  it('asks to be closed at Escape, and at its button', async () => {
    const onClose = vi.fn();
    render(<Dialog open onClose={onClose} onError={ignore} tell={ignore} />);
    await screen.findByText('Simultaneous downloads');

    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes a menu alone at Escape, and stays open', async () => {
    const onClose = vi.fn();
    render(<Dialog open onClose={onClose} onError={ignore} tell={ignore} />);
    const theme = await screen.findByRole('combobox', { name: 'Theme' });
    await userEvent.click(theme);
    await screen.findByRole('listbox');

    await userEvent.keyboard('{Escape}');

    await vi.waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();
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

  it('says which number each pair of buttons changes (#564)', async () => {
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

    for (const name of ['Simultaneous downloads', 'Connections per download']) {
      const number = within(await screen.findByRole('group', { name }));
      expect(number.getByRole('button', { name: 'Decrement' })).toBeInTheDocument();
      expect(number.getByRole('button', { name: 'Increment' })).toBeInTheDocument();
    }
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

  it('offers to report a problem, and says where when no page opened (#679)', async () => {
    aShell(async () => 'kept');
    const reportProblem = vi.fn(async () => 'opened');
    window.scia = { ...window.scia!, reportProblem };
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

    const button = await screen.findByRole('button', { name: 'Report a problem' });
    await userEvent.click(button);
    expect(reportProblem).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(screen.queryByRole('alert')).toBeNull();

    reportProblem.mockResolvedValue('copied');
    await userEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Scia could not open the page. The report is copied: paste it at github.com/m-bonanno/scia/issues.',
    );
  });

  it('reaches the buttons beside the version by Tab, after the last setting', async () => {
    aShell(async () => 'kept');
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    (await screen.findByRole('switch', { name: 'Beta versions' })).focus();

    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Report a problem' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Support Scia' })).toHaveFocus();
  });

  it('changes what closing the window does, where there is a window to close (#740)', async () => {
    const update = vi
      .spyOn(api, 'updateSettings')
      .mockResolvedValue({ ...settings, windowClose: 'tray' });
    const inATab = render(
      <Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />,
    );
    await screen.findByRole('combobox', { name: 'Theme' });
    expect(screen.queryByRole('combobox', { name: 'Closing the window' })).toBeNull();
    inATab.unmount();

    aShell(async () => 'kept');
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const closing = await screen.findByRole('combobox', { name: 'Closing the window' });
    expect(closing).toHaveTextContent('Ask me');
    await choose(closing, 'Keep in the tray');

    expect(update).toHaveBeenCalledExactlyOnceWith({ windowClose: 'tray' });
    await vi.waitFor(() => {
      expect(closing).toHaveTextContent('Keep in the tray');
    });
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
        'Copied links to files and videos wait in the list. Magnets go to AllDebrid at once while it is connected.',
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

  // Main says whether this Scia updates itself: the system's name alone does not (#916).
  describe('the check for updates', () => {
    const theApp = async () => within(await screen.findByRole('region', { name: 'App' }));

    it('is right after the beta versions, and says what main answered', async () => {
      aShell(async () => 'kept');
      const update = updateState();
      const checkForUpdates = vi.fn(async () => ({ answer: UpdateCheck.UpToDate, update }));
      render(
        <Dialog
          open
          onClose={ignore}
          onError={ignore}
          tell={ignore}
          update={update}
          checkForUpdates={checkForUpdates}
        />,
      );
      const app = await theApp();
      expect(
        app.getAllByText(/^(Theme|Beta versions|Updates)$/).map((row) => row.textContent),
      ).toEqual(['Theme', 'Beta versions', 'Updates']);
      app.getByRole('switch', { name: 'Beta versions' }).focus();
      await userEvent.tab();
      expect(app.getByRole('button', { name: 'Check for updates' })).toHaveFocus();

      await userEvent.keyboard('{Enter}');

      expect(await app.findByText('Scia is up to date.')).toBeVisible();
      expect(checkForUpdates).toHaveBeenCalledOnce();
      expect(screen.queryByRole('button', { name: /restart/i })).not.toBeInTheDocument();
    });

    it('has no restart of its own for a version that is ready', async () => {
      aShell(async () => 'kept');
      render(
        <Dialog
          open
          onClose={ignore}
          onError={ignore}
          tell={ignore}
          update={updateState({ offered: '1.3.0' })}
        />,
      );

      expect(await screen.findByText(/^1\.3\.0 is ready\./)).toBeVisible();
      expect(screen.queryByRole('button', { name: /restart/i })).not.toBeInTheDocument();
    });

    it.each(['win32', 'linux'])(
      'is not there on %s in a build that does not update itself, and the betas are',
      async (platform) => {
        aShell(async () => 'kept');
        window.scia = { ...window.scia!, platform };
        render(
          <Dialog
            open
            onClose={ignore}
            onError={ignore}
            tell={ignore}
            update={updateState({
              selfUpdating: false,
              coming: { version: '1.3.0', stage: UpdateStage.Waiting },
            })}
          />,
        );

        expect(await screen.findByRole('switch', { name: 'Beta versions' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Check for updates' })).not.toBeInTheDocument();
        expect(screen.queryByText(/1\.3\.0/)).not.toBeInTheDocument();
      },
    );

    it('is not there in a plain browser', async () => {
      render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
      await screen.findByText('Theme');

      expect(screen.queryByRole('button', { name: 'Check for updates' })).not.toBeInTheDocument();
    });
  });

  describe('its sections (#206)', () => {
    const ROWS = [
      'Download folder',
      'Simultaneous downloads',
      'Connections per download',
      'Speed limit',
      'Take links from the clipboard',
      'AllDebrid',
      'Theme',
      'Beta versions',
    ];

    // Each section by its heading, with the names of its rows, from the top of the sheet.
    async function sections() {
      await screen.findByText('Theme');
      await screen.findByText('AllDebrid');
      return screen.getAllByRole('region').map((section) => ({
        heading: within(section).getByRole('heading', { level: 3 }).textContent,
        rows: within(section)
          .getAllByText((text) => ROWS.includes(text))
          .map((row) => row.textContent),
      }));
    }

    it('are the downloads, the services and the app, the version in none', async () => {
      aShell(async () => 'kept');
      render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

      expect(await sections()).toEqual([
        {
          heading: 'Downloads',
          rows: [
            'Download folder',
            'Simultaneous downloads',
            'Connections per download',
            'Speed limit',
            'Take links from the clipboard',
          ],
        },
        { heading: 'Integrations', rows: ['AllDebrid'] },
        { heading: 'App', rows: ['Theme', 'Beta versions'] },
      ]);
      expect(screen.getByText('Scia 1.0.0').closest('section')).toBeNull();
    });

    it('are the same three in a plain browser, without what only the app can do', async () => {
      render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

      expect(await sections()).toEqual([
        {
          heading: 'Downloads',
          rows: [
            'Download folder',
            'Simultaneous downloads',
            'Connections per download',
            'Speed limit',
          ],
        },
        { heading: 'Integrations', rows: ['AllDebrid'] },
        { heading: 'App', rows: ['Theme'] },
      ]);
    });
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

  // #40: a path cut at its end hid the name just chosen. That it is whole is read in the built app
  // (`apps/desktop/e2e/settings.e2e.test.ts`): jsdom lays nothing out.
  it('says the whole path of the folder, on as many lines as it takes', async () => {
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);

    const path = await screen.findByText('/home/me/Downloads');

    expect(path.closest('output')).not.toHaveAttribute('data-tip');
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

    await userEvent.click(theme);
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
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
    expect(theme).toHaveTextContent('Black Tie');
    // Who chooses the variant is said nowhere else: the menu carries it as its description.
    expect(theme).toHaveAccessibleDescription('Light or dark, as your system is.');
    expect(screen.getByRole('combobox', { name: 'Speed limit' })).toHaveAccessibleDescription(
      'For all downloads together.',
    );

    await choose(theme, 'Ice');

    expect(update).toHaveBeenCalledExactlyOnceWith({ theme: 'ice' });
    expect(settingsPatchSchema.safeParse(update.mock.calls[0]![0]).success).toBe(true);
    await vi.waitFor(() => {
      expect(theme).toHaveTextContent('Ice');
    });
    expect(onSettings).toHaveBeenLastCalledWith({ ...settings, theme: 'ice' });
  });

  it('offers the four fonts by name, Scia’s own first, and keeps the one chosen (#723)', async () => {
    const update = vi
      .spyOn(api, 'updateSettings')
      .mockResolvedValue({ ...settings, font: 'inter' });
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const font = await screen.findByRole('combobox', { name: 'Font' });

    await userEvent.click(font);
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Oxanium',
      'System',
      'Inter',
      'IBM Plex Sans',
    ]);
    expect(font).toHaveTextContent('Oxanium');
    expect(font).toHaveAccessibleDescription('System is the one your computer uses.');

    await choose(font, 'Inter');

    expect(update).toHaveBeenCalledExactlyOnceWith({ font: 'inter' });
    expect(settingsPatchSchema.safeParse(update.mock.calls[0]![0]).success).toBe(true);
    await vi.waitFor(() => {
      expect(font).toHaveTextContent('Inter');
    });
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
    await screen.findByRole('combobox', { name: 'Theme' });
    // What the page knows stays: opened again, Settings shows it while it reads anew.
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

    const theme = screen.getByRole('combobox', { name: 'Theme' });
    await choose(theme, 'Ice');
    await vi.waitFor(() => {
      expect(theme).toHaveTextContent('Ice');
    });
    answerLate(settings);
    await Promise.resolve();
    await Promise.resolve();

    expect(theme).toHaveTextContent('Ice');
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
    await choose(theme, 'Ice');
    await vi.waitFor(() => {
      expect(theme).toHaveTextContent('Ice');
    });
    answerLate(settings);
    await Promise.resolve();
    await Promise.resolve();

    expect(theme).toHaveTextContent('Ice');
    expect(onSettings).toHaveBeenLastCalledWith({ ...settings, theme: 'ice' });
  });

  it('sets a speed limit from ready values, and takes it away', async () => {
    const update = vi
      .spyOn(api, 'updateSettings')
      .mockResolvedValueOnce({ ...settings, speedLimitBytesPerSecond: 5 * MIB })
      .mockResolvedValueOnce(settings);
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const limit = await screen.findByRole('combobox', { name: 'Speed limit' });

    await userEvent.click(limit);
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'No limit',
      '256\u00a0KB/s',
      '512\u00a0KB/s',
      '1\u00a0MB/s',
      '2\u00a0MB/s',
      '5\u00a0MB/s',
      '10\u00a0MB/s',
      '25\u00a0MB/s',
      '50\u00a0MB/s',
    ]);
    expect(limit).toHaveTextContent('No limit');

    await choose(limit, '5\u00a0MB/s');
    expect(update).toHaveBeenLastCalledWith({ speedLimitBytesPerSecond: 5 * MIB });
    await vi.waitFor(() => {
      expect(limit).toHaveTextContent(/^5\sMB\/s$/);
    });

    await choose(limit, 'No limit');
    expect(update).toHaveBeenLastCalledWith({ speedLimitBytesPerSecond: null });
  });

  it('keeps showing what the engine has when a change of the limit fails, and names the change lost', async () => {
    vi.spyOn(api, 'updateSettings').mockRejectedValue(new Error('refused'));
    const onError = vi.fn();
    const tell = vi.fn();
    render(<Dialog open onClose={ignore} onError={onError} onSettings={ignore} tell={tell} />);
    const limit = await screen.findByRole('combobox', { name: 'Speed limit' });

    await choose(limit, '5\u00a0MB/s');

    await vi.waitFor(() => {
      expect(tell).toHaveBeenCalledExactlyOnceWith(
        'Scia could not change the speed limit. Try again.',
      );
    });
    expect(onError).not.toHaveBeenCalled();
    expect(limit).toHaveTextContent('No limit');
  });

  // Each number changes its own setting, and a change lost is told by that setting's name (#142).
  it.each([
    {
      number: 'Simultaneous downloads',
      patch: { maxConcurrentDownloads: 4 },
      kept: '3',
      told: 'Scia could not change the number of simultaneous downloads. Try again.',
    },
    {
      number: 'Connections per download',
      patch: { connectionsPerDownload: 9 },
      kept: '8',
      told: 'Scia could not change the number of connections per download. Try again.',
    },
  ])(
    'keeps showing what the engine has when a change of $number fails, and names it',
    async ({ number, patch, kept, told }) => {
      const update = vi.spyOn(api, 'updateSettings').mockRejectedValue(new Error('refused'));
      const onError = vi.fn();
      const tell = vi.fn();
      render(<Dialog open onClose={ignore} onError={onError} onSettings={ignore} tell={tell} />);
      const field = await screen.findByRole('textbox', { name: number });

      await userEvent.type(field, '{ArrowUp}');

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(told);
      });
      expect(update).toHaveBeenCalledExactlyOnceWith(patch);
      expect(onError).not.toHaveBeenCalled();
      expect(field).toHaveValue(kept);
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

      await choose(limit, '5\u00a0MB/s');

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(
          'Scia could not change the speed limit. Try again.',
        );
      });
      expect(read).toHaveBeenCalledTimes(2);
      expect(limit).toHaveTextContent(/^2\sMB\/s$/);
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

      await choose(theme, 'Space');

      await vi.waitFor(() => {
        expect(theme).toHaveTextContent('Space');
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

      await choose(await screen.findByRole('combobox', { name: 'Theme' }), 'Space');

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
        .mockResolvedValue({ ...settings, theme: 'space' });
      const tell = vi.fn();
      render(<Dialog open onClose={ignore} onError={ignore} tell={tell} />);
      const theme = await screen.findByRole('combobox', { name: 'Theme' });

      await choose(theme, 'Space');
      await choose(theme, 'Space');
      await act(async () => {
        answerFirst({ ...settings, theme: 'space' });
        await Promise.resolve();
      });

      expect(theme).toHaveTextContent('Space');
      await vi.waitFor(() => {
        expect(api.settings).toHaveBeenCalledTimes(2);
      });
      expect(tell).not.toHaveBeenCalled();
    });

    it('keeps the engine’s value of a number whose change landed before a change of the theme failed', async () => {
      let answerNumber: (kept: typeof settings | Record<string, unknown>) => void = ignore;
      vi.spyOn(api, 'updateSettings')
        .mockReturnValueOnce(
          new Promise((resolve) => {
            answerNumber = resolve as typeof answerNumber;
          }),
        )
        .mockImplementationOnce(failed);
      vi.spyOn(api, 'settings')
        .mockResolvedValueOnce(settings)
        .mockResolvedValue({ ...settings, maxConcurrentDownloads: 4 });
      const tell = vi.fn();
      render(<Dialog open onClose={ignore} onError={ignore} tell={tell} />);
      const field = await screen.findByRole('textbox', { name: 'Simultaneous downloads' });

      await userEvent.type(field, '{ArrowUp}');
      await choose(screen.getByRole('combobox', { name: 'Theme' }), 'Space');
      await act(async () => {
        answerNumber({ ...settings, maxConcurrentDownloads: 4 });
        await Promise.resolve();
      });

      expect(field).toHaveValue('4');
      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(THEME_LOST);
      });
    });
  });

  it('offers no limit the engine would refuse', async () => {
    const kept = { ...settings, speedLimitBytesPerSecond: 3 * MIB };
    vi.spyOn(api, 'settings').mockResolvedValue(kept);
    const update = vi.spyOn(api, 'updateSettings').mockResolvedValue(kept);
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const limit = await screen.findByRole('combobox', { name: 'Speed limit' });
    await userEvent.click(limit);
    const offered = (await screen.findAllByRole('option', { selected: false })).map(
      (option) => option.textContent,
    );

    for (const label of offered) await choose(limit, label);

    expect(offered).toHaveLength(9);
    expect(update).toHaveBeenCalledTimes(9);
    for (const [patch] of update.mock.calls) {
      expect(settingsPatchSchema.safeParse(patch).success, JSON.stringify(patch)).toBe(true);
    }
  });

  it('shows a limit the engine has that is not one of the ready values', async () => {
    vi.spyOn(api, 'settings').mockResolvedValue({ ...settings, speedLimitBytesPerSecond: 3 * MIB });
    render(<Dialog open onClose={ignore} onError={ignore} onSettings={ignore} tell={ignore} />);
    const limit = await screen.findByRole('combobox', { name: 'Speed limit' });

    expect(limit).toHaveTextContent(/^3\sMB\/s$/);
    await userEvent.click(limit);
    expect(await screen.findByRole('option', { selected: true })).toHaveTextContent(/^3\sMB\/s$/);
  });

  describe('a number', () => {
    const connections = () => screen.findByRole('textbox', { name: 'Connections per download' });

    it('moves by one, and shows what the engine kept', async () => {
      const update = vi
        .spyOn(api, 'updateSettings')
        .mockResolvedValue({ ...settings, connectionsPerDownload: 9 });
      render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
      const field = await connections();
      expect(field).toHaveAccessibleDescription(
        'The most Scia opens. It starts with one and adds more while they help.',
      );

      await userEvent.type(field, '{ArrowUp}');

      expect(update).toHaveBeenCalledExactlyOnceWith({ connectionsPerDownload: 9 });
      expect(field).toHaveValue('9');
    });

    it('is typed, and asked of the engine once the field is left', async () => {
      const update = vi
        .spyOn(api, 'updateSettings')
        .mockResolvedValue({ ...settings, connectionsPerDownload: 12 });
      render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
      const field = await connections();

      await userEvent.clear(field);
      await userEvent.type(field, '12');
      expect(update).not.toHaveBeenCalled();
      await userEvent.tab();

      expect(update).toHaveBeenCalledExactlyOnceWith({ connectionsPerDownload: 12 });
      expect(field).toHaveValue('12');
    });

    // Escape leaves no field by itself: without it, what was typed last would be lost unsaid.
    it('is kept also when Settings is closed by Escape from its field', async () => {
      const update = vi
        .spyOn(api, 'updateSettings')
        .mockResolvedValue({ ...settings, connectionsPerDownload: 12 });
      const onClose = vi.fn();
      render(<Dialog open onClose={onClose} onError={ignore} tell={ignore} />);
      const field = await connections();

      await userEvent.clear(field);
      await userEvent.type(field, '12{Escape}');

      expect(update).toHaveBeenCalledExactlyOnceWith({ connectionsPerDownload: 12 });
      expect(onClose).toHaveBeenCalledOnce();
    });

    it('takes back what the engine has when its field is left empty', async () => {
      const update = vi.spyOn(api, 'updateSettings').mockResolvedValue(settings);
      render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
      const field = await connections();

      await userEvent.clear(field);
      await userEvent.tab();

      expect(field).toHaveValue('8');
      expect(update).not.toHaveBeenCalled();
    });

    it('takes back what the engine has when left with a text that is no number', async () => {
      const update = vi.spyOn(api, 'updateSettings').mockResolvedValue(settings);
      render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
      const field = await connections();

      await userEvent.clear(field);
      await userEvent.type(field, '.');
      await userEvent.tab();
      expect(field).toHaveValue('8');

      // Over the number, which was never taken away.
      await userEvent.type(field, ',', { initialSelectionStart: 0, initialSelectionEnd: 1 });
      expect(field).toHaveValue(',');
      await userEvent.tab();
      expect(field).toHaveValue('8');
      expect(update).not.toHaveBeenCalled();
    });

    it('is whole, whatever is typed', async () => {
      const update = vi
        .spyOn(api, 'updateSettings')
        .mockResolvedValue({ ...settings, connectionsPerDownload: 2 });
      render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
      const field = await connections();

      await userEvent.clear(field);
      await userEvent.type(field, '2.4');
      await userEvent.tab();

      expect(update).toHaveBeenCalledExactlyOnceWith({ connectionsPerDownload: 2 });
      expect(field).toHaveValue('2');
    });

    it.each([
      ['put back', '{ArrowUp}{ArrowDown}', [9, 8]],
      ['moved there and back', '{ArrowUp}{ArrowDown}{ArrowUp}', [9, 8, 9]],
    ])(
      '%s while its changes are on their way, says the last one all along',
      async (_, keys, asked) => {
        const answers: (() => void)[] = [];
        const update = vi.spyOn(api, 'updateSettings').mockImplementation(
          (patch) =>
            new Promise((resolve) => {
              answers.push(() => {
                resolve({ ...settings, ...patch } as Settings);
              });
            }),
        );
        render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
        const field = await connections();

        await userEvent.type(field, keys);
        expect(update.mock.calls).toEqual(
          asked.map((connectionsPerDownload) => [{ connectionsPerDownload }]),
        );
        for (const answer of answers) {
          await act(async () => {
            answer();
          });
          expect(field).toHaveValue(String(asked.at(-1)));
        }
      },
    );

    it('asks for nothing past the engine’s limits, typed or moved', async () => {
      const { min, max } = SETTINGS_LIMITS.connectionsPerDownload;
      const update = vi
        .spyOn(api, 'updateSettings')
        .mockImplementation(async (patch) => ({ ...settings, ...patch }) as Settings);
      render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
      const field = await connections();

      await userEvent.clear(field);
      await userEvent.type(field, '999');
      await userEvent.tab();
      expect(update).toHaveBeenLastCalledWith({ connectionsPerDownload: max });
      await userEvent.type(field, '{ArrowUp}');
      expect(field).toHaveValue(String(max));

      await userEvent.clear(field);
      await userEvent.type(field, '0');
      await userEvent.tab();
      expect(update).toHaveBeenLastCalledWith({ connectionsPerDownload: min });
      expect(update).toHaveBeenCalledTimes(2);
    });
  });

  it('turns a switch once at a press of its words, and not at Enter', async () => {
    aShell(async () => 'kept');
    const update = vi.spyOn(api, 'updateSettings').mockResolvedValue(settings);
    render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
    const betas = await screen.findByRole('switch', { name: 'Beta versions' });

    await userEvent.click(screen.getByText('Beta versions'));
    expect(update).toHaveBeenCalledExactlyOnceWith({ betaUpdates: true });

    betas.focus();
    await userEvent.keyboard('{Enter}');
    expect(update).toHaveBeenCalledOnce();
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

  it('says that changes are saved by themselves, but where the page is too narrow for the line', () => {
    const wide = vi
      .spyOn(window, 'matchMedia')
      .mockImplementation((query) =>
        Object.assign(new EventTarget() as MediaQueryList, { matches: true, media: query }),
      );
    const line = 'Changes are saved as you make them.';
    render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
    expect(screen.getByRole('dialog', { name: 'Settings' })).toHaveAccessibleDescription(line);
    cleanup();

    wide.mockRestore();
    render(<Dialog open onClose={ignore} onError={ignore} tell={ignore} />);
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });
});
