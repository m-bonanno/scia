import {
  ApiErrorCode,
  type Bundle,
  MAX_URLS_PER_REQUEST,
  type Download,
  type Group,
  type IntegrationId,
  type Magnet,
  type Settings,
  TORRENT_MOST_BYTES,
} from '@scia/contracts';
import { DownloadFailure, DownloadStatus, FileKind } from '@scia/core';
import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { UpdateStage, type UpdateState } from '@scia/contracts/bridge';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app.tsx';
import { api, ApiError } from '@/lib/api.ts';
import type * as Live from '@/lib/live.ts';
import { formatCount } from '@/lib/format.ts';
import { ENGINE_UNREACHABLE, trashRefusedMessage } from '@/lib/messages.ts';
import { aDownload } from '@/test/a-download.ts';
import { choose, chooseKind, kindMenu } from '@/test/choose.ts';
import { dismissals, noNotices, noticesShown, theDismiss, theNotices } from '@/test/notices.ts';
import { updateState } from '@/test/update-state.ts';

const MIB = 1024 * 1024;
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

// What the page hears of the engine: changed by a spec, then the page is rendered again.
const live = vi.hoisted(
  (): {
    connection: Live.Connection;
    downloads: Download[];
    magnets: Magnet[];
    bundles: Bundle[];
    groups: Group[];
    connectedServices: IntegrationId[];
    paused: boolean;
  } => ({
    connection: 'live',
    downloads: [],
    magnets: [],
    bundles: [],
    groups: [],
    connectedServices: [],
    paused: false,
  }),
);
vi.mock('@/lib/live.ts', async (original) => ({
  ...(await original<typeof Live>()),
  useLive: () => ({
    connection: live.connection,
    downloads: live.downloads,
    magnets: live.magnets,
    bundles: live.bundles,
    groups: live.groups,
    connectedServices: live.connectedServices,
    paused: live.paused,
  }),
}));

beforeEach(() => {
  live.connection = 'live';
  live.downloads = [];
  live.magnets = [];
  live.bundles = [];
  live.groups = [];
  live.connectedServices = [];
  live.paused = false;
  vi.spyOn(api, 'settings').mockResolvedValue(settings);
  vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(false)]);
  vi.spyOn(api, 'siteSessions').mockResolvedValue([]);
});

function manyLinks(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `https://example.com/${String(index)}.zip`);
}

function alldebrid(connected: boolean) {
  return { id: 'alldebrid' as const, connected, account: null, failure: null, keyNotRead: false };
}
afterEach(() => {
  vi.restoreAllMocks();
  delete window.scia;
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.font;
});

const aMagnet: Magnet = {
  id: 'm1',
  name: 'Holiday films',
  status: 'sending',
  totalBytes: null,
  downloadedBytes: 0,
  bytesPerSecond: 0,
  failure: null,
  accountMagnet: null,
  createdAt: '2026-11-21T12:00:00.000Z',
};

// Files let go over the window, as the system hands them to the page.
function dropped(...files: File[]): Event {
  const drop = createEvent.drop(document.body, {
    dataTransfer: { types: ['Files'], files, getData: () => '' },
  });
  fireEvent(document.body, drop);
  return drop;
}

function aShell(overrides: Partial<NonNullable<typeof window.scia>> = {}) {
  let changed: () => void = () => undefined;
  const shell = {
    apiToken: 'token',
    version: '1.0.0-beta.17',
    platform: 'win32',
    revealDownload: vi.fn(async (): Promise<unknown> => 'opened'),
    openDownload: vi.fn(async (): Promise<unknown> => 'opened'),
    openGroupFolder: vi.fn(async (): Promise<unknown> => 'opened'),
    trashDownloads: vi.fn(async () => ({ removed: 0, refused: 0 })),
    chooseDownloadFolder: vi.fn(async () => 'kept'),
    chooseFolderOf: vi.fn(async () => 'kept'),
    chooseFolderForLinks: vi.fn(async (): Promise<unknown> => 'kept'),
    themeChanged: vi.fn(async () => undefined),
    updateOffered: vi.fn(async (): Promise<unknown> => null),
    checkForUpdates: vi.fn(async (): Promise<unknown> => 'nothing'),
    onUpdateChanged: vi.fn((listener: () => void) => {
      changed = listener;
      return () => undefined;
    }),
    restartToUpdate: vi.fn(async (): Promise<unknown> => 'restarting'),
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
    ...overrides,
  };
  window.scia = shell;
  return {
    shell,
    change: () => {
      changed();
    },
  };
}

describe('App', () => {
  it('has a heading for its main area, which Settings’ stand under', () => {
    render(<App />);

    expect(
      within(screen.getByRole('main')).getByRole('heading', { level: 1, name: 'Downloads' }),
    ).toBeInTheDocument();
  });

  it('says a file that is gone is gone, whether it was to open or to show in its folder', async () => {
    live.downloads = [aDownload({ status: DownloadStatus.Completed })];
    const openDownload = vi.fn(async (): Promise<unknown> => 'gone');
    const revealDownload = vi.fn(async (): Promise<unknown> => 'gone');
    window.scia = {
      apiToken: 'token',
      version: '1.0.0',
      platform: 'win32',
      revealDownload,
      openDownload,
      openGroupFolder: vi.fn(async (): Promise<unknown> => 'opened'),
      trashDownloads: vi.fn(async () => ({ removed: 0, refused: 0 })),
      chooseDownloadFolder: vi.fn(async () => 'kept'),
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
    render(<App />);

    for (const [name, asked] of [
      ['Open', openDownload],
      ['Show in folder', revealDownload],
    ] as const) {
      await userEvent.click(screen.getByRole('button', { name }));

      const notices = await theNotices();
      expect(notices).toHaveTextContent(
        'The file is no longer in its folder. It may have been moved or deleted.',
      );
      expect(asked).toHaveBeenCalledWith('d1');

      await userEvent.click(theDismiss(notices));
      await noNotices();
    }
  });

  it('keeps what the engine refused of the typed text under the field, not in a notice', async () => {
    vi.spyOn(api, 'addDownloads').mockRejectedValue(
      new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'),
    );
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.type(field, 'https://example.com/a.zip');
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));

    await vi.waitFor(() => {
      expect(field).toHaveAttribute('aria-invalid', 'true');
    });
    expect(field).toHaveAccessibleDescription('Scia’s engine did not take this link.');
    expect(field).toHaveValue('https://example.com/a.zip');
    expect(noticesShown()).toHaveLength(0);

    await userEvent.type(field, 'x');
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    expect(field).not.toHaveAccessibleDescription();
  });

  // The engine takes at most MAX_URLS_PER_REQUEST of each in one request (#142): more is sent in
  // batches, and "Download 201 files" downloads 201 files.
  it('sends more links than one request holds in batches, and takes them all', async () => {
    const add = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
    const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.click(field);
    await userEvent.paste(links.join(' '));
    await userEvent.click(screen.getByRole('button', { name: 'Download 201 files' }));

    await vi.waitFor(() => {
      expect(field).toHaveValue('');
    });
    expect(add.mock.calls).toEqual([[links.slice(0, MAX_URLS_PER_REQUEST)], [links.slice(-1)]]);
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    expect(noticesShown()).toHaveLength(0);
  });

  it('says that a link was read up to its first space when a file name goes on after it (#727)', async () => {
    const add = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.click(field);
    await userEvent.paste('https://example.com/a/report.pdf and more.pdf');
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    await vi.waitFor(() => {
      expect(field).toHaveValue('');
    });
    expect(noticesShown()).toHaveLength(0);

    await userEvent.paste('https://example.com/a/annual report 2026.pdf');
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));

    expect(await theNotices()).toHaveTextContent(
      'A link was read up to its first space. If it goes on, write %20 for each space.',
    );
    expect(add).toHaveBeenLastCalledWith(['https://example.com/a/annual']);
  });

  it('keeps in the field only the batch the engine refused, and says it there', async () => {
    const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
    vi.spyOn(api, 'addDownloads')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'));
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.click(field);
    await userEvent.paste(links.join(' '));
    await userEvent.click(screen.getByRole('button', { name: 'Download 201 files' }));

    await vi.waitFor(() => {
      expect(field).toHaveValue(links.at(-1));
    });
    expect(field).toHaveAccessibleDescription('Scia’s engine did not take this link.');
  });

  // Each batch is its own request, and two can be refused for the same cause: the field says it
  // once, and no notice says it again (#142).
  it('says once, under the field, that two batches of links were refused', async () => {
    const links = manyLinks(2 * MAX_URLS_PER_REQUEST + 1);
    vi.spyOn(api, 'addDownloads')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'))
      .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'));
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.click(field);
    await userEvent.paste(links.join(' '));
    await userEvent.click(screen.getByRole('button', { name: 'Download 401 files' }));

    await vi.waitFor(() => {
      expect(field).toHaveValue(links.slice(MAX_URLS_PER_REQUEST).join(' '));
    });
    expect(field).toHaveAccessibleDescription('Scia’s engine did not take these links.');
    expect(noticesShown()).toHaveLength(0);
  });

  // Links and magnets are sent apart: both refused, the field keeps both and says it once, as its
  // button counts them together (#142).
  it('says once, under the field, that a link and a magnet sent together were both refused', async () => {
    vi.spyOn(api, 'addDownloads').mockRejectedValue(
      new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'),
    );
    vi.spyOn(api, 'addMagnets').mockRejectedValue(
      new ApiError(400, ApiErrorCode.InvalidRequest, 'not magnets'),
    );
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    const sent = `https://example.com/a.zip magnet:?xt=urn:btih:${'a'.repeat(40)}`;

    await userEvent.type(field, sent);
    await userEvent.click(screen.getByRole('button', { name: 'Download 2 links' }));

    await vi.waitFor(() => {
      expect(field).toHaveAttribute('aria-invalid', 'true');
    });
    expect(field).toHaveValue(sent);
    expect(field).toHaveAccessibleDescription('Scia’s engine did not take these links.');
    expect(noticesShown()).toHaveLength(0);
  });

  // "A failed add never clears what was typed" (apps/renderer/CLAUDE.md, "Forgiving"): the words
  // around the links too, when nothing of them was taken.
  it('keeps the words typed around the links when nothing of them was taken', async () => {
    vi.spyOn(api, 'addDownloads').mockRejectedValue(new TypeError('Failed to fetch'));
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    const typed = 'get https://example.com/a.zip and https://example.com/b.zip';
    await userEvent.type(field, typed);
    const download = screen.getByRole('button', { name: 'Download 2 files' });

    await userEvent.click(download);

    await theNotices();
    await vi.waitFor(() => {
      expect(download).toBeEnabled();
    });
    expect(field).toHaveValue(typed);
  });

  it('shows All after an add made from Completed, where the new rows are', async () => {
    vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.type(field, 'https://example.com/a.zip');
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));

    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
    });
  });

  it('stays on Completed when nothing of an add was taken', async () => {
    vi.spyOn(api, 'addDownloads').mockRejectedValue(
      new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'),
    );
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.type(field, 'https://example.com/a.zip');
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));

    await vi.waitFor(() => {
      expect(field).toHaveAttribute('aria-invalid', 'true');
    });
    expect(screen.getByRole('button', { name: /^Completed/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  // Not a refusal of what was sent: nothing is said under the field, and what was not taken stays
  // in it, to be sent again.
  it('keeps in the field a later batch the engine did not answer, and says so in a notice', async () => {
    const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
    vi.spyOn(api, 'addDownloads')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.click(field);
    await userEvent.paste(links.join(' '));
    await userEvent.click(screen.getByRole('button', { name: 'Download 201 files' }));

    await vi.waitFor(() => {
      expect(field).toHaveValue(links.at(-1));
    });
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    expect(await theNotices()).toHaveTextContent(ENGINE_UNREACHABLE);
  });

  it('sends one batch at a time, and nothing more while they are on their way', async () => {
    const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
    let take: (downloads: Download[]) => void = () => undefined;
    const add = vi
      .spyOn(api, 'addDownloads')
      .mockReturnValueOnce(
        new Promise((resolve) => {
          take = resolve;
        }),
      )
      .mockResolvedValueOnce([]);
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    await userEvent.click(field);
    await userEvent.paste(links.join(' '));
    const download = screen.getByRole('button', { name: 'Download 201 files' });

    await userEvent.click(download);
    await userEvent.type(field, '{Enter}');

    expect(download).toBeDisabled();
    expect(add).toHaveBeenCalledOnce();

    take([]);

    await vi.waitFor(() => {
      expect(field).toHaveValue('');
    });
    expect(add.mock.calls).toEqual([[links.slice(0, MAX_URLS_PER_REQUEST)], [links.slice(-1)]]);
  });

  // The batches are sent from Completed: what was taken is on rows the filter must show, also when
  // a later batch is refused (#142).
  it('shows All after an add from Completed of which a part was taken', async () => {
    const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
    vi.spyOn(api, 'addDownloads')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'));
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.click(field);
    await userEvent.paste(links.join(' '));
    await userEvent.click(screen.getByRole('button', { name: 'Download 201 files' }));

    await vi.waitFor(() => {
      expect(field).toHaveValue(links.at(-1));
    });
    expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('sends more magnets than one request holds in batches, and keeps the one refused in the field', async () => {
    const magnets = Array.from(
      { length: MAX_URLS_PER_REQUEST + 1 },
      (_, index) => `magnet:?xt=urn:btih:${index.toString(16).padStart(40, '0')}`,
    );
    const add = vi
      .spyOn(api, 'addMagnets')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not magnets'));
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.click(field);
    await userEvent.paste(magnets.join(' '));
    await userEvent.click(screen.getByRole('button', { name: 'Download 201 links' }));

    await vi.waitFor(() => {
      expect(field).toHaveValue(magnets.at(-1));
    });
    expect(add.mock.calls).toEqual([[magnets.slice(0, MAX_URLS_PER_REQUEST)], [magnets.slice(-1)]]);
    expect(field).toHaveAccessibleDescription('Scia’s engine did not take this link.');
  });

  it('says in a notice, not under the field, a refusal of text the field no longer holds (#827)', async () => {
    let refuse: (error: unknown) => void = () => undefined;
    vi.spyOn(api, 'addDownloads').mockReturnValue(
      new Promise((_, reject) => {
        refuse = reject;
      }),
    );
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    await userEvent.type(field, 'https://example.com/a.zip');
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));

    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: 'Download' })).toHaveAttribute('aria-busy', 'true');
    });
    await userEvent.type(field, '2');
    refuse(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'));

    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();
    });
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('Scia’s engine did not take this link.')).not.toBeInTheDocument();
    expect(await theNotices()).toHaveTextContent('Scia’s engine did not take the link you sent.');
  });

  it('says it of a later batch, for the links and for the magnets of the text (#827)', async () => {
    const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
    const refused = new ApiError(400, ApiErrorCode.InvalidRequest, 'not links');
    let take: (downloads: Download[]) => void = () => undefined;
    vi.spyOn(api, 'addDownloads')
      .mockReturnValueOnce(
        new Promise((resolve) => {
          take = resolve;
        }),
      )
      .mockRejectedValueOnce(refused);
    vi.spyOn(api, 'addMagnets').mockRejectedValue(refused);
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    await userEvent.click(field);
    await userEvent.paste([...links, `magnet:?xt=urn:btih:${'a'.repeat(40)}`].join(' '));
    await userEvent.click(screen.getByRole('button', { name: 'Download 202 links' }));

    await userEvent.type(field, ' and');
    take([]);

    const notices = await theNotices();
    await vi.waitFor(() => {
      expect(notices).toHaveTextContent('Scia’s engine did not take some of the links you sent.');
      expect(notices).toHaveTextContent('Scia’s engine did not take the magnet you sent.');
    });
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('takes back what the field said once the same text is taken', async () => {
    vi.spyOn(api, 'addDownloads')
      .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'))
      .mockResolvedValueOnce([]);
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    await userEvent.type(field, 'https://example.com/a.zip');
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    await vi.waitFor(() => {
      expect(field).toHaveAttribute('aria-invalid', 'true');
    });

    await userEvent.click(screen.getByRole('button', { name: 'Download' }));

    await vi.waitFor(() => {
      expect(field).toHaveValue('');
    });
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
  });

  // The press disables the button it is on, which would leave the focus on nothing.
  describe('when "Download" is pressed', () => {
    const LINK = 'https://example.com/a.zip';
    const refused = () => new ApiError(400, ApiErrorCode.InvalidRequest, 'not links');

    async function onDownload() {
      render(<App />);
      const field = screen.getByRole('textbox', { name: 'Links to download' });
      await userEvent.type(field, LINK);
      await userEvent.tab();
      expect(screen.getByRole('button', { name: 'Download' })).toHaveFocus();
      return field;
    }

    it.each(['{Enter}', ' '])(
      'gives the focus back to the field at the key "%s", and leaves it there once taken',
      async (key) => {
        vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
        const field = await onDownload();

        await userEvent.keyboard(key);

        expect(field).toHaveFocus();
        await vi.waitFor(() => {
          expect(field).toHaveValue('');
        });
        expect(field).toHaveFocus();
      },
    );

    it('sends once at Enter held on it, though the engine refuses', async () => {
      const add = vi.spyOn(api, 'addDownloads').mockRejectedValue(refused());
      const field = await onDownload();

      await userEvent.keyboard('{Enter>9/}');
      await vi.waitFor(() => {
        expect(field).toHaveAttribute('aria-invalid', 'true');
      });

      expect(add).toHaveBeenCalledOnce();
      expect(field).toHaveFocus();
    });

    it('leaves a focus that went elsewhere before the answer where it is', async () => {
      let take: (downloads: Download[]) => void = () => undefined;
      vi.spyOn(api, 'addDownloads').mockReturnValue(
        new Promise((resolve) => {
          take = resolve;
        }),
      );
      const field = await onDownload();
      await userEvent.keyboard('{Enter}');
      const settingsButton = screen.getByRole('button', { name: 'Settings' });
      act(() => {
        settingsButton.focus();
      });

      take([]);

      await vi.waitFor(() => {
        expect(field).toHaveValue('');
      });
      expect(settingsButton).toHaveFocus();
    });

    // A paste on the page adds its links at once; in the field it is text (`onPaste` in app.tsx).
    it('does not take the focus to the field at a press of the pointer', async () => {
      vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      const field = await onDownload();

      await userEvent.click(screen.getByRole('button', { name: 'Download' }));

      await vi.waitFor(() => {
        expect(field).toHaveValue('');
      });
      expect(field).not.toHaveFocus();
    });
  });

  it('drops from the field what the engine took while more was typed', async () => {
    let take: (downloads: Download[]) => void = () => undefined;
    vi.spyOn(api, 'addDownloads').mockReturnValue(
      new Promise((resolve) => {
        take = resolve;
      }),
    );
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    await userEvent.type(field, 'https://example.com/a.zip');
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));

    await userEvent.type(field, ' https://example.com/b.zip');
    take([]);

    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: /^Download/ })).toBeEnabled();
    });
    expect(field).toHaveValue('https://example.com/b.zip');
  });

  describe('when more is typed while the add is on its way', () => {
    const A = 'https://example.com/a.zip';
    const B = 'https://example.com/b.zip';
    const REFUSAL = 'Scia’s engine did not take this link.';

    function held<T>(): { promise: Promise<T>; settle: (outcome: 'take' | 'refuse') => void } {
      let settle: (outcome: 'take' | 'refuse') => void = () => undefined;
      const promise = new Promise<T>((resolve, reject) => {
        settle = (outcome) => {
          if (outcome === 'take') resolve([] as T);
          else reject(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'));
        };
      });
      return { promise, settle };
    }

    // One link held until `answer`, taken whole: the field starts with `sent`.
    async function sendWhole(sent: string) {
      const answer = held<Download[]>();
      vi.spyOn(api, 'addDownloads').mockReturnValue(answer.promise);
      render(<App />);
      const field = screen.getByRole('textbox', { name: 'Links to download' });
      await userEvent.type(field, sent);
      await userEvent.click(screen.getByRole('button', { name: 'Download' }));
      return { field, answer };
    }

    // More links than one request holds, the first batch held until `answer`, the second refused.
    async function sendInPart(trailing = '') {
      const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
      const answer = held<Download[]>();
      vi.spyOn(api, 'addDownloads')
        .mockReturnValueOnce(answer.promise)
        .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'));
      render(<App />);
      const field = screen.getByRole('textbox', { name: 'Links to download' });
      await userEvent.click(field);
      await userEvent.paste(links.join(' ') + trailing);
      await userEvent.click(screen.getByRole('button', { name: 'Download 201 files' }));
      return { field, answer, links };
    }

    async function answered() {
      await vi.waitFor(() => {
        expect(screen.getByRole('button', { name: /^Download/ })).toBeEnabled();
      });
    }

    it('keeps what was typed after the links the engine refused', async () => {
      const { field, answer, links } = await sendInPart();

      await userEvent.type(field, ' https://example.com/new.zip');
      answer.settle('take');

      await vi.waitFor(() => {
        expect(field).toHaveValue(`${String(links.at(-1))} https://example.com/new.zip`);
      });
      expect(field).not.toHaveAttribute('aria-invalid', 'true');
      expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument();
    });

    it('keeps what was typed after a link the engine did not take', async () => {
      const { field, answer } = await sendWhole(A);

      await userEvent.type(field, ` ${B}`);
      answer.settle('refuse');

      await answered();
      expect(field).toHaveValue(`${A} ${B}`);
      expect(field).not.toHaveAttribute('aria-invalid', 'true');
      expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument();
    });

    const edits = [
      {
        edit: 'a character deleted',
        keys: '{Backspace}',
        at: undefined,
        of: (t: string) => t.slice(0, -1),
      },
      { edit: 'text typed before it', keys: 'x', at: 0, of: (t: string) => `x${t}` },
      {
        edit: 'text typed inside it',
        keys: 'x',
        at: 10,
        of: (t: string) => `${t.slice(0, 10)}x${t.slice(10)}`,
      },
      {
        edit: 'text glued into its last link',
        keys: '2',
        at: undefined,
        of: (t: string) => `${t}2`,
      },
    ];

    it.each(edits)(
      'leaves the field as it is with $edit, once the link is taken',
      async ({ keys, at, of }) => {
        const { field, answer } = await sendWhole(A);

        await userEvent.type(
          field,
          keys,
          at === undefined ? {} : { initialSelectionStart: at, initialSelectionEnd: at },
        );
        answer.settle('take');

        await answered();
        expect(field).toHaveValue(of(A));
        expect(field).not.toHaveAttribute('aria-invalid', 'true');
        expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument();
      },
    );

    it.each(edits)(
      'leaves the field as it is with $edit, once part is taken',
      async ({ keys, at, of }) => {
        const { field, answer, links } = await sendInPart();

        await userEvent.type(
          field,
          keys,
          at === undefined ? {} : { initialSelectionStart: at, initialSelectionEnd: at },
        );
        answer.settle('take');

        await answered();
        expect(field).toHaveValue(of(links.join(' ')));
        expect(field).not.toHaveAttribute('aria-invalid', 'true');
        expect(screen.queryByText(REFUSAL)).not.toBeInTheDocument();
      },
    );

    it('keeps the same link typed again once the one sent is taken', async () => {
      const { field, answer } = await sendWhole(A);

      await userEvent.type(field, ` ${A}`);
      answer.settle('take');

      await vi.waitFor(() => {
        expect(field).toHaveValue(A);
      });
    });

    it('keeps a link typed straight after the space the text sent ended with', async () => {
      const { field, answer } = await sendWhole(`${A} `);

      await userEvent.type(field, B);
      answer.settle('take');

      await vi.waitFor(() => {
        expect(field).toHaveValue(B);
      });
    });

    it('keeps a link typed straight after the space the links refused ended with', async () => {
      const { field, answer, links } = await sendInPart(' ');

      await userEvent.type(field, 'https://example.com/new.zip');
      answer.settle('take');

      await vi.waitFor(() => {
        expect(field).toHaveValue(`${String(links.at(-1))} https://example.com/new.zip`);
      });
      expect(field).not.toHaveAttribute('aria-invalid', 'true');
    });

    it('keeps text glued after a link it leaves whole', async () => {
      const { field, answer } = await sendWhole(A);

      await userEvent.type(field, `, ${B}`);
      answer.settle('take');

      await vi.waitFor(() => {
        expect(field).toHaveValue(`, ${B}`);
      });
    });
  });

  it('sends nothing from the field when Enter, held to dismiss the last notice, lands on it', async () => {
    live.downloads = [aDownload({ status: DownloadStatus.Completed })];
    window.scia = {
      apiToken: 'token',
      version: '1.0.0',
      platform: 'win32',
      revealDownload: vi.fn(async (): Promise<unknown> => 'opened'),
      openDownload: vi.fn(async () => {
        throw new Error('not there');
      }),
      openGroupFolder: vi.fn(async (): Promise<unknown> => 'opened'),
      trashDownloads: vi.fn(async () => ({ removed: 0, refused: 0 })),
      chooseDownloadFolder: vi.fn(async () => 'kept'),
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
    const add = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    await userEvent.type(field, 'https://example.com/a.zip');
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    const notices = await theNotices();
    theDismiss(notices).focus();

    await userEvent.keyboard('{Enter>4}');

    await vi.waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(noticesShown()).toHaveLength(0);
    expect(fireEvent.keyDown(field, { key: 'Enter', repeat: true })).toBe(false);
    fireEvent.keyUp(field, { key: 'Enter' });
    expect(add).not.toHaveBeenCalled();
    expect(field).toHaveValue('https://example.com/a.zip');

    await userEvent.keyboard('{Enter}');
    expect(add).toHaveBeenCalledOnce();
  });

  it('closes Settings at Enter held on its button, and does not open them again (#556)', async () => {
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    within(dialog).getByRole('button', { name: 'Close dialog' }).focus();

    await userEvent.setup({ delay: 50 }).keyboard('{Enter>8/}');

    expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus();
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
  });

  it('puts the page out of reach of the keys while Settings is open (#556)', async () => {
    render(<App />);
    const page = screen.getByRole('main').closest('.page');
    expect(page).not.toHaveAttribute('inert');

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(page).toHaveAttribute('inert');
    expect(page).not.toContainElement(dialog);

    await userEvent.keyboard('{Escape}');
    expect(page).not.toHaveAttribute('inert');
  });

  it('keeps Settings open when Enter, held to dismiss the last notice over it, lands on Close', async () => {
    vi.spyOn(api, 'updateSettings').mockRejectedValue(
      new ApiError(500, ApiErrorCode.InternalError, 'it broke'),
    );
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    await choose(await within(dialog).findByRole('combobox', { name: 'Theme' }), 'Space');
    const notices = await theNotices(within(dialog));
    const dismisses = dismissals(notices);
    for (const dismiss of dismisses.slice(1).reverse()) await userEvent.click(dismiss);
    dismisses[0]?.focus();

    await userEvent.keyboard('{Enter>4}');

    const close = within(dialog).getByRole('button', { name: 'Close dialog' });
    await vi.waitFor(() => {
      expect(close).toHaveFocus();
    });
    expect(fireEvent.keyDown(close, { key: 'Enter', repeat: true })).toBe(false);
    fireEvent.keyUp(close, { key: 'Enter' });
    expect(dialog).toBeVisible();
  });

  it('leaves the focus on a notice when the ready rows and "Start all" leave', async () => {
    live.downloads = [aDownload({ status: DownloadStatus.Ready })];
    vi.spyOn(api, 'addDownloads').mockRejectedValue(
      new ApiError(500, ApiErrorCode.InternalError, 'it broke'),
    );
    const { rerender } = render(<App />);
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Links to download' }),
      'https://example.com/a.zip',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    const notices = await theNotices();
    const dismiss = theDismiss(notices);
    dismiss.focus();

    live.downloads = [aDownload({ status: DownloadStatus.Downloading })];
    rerender(<App />);

    expect(screen.queryByRole('button', { name: 'Start all' })).not.toBeInTheDocument();
    expect(dismiss).toHaveFocus();
  });

  it('hands the focus to Close when the last notice over Settings is dismissed', async () => {
    vi.spyOn(api, 'updateSettings').mockRejectedValue(
      new ApiError(500, ApiErrorCode.InternalError, 'it broke'),
    );
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    await choose(await within(dialog).findByRole('combobox', { name: 'Theme' }), 'Space');
    const notices = await theNotices(within(dialog));

    // With the keyboard: a press of the pointer hands the focus to nothing (the owner, #143).
    const dismisses = dismissals(notices);
    act(() => {
      dismisses.at(-1)?.focus();
    });
    await userEvent.keyboard('{Enter}');

    await noNotices(within(dialog));
    expect(within(dialog).getByRole('button', { name: 'Close dialog' })).toHaveFocus();
  });

  it('says at Enter that a text holds no link, until it is edited (#845)', async () => {
    const add = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.type(field, '  {Enter}');
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    await userEvent.type(field, 'example.com');
    expect(field).not.toHaveAttribute('aria-invalid', 'true');

    await userEvent.keyboard('{Enter}');

    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(
      'Scia found no link here. Copy the whole address, https:// included.',
    );
    expect(field).toHaveValue('  example.com');
    expect(add).not.toHaveBeenCalled();
    await userEvent.type(field, 'x');
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('says of a magnet it does not take what is wrong with it, not with a link (#845)', async () => {
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.type(field, 'magnet:?xt=urn:btih:abc{Enter}');

    expect(field).toHaveAccessibleDescription(
      'This magnet is not whole, or is of a kind Scia does not take. Copy it again.',
    );
  });

  it('says in a notice that an add failed for a reason that is not the text, keeping the text', async () => {
    vi.spyOn(api, 'addDownloads').mockRejectedValue(
      new ApiError(401, ApiErrorCode.Unauthorized, 'who are you'),
    );
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.type(field, 'https://example.com/a.zip');
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));

    const notices = await theNotices();
    expect(notices).toHaveTextContent('Scia does not recognize this window.');
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveValue('https://example.com/a.zip');
  });

  // WCAG 2.2, 2.4.11 (#143): Chromium scrolls a control Tab moves to clear of the scroll padding
  // under the notices, but not one the page focuses itself while it is already in the scrollport.
  describe('scrolls what takes the focus clear of the notices', () => {
    const scrolled = vi.fn<Element['scrollIntoView']>();
    beforeEach(() => {
      // A notice 80 high, as a browser would measure it: jsdom has neither layout nor scrolling.
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(80);
      scrolled.mockReset();
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(scrolled);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    async function aNotice() {
      vi.spyOn(api, 'addDownloads').mockRejectedValue(
        new ApiError(401, ApiErrorCode.Unauthorized, 'who are you'),
      );
      await userEvent.type(
        screen.getByRole('textbox', { name: 'Links to download' }),
        'https://example.com/a.zip',
      );
      await userEvent.click(screen.getByRole('button', { name: 'Download' }));
      await theNotices();
      scrolled.mockClear();
    }

    it('when the page moves the focus itself', async () => {
      render(<App />);
      await aNotice();
      const settings = screen.getByRole('button', { name: 'Settings' });

      act(() => {
        settings.focus();
      });

      expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scrolled.mock.contexts).toContain(settings);
    });

    it('when Tab moves it', async () => {
      render(<App />);
      await aNotice();

      await userEvent.tab();

      expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scrolled.mock.contexts).toContain(document.activeElement);
    });

    // Chromium focuses a button at the pointer's press: moved before it is let go, the button is
    // no longer under the pointer, and the click is lost (the tech lead, round 2 of #244).
    it('but not the focus a press of the pointer gives', async () => {
      render(<App />);
      await aNotice();
      const settings = screen.getByRole('button', { name: 'Settings' });

      await userEvent.click(settings);

      expect(scrolled.mock.contexts).not.toContain(settings);
    });

    // A finger's tap: Chromium sends pointerdown and pointerup as it lands and lifts, and the
    // tap's mousedown, which gives the focus, in a later task (the frontend, round 3 of #244).
    it('nor the focus a tap gives, after its pointer events', async () => {
      render(<App />);
      await aNotice();
      const settings = screen.getByRole('button', { name: 'Settings' });

      fireEvent.pointerDown(settings, { pointerType: 'touch' });
      fireEvent.pointerUp(settings, { pointerType: 'touch' });
      await new Promise((later) => setTimeout(later, 0));
      fireEvent.mouseDown(settings);
      act(() => {
        settings.focus();
      });

      expect(scrolled.mock.contexts).not.toContain(settings);
    });

    it('and still when the page moves it after a press of the pointer', async () => {
      render(<App />);
      await aNotice();
      await userEvent.click(screen.getByRole('button', { name: /^All/ }));
      scrolled.mockClear();
      const field = screen.getByRole('textbox', { name: 'Links to download' });

      act(() => {
        field.focus();
      });

      expect(scrolled.mock.contexts).toContain(field);
    });

    it('and leaves it alone while no notice is shown', async () => {
      render(<App />);
      await screen.findByRole('button', { name: 'Settings' });

      act(() => {
        screen.getByRole('button', { name: 'Settings' }).focus();
      });

      expect(scrolled).not.toHaveBeenCalled();
    });
  });

  it('says in a notice what the engine refused of links pasted on the page, not in the field', async () => {
    vi.spyOn(api, 'addDownloads').mockRejectedValue(
      new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'),
    );
    render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));

    await userEvent.paste('https://example.com/a.zip');

    const notices = await theNotices();
    expect(notices).toHaveTextContent('Scia’s engine did not take the link you pasted.');
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
  });

  // A paste on the page cut into batches can be taken in part: the rows taken are in the list above
  // the notice, which says that only some were not (#142).
  it('says that some of the links pasted on the page were not taken, when a later batch was refused', async () => {
    const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
    vi.spyOn(api, 'addDownloads')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'));
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));

    await userEvent.paste(links.join(' '));

    const notices = await theNotices();
    expect(notices).toHaveTextContent('Scia’s engine did not take some of the links you pasted.');
  });

  it('says that the links pasted on the page were not taken, when every batch was refused', async () => {
    const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
    vi.spyOn(api, 'addDownloads').mockRejectedValue(
      new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'),
    );
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));

    await userEvent.paste(links.join(' '));

    const notices = await theNotices();
    expect(notices).toHaveTextContent('Scia’s engine did not take the links you pasted.');
    expect(notices).not.toHaveTextContent('some of');
  });

  // "Some of" is counted from everything not taken, whatever the cause: a batch the engine did not
  // answer was not taken either (#142).
  it('says that none of the links pasted on the page were taken, when one batch was refused and the other not answered', async () => {
    const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
    vi.spyOn(api, 'addDownloads')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'));
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));

    await userEvent.paste(links.join(' '));

    const notices = await theNotices();
    await vi.waitFor(() => {
      expect(notices).toHaveTextContent('Scia’s engine did not take the links you pasted.');
    });
    expect(notices).toHaveTextContent(ENGINE_UNREACHABLE);
    expect(notices).not.toHaveTextContent('some of');
  });

  // Each kind is counted apart: a magnet taken beside a link refused is not "some of" the links.
  it('says that the one link pasted on the page was not taken, beside a magnet that was', async () => {
    vi.spyOn(api, 'addDownloads').mockRejectedValue(
      new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'),
    );
    vi.spyOn(api, 'addMagnets').mockResolvedValue([]);
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));

    await userEvent.paste(`https://example.com/a.zip magnet:?xt=urn:btih:${'a'.repeat(40)}`);

    const notices = await theNotices();
    expect(notices).toHaveTextContent('Scia’s engine did not take the link you pasted.');
    expect(notices).not.toHaveTextContent('some of');
  });

  // …and magnets that failed beside them do not hide that some of the links were taken.
  it('says that some of the links pasted on the page were not taken, beside magnets that failed', async () => {
    const links = manyLinks(MAX_URLS_PER_REQUEST + 1);
    const magnets = Array.from(
      { length: MAX_URLS_PER_REQUEST },
      (_, index) => `magnet:?xt=urn:btih:${index.toString(16).padStart(40, '0')}`,
    );
    vi.spyOn(api, 'addDownloads')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'));
    vi.spyOn(api, 'addMagnets').mockRejectedValue(new TypeError('Failed to fetch'));
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));

    await userEvent.paste([...links, ...magnets].join(' '));

    const notices = await theNotices();
    await vi.waitFor(() => {
      expect(notices).toHaveTextContent('Scia’s engine did not take some of the links you pasted.');
    });
  });

  it('names magnets in a notice when the engine refused magnets pasted on the page', async () => {
    vi.spyOn(api, 'addMagnets').mockRejectedValue(
      new ApiError(400, ApiErrorCode.InvalidRequest, 'not magnets'),
    );
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));

    await userEvent.paste(`magnet:?xt=urn:btih:${'a'.repeat(40)}`);

    const notices = await theNotices();
    expect(notices).toHaveTextContent('Scia’s engine did not take the magnet you pasted.');
  });

  it('says that the engine is not answering for as long as it is not, and not in a notice', () => {
    live.connection = 'offline';
    const { rerender } = render(<App />);

    expect(within(screen.getByRole('main')).getByRole('alert')).toHaveTextContent(
      ENGINE_UNREACHABLE,
    );
    expect(noticesShown()).toHaveLength(0);

    live.connection = 'live';
    rerender(<App />);
    expect(screen.queryByText(ENGINE_UNREACHABLE)).not.toBeInTheDocument();
  });

  it('says it once when a press failed for it too, before or after', async () => {
    vi.spyOn(api, 'addDownloads').mockRejectedValue(new TypeError('Failed to fetch'));
    const { rerender } = render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    await userEvent.type(field, 'https://example.com/a.zip');
    const download = screen.getByRole('button', { name: 'Download' });
    await userEvent.click(download);
    expect(await theNotices()).toHaveTextContent(ENGINE_UNREACHABLE);

    live.connection = 'offline';
    rerender(<App />);
    await noNotices();
    await userEvent.click(download);
    await vi.waitFor(() => {
      expect(download).toBeEnabled();
    });

    expect(screen.getAllByText(ENGINE_UNREACHABLE)).toHaveLength(1);
  });

  it('says it in Settings too, heard there only when it became true after Settings opened', async () => {
    const { rerender } = render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });

    live.connection = 'offline';
    rerender(<App />);
    expect(within(dialog).getByRole('alert')).toHaveTextContent(ENGINE_UNREACHABLE);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const again = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(again).getByText(ENGINE_UNREACHABLE)).toBeInTheDocument();
    expect(within(again).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows what failed while Settings is open over it, where it can be reached', async () => {
    vi.spyOn(api, 'updateSettings').mockRejectedValue(
      new ApiError(500, ApiErrorCode.InternalError, 'it broke'),
    );
    render(<App />);

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    await choose(await within(dialog).findByRole('combobox', { name: 'Theme' }), 'Space');

    const notices = await theNotices(within(dialog));
    expect(notices).toHaveTextContent('Scia could not change the theme. Try again.');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
    expect(dialog).not.toContainElement(await theNotices());
  });

  it('pauses everything at one press and resumes it at the next, and says how much (#648)', async () => {
    const pauseAll = vi.spyOn(api, 'pauseAll').mockResolvedValue({ count: 2 });
    const resumeAll = vi.spyOn(api, 'resumeAll').mockResolvedValue({ count: 0 });
    live.downloads = [
      aDownload({ id: 'a', status: DownloadStatus.Downloading }),
      aDownload({ id: 'b', status: DownloadStatus.Queued }),
    ];
    const { rerender } = render(<App />);
    expect(screen.getByRole('banner')).not.toHaveTextContent('Paused');

    // The whole list, whatever the filter shows of it.
    await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Pause all' }));

    expect(pauseAll).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Paused 2 downloads.');
    });
    live.paused = true;
    live.downloads = [];
    rerender(<App />);
    // Said with the list empty too, where the way out is.
    expect(screen.getByRole('banner')).toHaveTextContent('Paused');
    await userEvent.click(screen.getByRole('button', { name: 'Resume all' }));

    expect(resumeAll).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Resumed.');
    });
  });

  it('says in a notice that a pause of everything was not done', async () => {
    vi.spyOn(api, 'pauseAll').mockRejectedValue(new TypeError('Failed to fetch'));
    live.downloads = [aDownload({ status: DownloadStatus.Downloading })];
    render(<App />);

    await userEvent.click(screen.getByRole('button', { name: 'Pause all' }));

    expect(await theNotices()).toHaveTextContent(ENGINE_UNREACHABLE);
  });

  it("leaves the pause of the rows selected to their bar, and Scia's to its button after it", async () => {
    live.downloads = [aDownload({ fileName: 'film.mkv', status: DownloadStatus.Downloading })];
    render(<App />);

    await userEvent.click(screen.getByText('film.mkv'));
    expect(screen.queryByRole('button', { name: 'Pause all' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Select none' }));
    expect(screen.getByRole('button', { name: 'Pause all' })).toBeInTheDocument();
  });

  it('hands the focus to the filter in use when "Pause all" leaves under it', () => {
    live.downloads = [aDownload({ status: DownloadStatus.Downloading })];
    const { rerender } = render(<App />);
    screen.getByRole('button', { name: 'Pause all' }).focus();

    live.downloads = [aDownload({ status: DownloadStatus.Completed })];
    rerender(<App />);

    expect(screen.queryByRole('button', { name: 'Pause all' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^All/ })).toHaveFocus();
  });

  it('offers "Start all" while there are ready links, and starts them all at one press', async () => {
    const startReady = vi.spyOn(api, 'startReady').mockResolvedValue([]);
    live.downloads = [aDownload({ status: DownloadStatus.Completed })];
    const { rerender } = render(<App />);
    expect(screen.queryByRole('button', { name: 'Start all' })).not.toBeInTheDocument();

    live.downloads = [
      aDownload({ id: 'a', status: DownloadStatus.Ready }),
      aDownload({ id: 'b', status: DownloadStatus.Ready }),
    ];
    rerender(<App />);
    const startAll = screen.getByRole('button', { name: 'Start all' });
    // An icon and no ground: beside the filters, it does not look like the one in use (#531).
    expect(startAll.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(startAll).toHaveAttribute('data-variant', 'flat');
    // In a narrow window the icon alone, with its name (#534).
    expect(startAll).toHaveAttribute('data-tip', 'Start all');
    expect(startAll).toHaveClass('folds');
    await userEvent.click(startAll);

    expect(startReady).toHaveBeenCalledOnce();
  });

  it('draws no "Start all" under "Completed", where no row it starts is seen (#134)', async () => {
    live.downloads = [
      aDownload({ id: 'a', status: DownloadStatus.Ready }),
      aDownload({ id: 'b', status: DownloadStatus.Completed }),
    ];
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));
    expect(screen.queryByRole('button', { name: 'Start all' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear completed' })).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: /^All/ }));
    expect(screen.getByRole('button', { name: 'Start all' })).toBeVisible();
  });

  it('says of a search under another tab that a ready row matches it', async () => {
    live.downloads = [
      aDownload({ id: 'a', status: DownloadStatus.Ready, fileName: 'cat.zip' }),
      aDownload({ id: 'b', fileName: 'dog.zip' }),
    ];
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /^In progress/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Search downloads/ }));
    await userEvent.keyboard('cat');
    expect(await screen.findByText('1 ready download matches.')).toBeVisible();
  });

  it('shows that "Start all" waits, and asks once meanwhile', async () => {
    let settle: (started: []) => void = () => undefined;
    const startReady = vi.spyOn(api, 'startReady').mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    live.downloads = [aDownload({ id: 'a', status: DownloadStatus.Ready })];
    render(<App />);
    const startAll = screen.getByRole('button', { name: 'Start all' });

    await userEvent.click(startAll);
    await vi.waitFor(() => {
      expect(startAll).toHaveAttribute('aria-busy', 'true');
    });
    await userEvent.click(startAll);
    expect(startReady).toHaveBeenCalledOnce();
    // The browser's copy and paste are the keys' own answer: gone if anyone prevents them.
    expect(fireEvent.keyDown(startAll, { key: 'v', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(startAll, { key: 'C', metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(startAll, { key: 'Enter' })).toBe(false);

    settle([]);
    await vi.waitFor(() => {
      expect(startAll).not.toHaveAttribute('aria-busy');
    });
  });

  it('hands the focus to the filter in use when "Start all" leaves under it', async () => {
    vi.spyOn(api, 'startReady').mockResolvedValue([]);
    live.downloads = [aDownload({ status: DownloadStatus.Ready })];
    const { rerender } = render(<App />);
    screen.getByRole('button', { name: 'Start all' }).focus();

    await userEvent.keyboard('{Enter}');
    live.downloads = [aDownload({ status: DownloadStatus.Queued })];
    rerender(<App />);

    expect(screen.queryByRole('button', { name: 'Start all' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^All/ })).toHaveFocus();
  });

  it('takes no focus when the page opens, and hands it on when ready rows that came later leave', async () => {
    vi.spyOn(api, 'startReady').mockResolvedValue([]);
    live.downloads = [];
    const { rerender } = render(<App />);
    // The field the page opens on keeps it, even when it is let go.
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    expect(field).toHaveFocus();
    field.blur();
    rerender(<App />);
    expect(document.body).toHaveFocus();

    // Ready rows arriving take nothing either.
    live.downloads = [aDownload({ status: DownloadStatus.Ready })];
    rerender(<App />);
    expect(document.body).toHaveFocus();
    screen.getByRole('button', { name: 'Start all' }).focus();
    await userEvent.keyboard('{Enter}');
    live.downloads = [aDownload({ status: DownloadStatus.Queued })];
    rerender(<App />);

    expect(screen.getByRole('button', { name: /^All/ })).toHaveFocus();
  });

  it('moves no focus that "Start all" did not hold', () => {
    vi.spyOn(api, 'startReady').mockResolvedValue([]);
    live.downloads = [aDownload({ status: DownloadStatus.Ready })];
    const { rerender } = render(<App />);
    const field = screen.getByRole('textbox', { name: 'Links to download' });
    field.focus();

    // A press that does not take the focus, as some pointers' do.
    fireEvent.click(screen.getByRole('button', { name: 'Start all' }));
    live.downloads = [aDownload({ status: DownloadStatus.Queued })];
    rerender(<App />);

    expect(field).toHaveFocus();
  });

  it('leaves the focus on a row whose Start emptied the ready rows after a refused "Start all"', async () => {
    vi.spyOn(api, 'startReady').mockRejectedValue(new Error('The engine is restarting.'));
    vi.spyOn(api, 'start').mockResolvedValue(aDownload({ status: DownloadStatus.Queued }));
    live.downloads = [aDownload({ status: DownloadStatus.Ready })];
    const { rerender } = render(<App />);
    screen.getByRole('button', { name: 'Start all' }).focus();
    await userEvent.keyboard('{Enter}');

    screen.getByRole('button', { name: 'Start' }).focus();
    await userEvent.keyboard('{Enter}');
    live.downloads = [aDownload({ status: DownloadStatus.Queued })];
    rerender(<App />);

    expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus();
  });

  it('leaves the focus on a row whose Start emptied the ready rows, when a link arrived with "Start all"', async () => {
    vi.spyOn(api, 'startReady').mockResolvedValue([]);
    vi.spyOn(api, 'start').mockResolvedValue(aDownload({ id: 'b', status: DownloadStatus.Queued }));
    live.downloads = [aDownload({ id: 'a', status: DownloadStatus.Ready })];
    const { rerender } = render(<App />);
    screen.getByRole('button', { name: 'Start all' }).focus();
    await userEvent.keyboard('{Enter}');
    // The first row started; a link copied at that moment is ready.
    live.downloads = [
      aDownload({ id: 'a', status: DownloadStatus.Queued, fileName: 'a.mkv' }),
      aDownload({ id: 'b', status: DownloadStatus.Ready, fileName: 'b.mkv' }),
    ];
    rerender(<App />);

    screen.getByRole('button', { name: 'Start' }).focus();
    await userEvent.keyboard('{Enter}');
    live.downloads = [
      aDownload({ id: 'a', status: DownloadStatus.Queued, fileName: 'a.mkv' }),
      aDownload({ id: 'b', status: DownloadStatus.Queued, fileName: 'b.mkv' }),
    ];
    rerender(<App />);

    expect(document.activeElement).toHaveAccessibleName('Pause');
    expect(screen.getByRole('button', { name: /^All/ })).not.toHaveFocus();
  });

  describe('"Clear completed" (#215)', () => {
    const finished = (id: string) =>
      aDownload({ id, status: DownloadStatus.Completed, fileName: `${id}.zip` });

    it('is beside the filters while a download is completed, whatever the filter', async () => {
      live.downloads = [aDownload({ id: 'r', status: DownloadStatus.Downloading })];
      const { rerender } = render(<App />);
      expect(screen.queryByRole('button', { name: 'Clear completed' })).not.toBeInTheDocument();

      live.downloads = [...live.downloads, finished('a')];
      rerender(<App />);
      expect(screen.getByRole('button', { name: 'Clear completed' })).toBeInTheDocument();
      for (const filter of [/^In progress/, /^Completed/]) {
        await userEvent.click(screen.getByRole('button', { name: filter }));
        expect(screen.getByRole('button', { name: 'Clear completed' })).toBeInTheDocument();
      }
    });

    it('stands after "Start all", so that it stays put when "Start all" leaves', () => {
      live.downloads = [aDownload({ id: 'r', status: DownloadStatus.Ready }), finished('a')];
      render(<App />);

      const startAll = screen.getByRole('button', { name: 'Start all' });
      const clear = screen.getByRole('button', { name: 'Clear completed' });
      expect(
        startAll.compareDocumentPosition(clear) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('asks once more, with how many, and clears them all at the second press', async () => {
      const clear = vi.spyOn(api, 'clearCompleted').mockResolvedValue();
      // Only the completed ones are counted.
      live.downloads = [
        finished('a'),
        aDownload({ id: 'p', status: DownloadStatus.Paused }),
        finished('b'),
        aDownload({ id: 'q', status: DownloadStatus.Queued }),
        finished('c'),
      ];
      render(<App />);
      const button = screen.getByRole('button', { name: 'Clear completed' });

      await userEvent.click(button);
      expect(clear).not.toHaveBeenCalled();
      expect(button).toHaveAccessibleName('Clear 3 completed');
      await userEvent.click(button);

      // What it counted, by name (#329).
      expect(clear).toHaveBeenCalledExactlyOnceWith(['a', 'b', 'c']);
    });

    it('counts a group of files once, and leaves out a group not all completed (#214)', async () => {
      const clear = vi.spyOn(api, 'clearCompleted').mockResolvedValue();
      live.groups = [
        { id: 'g1', name: 'Course' },
        { id: 'g2', name: 'Album' },
      ];
      live.downloads = [
        finished('a'),
        { ...finished('c1'), group: 'g1' },
        { ...finished('c2'), group: 'g1' },
        { ...finished('c3'), group: 'g1' },
        { ...finished('l1'), group: 'g2' },
        aDownload({ id: 'l2', group: 'g2', status: DownloadStatus.Paused }),
      ];
      render(<App />);
      const button = screen.getByRole('button', { name: 'Clear completed' });

      await userEvent.click(button);

      expect(button).toHaveAccessibleName('Clear 2 completed');
      await userEvent.click(button);
      expect(clear).toHaveBeenCalledExactlyOnceWith(['a', 'c1', 'c2', 'c3']);
    });

    it('asks for one completed download too, and a double click does not answer itself', async () => {
      const clear = vi.spyOn(api, 'clearCompleted').mockResolvedValue();
      live.downloads = [finished('a')];
      render(<App />);

      await userEvent.dblClick(screen.getByRole('button', { name: 'Clear completed' }));

      expect(clear).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Clear 1 completed' })).toBeInTheDocument();
    });

    it('says so when the engine refuses', async () => {
      vi.spyOn(api, 'clearCompleted').mockRejectedValue(
        new ApiError(500, ApiErrorCode.InternalError, 'refused'),
      );
      live.downloads = [finished('a'), finished('b')];
      render(<App />);
      const button = screen.getByRole('button', { name: 'Clear completed' });

      await userEvent.click(button);
      await userEvent.click(button);

      const notices = await theNotices();
      expect(notices).toHaveTextContent('Scia could not complete the operation.');
    });

    it('hands the focus to the filter in use when it leaves under it', async () => {
      vi.spyOn(api, 'clearCompleted').mockResolvedValue();
      live.downloads = [finished('a'), finished('b')];
      const { rerender } = render(<App />);
      await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));
      screen.getByRole('button', { name: 'Clear completed' }).focus();

      await userEvent.keyboard('{Enter}');
      await userEvent.keyboard('{Enter}');
      live.downloads = [];
      rerender(<App />);

      expect(screen.queryByRole('button', { name: /^Clear/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Completed/ })).toHaveFocus();
    });

    it('leaves a "Completed" view that says no download is completed, not that none ever was', async () => {
      vi.spyOn(api, 'clearCompleted').mockResolvedValue();
      live.downloads = [finished('a'), finished('b')];
      const { rerender } = render(<App />);
      await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));

      await userEvent.click(screen.getByRole('button', { name: 'Clear completed' }));
      await userEvent.click(screen.getByRole('button', { name: 'Clear 2 completed' }));
      live.downloads = [];
      rerender(<App />);

      const main = screen.getByRole('main');
      expect(main).toHaveTextContent('No completed downloads');
      expect(main).toHaveTextContent('Downloads show up here once they complete.');
    });

    // "Start all" keeps the group in the page, and React reaches the filters before the button
    // that leaves: the filters' handle must still be there when the button asks for it.
    it('hands the focus to the filter in use when it leaves under it beside "Start all"', async () => {
      vi.spyOn(api, 'clearCompleted').mockResolvedValue();
      const ready = aDownload({ id: 'r', status: DownloadStatus.Ready });
      live.downloads = [ready, finished('a'), finished('b')];
      const { rerender } = render(<App />);
      screen.getByRole('button', { name: 'Clear completed' }).focus();

      await userEvent.keyboard('{Enter}');
      await userEvent.keyboard('{Enter}');
      live.downloads = [ready];
      rerender(<App />);

      expect(screen.queryByRole('button', { name: /^Clear/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Start all' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^All/ })).toHaveFocus();
    });

    // What a person sees, not the guard: React puts back a focus moved during its commit while the
    // element that held it is still in the page. The guard is held by the × below.
    it('leaves the focus in the field when it was pressed without taking it', () => {
      vi.spyOn(api, 'clearCompleted').mockResolvedValue();
      live.downloads = [finished('a')];
      const { rerender } = render(<App />);
      const field = screen.getByRole('textbox', { name: 'Links to download' });
      field.focus();

      // Presses that do not take the focus, as some pointers' do.
      fireEvent.click(screen.getByRole('button', { name: 'Clear completed' }));
      fireEvent.click(screen.getByRole('button', { name: 'Clear 1 completed' }));
      live.downloads = [];
      rerender(<App />);

      expect(field).toHaveFocus();
    });

    it('hands the focus to the filter in use when the last completed row leaves by its own ×', async () => {
      vi.spyOn(api, 'remove').mockResolvedValue();
      live.downloads = [finished('a')];
      const { rerender } = render(<App />);
      await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));
      screen.getByRole('button', { name: 'Remove from list' }).focus();

      await userEvent.keyboard('{Enter}');
      live.downloads = [];
      rerender(<App />);

      expect(screen.queryByRole('button', { name: 'Clear completed' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Completed/ })).toHaveFocus();
    });
  });

  describe('the buttons under a kind or a search (#924)', () => {
    const { Completed, Downloading, Paused, Queued, Ready } = DownloadStatus;
    // Kept by "Video" and by "match" alike.
    const inside = (id: string, status: DownloadStatus, overrides: Partial<Download> = {}) =>
      aDownload({ id, status, kind: FileKind.Video, fileName: `match-${id}.mkv`, ...overrides });
    const outside = (id: string, status: DownloadStatus, overrides: Partial<Download> = {}) =>
      aDownload({ id, status, kind: FileKind.Image, fileName: `${id}.jpg`, ...overrides });
    const search = async () => {
      await userEvent.click(screen.getByRole('button', { name: /^Search downloads/ }));
      await userEvent.keyboard('match');
    };
    const button = (name: string | RegExp) => screen.getByRole('button', { name });
    const noButton = (name: string | RegExp) => {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    };

    describe.each([
      ['a kind', () => chooseKind('Video')],
      ['a search', search],
    ])('%s', (_, narrow) => {
      it('acts on what it keeps, and says so', async () => {
        const startMany = vi.spyOn(api, 'startMany').mockResolvedValue({ count: 1 });
        const pauseMany = vi.spyOn(api, 'pauseMany').mockResolvedValue({ count: 2 });
        const removeMany = vi
          .spyOn(api, 'removeMany')
          .mockResolvedValue({ count: 1, unfinished: 0 });
        const whole = [
          vi.spyOn(api, 'startReady').mockResolvedValue([]),
          vi.spyOn(api, 'pauseAll').mockResolvedValue({ count: 0 }),
          vi.spyOn(api, 'clearCompleted').mockResolvedValue(),
        ];
        live.downloads = [Ready, Downloading, Queued, Completed].flatMap((status) => [
          inside(`in-${status}`, status),
          outside(`out-${status}`, status),
        ]);
        render(<App />);
        await narrow();

        for (const word of ['Start matching', 'Pause matching', 'Clear matching']) {
          expect(button(word)).toHaveAttribute('data-tip', word);
        }
        noButton(/ all$/);
        noButton('Clear completed');

        await userEvent.click(button('Start matching'));
        expect(startMany).toHaveBeenCalledExactlyOnceWith([`in-${Ready}`]);

        await userEvent.click(button('Pause matching'));
        expect(pauseMany).toHaveBeenCalledExactlyOnceWith([`in-${Downloading}`, `in-${Queued}`]);
        await vi.waitFor(() => {
          expect(screen.getByRole('status')).toHaveTextContent('Paused 2 downloads.');
        });

        await userEvent.click(button('Clear matching'));
        expect(removeMany).not.toHaveBeenCalled();
        await userEvent.click(button('Clear 1 completed'));
        expect(removeMany).toHaveBeenCalledExactlyOnceWith([`in-${Completed}`]);
        for (const call of whole) expect(call).not.toHaveBeenCalled();
      });

      it('resumes what it keeps, Scia paused or not', async () => {
        const resumeMany = vi.spyOn(api, 'resumeMany').mockResolvedValue({ count: 1 });
        const resumeAll = vi.spyOn(api, 'resumeAll').mockResolvedValue({ count: 0 });
        live.downloads = [inside('a', Paused), outside('b', Paused), outside('c', Downloading)];
        const { rerender } = render(<App />);
        await narrow();

        await userEvent.click(button('Resume matching'));
        live.paused = true;
        rerender(<App />);
        await userEvent.click(button('Resume matching'));

        expect(resumeMany.mock.calls).toEqual([[['a']], [['a']]]);
        expect(resumeAll).not.toHaveBeenCalled();
      });

      it('draws no button with nothing it keeps to act on, though the rest of the list has some', async () => {
        live.magnets = [{ ...aMagnet, name: 'match' }];
        live.downloads = [
          inside('a', DownloadStatus.Failed),
          ...[Ready, Downloading, Paused, Completed].map((status) => outside(status, status)),
        ];
        render(<App />);
        expect(button('Start all')).toBeInTheDocument();
        await narrow();

        noButton(/^(Start|Pause|Resume|Clear) (all|matching|completed)$/);
      });

      it('is the way out of a pause of Scia, with nothing it keeps to pause or resume', async () => {
        const resumeAll = vi.spyOn(api, 'resumeAll').mockResolvedValue({ count: 3 });
        live.paused = true;
        live.downloads = [inside('a', Completed), outside('b', Paused)];
        render(<App />);
        await narrow();

        await userEvent.click(button('Resume all'));

        expect(resumeAll).toHaveBeenCalledOnce();
        await vi.waitFor(() => {
          expect(screen.getByRole('status')).toHaveTextContent('Resumed 3 downloads.');
        });
      });

      it('acts on what the tab hides too, but starts nothing under "Completed"', async () => {
        const pauseMany = vi.spyOn(api, 'pauseMany').mockResolvedValue({ count: 1 });
        const removeMany = vi
          .spyOn(api, 'removeMany')
          .mockResolvedValue({ count: 1, unfinished: 0 });
        live.downloads = [
          inside('ready', Ready),
          inside('running', Downloading),
          inside('done', Completed),
        ];
        render(<App />);
        await narrow();

        await userEvent.click(button(/^In progress/));
        await userEvent.click(button('Clear matching'));
        await userEvent.click(button('Clear 1 completed'));
        expect(removeMany).toHaveBeenCalledExactlyOnceWith(['done']);

        await userEvent.click(button(/^Completed/));
        noButton('Start matching');
        await userEvent.click(button('Pause matching'));
        expect(pauseMany).toHaveBeenCalledExactlyOnceWith(['running']);
      });

      it('says nothing of a press that acted on none', async () => {
        const pauseMany = vi.spyOn(api, 'pauseMany').mockResolvedValue({ count: 0 });
        live.downloads = [inside('a', Downloading)];
        render(<App />);
        await narrow();
        await vi.waitFor(() => {
          expect(screen.getByRole('status')).toHaveTextContent('1 download matches.');
        });

        await userEvent.click(button('Pause matching'));
        await vi.waitFor(() => {
          expect(button('Pause matching')).not.toHaveAttribute('aria-disabled', 'true');
        });

        expect(pauseMany).toHaveBeenCalledOnce();
        expect(screen.getByRole('status')).toHaveTextContent('1 download matches.');
      });
    });

    it('pauses and clears the videos alone of a folder of videos and images', async () => {
      const pauseMany = vi.spyOn(api, 'pauseMany').mockResolvedValue({ count: 1 });
      const removeMany = vi.spyOn(api, 'removeMany').mockResolvedValue({ count: 2, unfinished: 0 });
      const group = 'g1';
      live.groups = [{ id: group, name: 'Holiday' }];
      live.downloads = [
        inside('v1', Completed, { group }),
        inside('v2', Completed, { group }),
        inside('v3', Downloading, { group }),
        outside('i1', Downloading, { group }),
      ];
      render(<App />);
      await chooseKind('Video');

      await userEvent.click(button('Pause matching'));
      expect(pauseMany).toHaveBeenCalledExactlyOnceWith(['v3']);
      await userEvent.click(button('Clear matching'));
      await userEvent.click(button('Clear 2 completed'));
      expect(removeMany).toHaveBeenCalledExactlyOnceWith(['v1', 'v2']);
    });

    it('takes the question of "Clear" back when the kind or the search changes under it', async () => {
      const removeMany = vi.spyOn(api, 'removeMany').mockResolvedValue({ count: 1, unfinished: 0 });
      const clearCompleted = vi.spyOn(api, 'clearCompleted').mockResolvedValue();
      live.downloads = [inside('a', Completed), outside('b', Completed)];
      render(<App />);
      const clear = button('Clear completed');
      // Presses that do not take the focus, as some pointers' do: it is not the blur that answers.
      fireEvent.click(clear);
      expect(clear).toHaveAccessibleName('Clear 2 completed');

      fireEvent.click(kindMenu());
      fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Video' }));

      expect(clear).toHaveAccessibleName('Clear matching');
      fireEvent.click(clear);
      expect(clear).toHaveAccessibleName('Clear 1 completed');
      expect(removeMany).not.toHaveBeenCalled();
      expect(clearCompleted).not.toHaveBeenCalled();
    });

    it('ignores for a moment a press on a button that went by itself to the whole list', async () => {
      const resumeAll = vi.spyOn(api, 'resumeAll').mockResolvedValue({ count: 1 });
      const now = vi.spyOn(performance, 'now');
      live.paused = true;
      live.downloads = [inside('a', Downloading), outside('b', Paused)];
      const { rerender } = render(<App />);
      await chooseKind('Video');
      expect(button('Pause matching')).toBeInTheDocument();

      const at = performance.now();
      now.mockReturnValue(at);
      live.downloads = [inside('a', Completed), outside('b', Paused)];
      rerender(<App />);
      fireEvent.click(button('Resume all'));
      expect(resumeAll).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(button('Resume all')).not.toHaveAttribute('aria-disabled', 'true');
      });

      now.mockReturnValue(at + 500);
      fireEvent.click(button('Resume all'));
      expect(resumeAll).toHaveBeenCalledOnce();
    });

    it('takes a press on "Start matching" as the button beside it goes by itself to the whole list', async () => {
      const startMany = vi.spyOn(api, 'startMany').mockResolvedValue({ count: 1 });
      live.paused = true;
      live.downloads = [inside('a', Downloading), inside('b', Ready), outside('c', Paused)];
      const { rerender } = render(<App />);
      await chooseKind('Video');
      expect(button('Pause matching')).toBeInTheDocument();
      vi.spyOn(performance, 'now').mockReturnValue(performance.now());

      live.downloads = [inside('a', Completed), inside('b', Ready), outside('c', Paused)];
      rerender(<App />);
      expect(button('Resume all')).toBeInTheDocument();
      fireEvent.click(button('Start matching'));

      expect(startMany).toHaveBeenCalledExactlyOnceWith(['b']);
    });

    describe('ignored for a moment once something else than the person emptied the scope', () => {
      const pressedAsItWent = async (went: () => Promise<void>) => {
        const pauseAll = vi.spyOn(api, 'pauseAll').mockResolvedValue({ count: 2 });
        const startReady = vi.spyOn(api, 'startReady').mockResolvedValue([]);
        const now = vi.spyOn(performance, 'now');
        const at = performance.now();
        now.mockReturnValue(at);
        await went();
        await vi.waitFor(() => {
          expect(button('Pause all')).toBeInTheDocument();
        });

        fireEvent.click(button('Start all'));
        fireEvent.click(button('Pause all'));
        expect(startReady).not.toHaveBeenCalled();
        expect(pauseAll).not.toHaveBeenCalled();
        await vi.waitFor(() => {
          expect(button('Pause all')).not.toHaveAttribute('aria-disabled', 'true');
        });

        now.mockReturnValue(at + 500);
        fireEvent.click(button('Start all'));
        fireEvent.click(button('Pause all'));
        expect(startReady).toHaveBeenCalledOnce();
        expect(pauseAll).toHaveBeenCalledOnce();
      };
      const mixed = () => [
        inside('a', Downloading),
        inside('b', Ready),
        outside('c', Downloading),
        outside('d', Ready),
      ];

      it('by a magnet opened from the system', async () => {
        vi.spyOn(api, 'addMagnets').mockResolvedValue([aMagnet]);
        const waiting: string[] = [];
        let tell: () => void = () => undefined;
        aShell({
          takeOpened: async () => waiting.shift() ?? null,
          onOpened: (listener) => {
            tell = listener;
            return () => undefined;
          },
        });
        live.downloads = mixed();
        render(<App />);
        await chooseKind('Video');
        expect(button('Pause matching')).toBeInTheDocument();

        await pressedAsItWent(async () => {
          waiting.push('magnet:?xt=urn:one');
          await act(async () => {
            tell();
          });
        });
      });

      it('by a notification that leads to a row it hides', async () => {
        const asked: unknown[] = [];
        let tell: () => void = () => undefined;
        aShell({
          takeRowAsked: async () => asked.shift() ?? null,
          onRowAsked: (listener) => {
            tell = listener;
            return () => undefined;
          },
        });
        live.downloads = mixed();
        render(<App />);
        await chooseKind('Video');
        expect(button('Pause matching')).toBeInTheDocument();

        await pressedAsItWent(async () => {
          asked.push({ kind: 'download', id: 'c' });
          await act(async () => {
            tell();
          });
        });
      });
    });

    it('takes a press at once after a link added with no scope on', async () => {
      const pauseAll = vi.spyOn(api, 'pauseAll').mockResolvedValue({ count: 1 });
      const added = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      live.downloads = [inside('a', Downloading)];
      render(<App />);
      const field = screen.getByRole('textbox', { name: 'Links to download' });
      await userEvent.type(field, 'https://example.com/a.zip{Enter}');
      await vi.waitFor(() => {
        expect(added).toHaveBeenCalledOnce();
        expect(field).toHaveValue('');
      });

      fireEvent.click(button('Pause all'));

      expect(pauseAll).toHaveBeenCalledOnce();
    });

    it('leaves the focus on the menu when "Start" leaves with the kind chosen in it', async () => {
      live.downloads = [inside('a', Completed), outside('b', Ready)];
      render(<App />);
      expect(button('Start all')).toBeInTheDocument();

      await chooseKind('Video');

      noButton(/^Start/);
      await vi.waitFor(() => {
        expect(kindMenu()).toHaveFocus();
      });
    });

    // As the menu leaves it for a moment in a browser, between its close and its button.
    it('takes no focus left on nothing when "Start" leaves with a scope the person changed', async () => {
      live.downloads = [inside('a', Ready), outside('b', Completed)];
      render(<App />);
      await search();
      expect(button('Start matching')).toBeInTheDocument();
      const field = screen.getByRole('searchbox', { name: 'Search downloads' });
      field.blur();

      fireEvent.change(field, { target: { value: 'jpg' } });

      noButton('Start matching');
      expect(document.body).toHaveFocus();
    });

    it('hands the focus to the filter in use when "Start matching" leaves under it', async () => {
      vi.spyOn(api, 'startMany').mockResolvedValue({ count: 1 });
      live.downloads = [inside('a', Ready), outside('b', Ready)];
      const { rerender } = render(<App />);
      await chooseKind('Video');
      button('Start matching').focus();
      await userEvent.keyboard('{Enter}');

      live.downloads = [inside('a', Queued), outside('b', Ready)];
      rerender(<App />);

      noButton('Start matching');
      expect(button(/^All/)).toHaveFocus();
    });
  });

  describe('the chips of the sites (#900)', () => {
    const { Completed, Downloading, Paused, Queued, Ready } = DownloadStatus;
    const of = (host: string, id: string, status: DownloadStatus, more: Partial<Download> = {}) =>
      aDownload({ id, status, url: `https://${host}/${id}`, fileName: `${id}.mkv`, ...more });
    const reddit = (id: string, status: DownloadStatus = Completed, more: Partial<Download> = {}) =>
      of('www.reddit.com', id, status, more);
    const vimeo = (id: string, status: DownloadStatus = Completed, more: Partial<Download> = {}) =>
      of('vimeo.com', id, status, more);
    const row = () => screen.queryByRole('group', { name: 'Filter by site' });
    const chips = () => {
      const group = row();
      return group === null
        ? []
        : within(group)
            .getAllByRole('button')
            .map(({ textContent }) => textContent);
    };
    const chip = (name: RegExp) => within(row()!).getByRole('button', { name });
    const button = (name: string | RegExp) => screen.getByRole('button', { name });
    const rows = () =>
      [...document.querySelectorAll<HTMLElement>('[data-row]')].map(({ dataset }) => dataset.row);
    const said = async (sentence: string, timeout = 1000) => {
      await vi.waitFor(
        () => {
          expect(screen.getByRole('status')).toHaveTextContent(sentence);
        },
        { timeout },
      );
    };
    const search = async (words: string) => {
      await userEvent.click(button(/^Search downloads/));
      await userEvent.keyboard(words);
    };

    it('stand between the filters and the list with two sites, and not with one', () => {
      live.downloads = [reddit('a')];
      const { rerender } = render(<App />);
      expect(row()).toBeNull();

      live.downloads = [reddit('a'), vimeo('b')];
      rerender(<App />);

      const tabs = screen.getByRole('group', { name: 'Filter downloads' });
      const list = screen.getByRole('treegrid', { name: 'Downloads' });
      expect(tabs.compareDocumentPosition(row()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(row()!.compareDocumentPosition(list)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      // Outside the line whose height the list makes up for.
      expect(row()!.closest('.filters-line')).toBeNull();
    });

    it('narrow the list and its tabs with the tab, the kind and the search', async () => {
      live.downloads = [
        reddit('film'),
        reddit('song', Downloading, { kind: FileKind.Audio }),
        vimeo('clip'),
        vimeo('talk', Downloading),
      ];
      render(<App />);

      await userEvent.click(chip(/^Reddit/));
      expect(rows()).toEqual(['download:song', 'download:film']);
      expect(button(/^All/)).toHaveTextContent(/2$/);
      expect(button(/^In progress/)).toHaveTextContent(/1$/);
      expect(chips(), 'No number depends on the chip that is on').toEqual(['Reddit2', 'Vimeo2']);

      await userEvent.click(button(/^In progress/));
      expect(rows()).toEqual(['download:song']);
      await userEvent.click(button(/^All/));

      await search('film');
      expect(rows()).toEqual(['download:film']);
      await userEvent.clear(screen.getByRole('searchbox'));
      await userEvent.click(chip(/^Reddit/));
      await chooseKind('Video');
      expect(chips()).toEqual(['Vimeo2', 'Reddit1']);
    });

    it('put magnets and waiting links under AllDebrid alone', async () => {
      live.magnets = [aMagnet];
      live.downloads = [of('mega.nz', 'a', Ready), reddit('b')];
      render(<App />);

      await userEvent.click(chip(/^AllDebrid/));
      expect(rows()).toEqual(['magnet:m1']);
      await userEvent.click(chip(/^MEGA/));
      expect(rows()).toEqual(['download:a']);
      await userEvent.click(button(/^Completed/));
      expect(row()).toBeNull();
    });

    it('open the list on its first row, and give it back where it was left', async () => {
      live.downloads = [reddit('a'), vimeo('b')];
      render(<App />);
      const area = screen
        .getByRole('treegrid', { name: 'Downloads' })
        .closest('.list-room')!.firstElementChild!;
      area.scrollTop = 500;
      fireEvent.scroll(area);

      await userEvent.click(chip(/^Reddit/));
      expect(area.scrollTop).toBe(0);
      await userEvent.click(chip(/^Reddit/));
      expect(area.scrollTop).toBe(500);
    });

    it('show again the rows they hid with no arrival of theirs', async () => {
      live.downloads = [reddit('a'), vimeo('b')];
      render(<App />);

      await userEvent.click(chip(/^Reddit/));
      await userEvent.click(chip(/^Reddit/));

      expect(document.querySelector('[data-row="download:b"]')).not.toHaveClass('arrives');
    });

    it('fold no empty search at a press, which would move them from under it', async () => {
      live.downloads = [reddit('a', Downloading), vimeo('b')];
      render(<App />);
      await userEvent.click(button('Search downloads'));

      await userEvent.click(chip(/^Reddit/));
      expect(screen.getByRole('searchbox')).toBeInTheDocument();
      expect(chip(/^Reddit/)).toHaveAttribute('aria-pressed', 'true');

      act(() => {
        button('Pause Reddit').focus();
      });
      expect(screen.getByRole('searchbox'), 'Back in its line').toBeInTheDocument();
      act(() => {
        chip(/^Vimeo/).focus();
        document.querySelector<HTMLElement>('[data-row="download:a"]')!.focus();
      });
      expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    });

    it('drop from the selection the rows they hide, and stay drawn beside it', async () => {
      live.downloads = [reddit('a'), vimeo('b')];
      render(<App />);
      await userEvent.click(document.querySelector('[data-row="download:a"]')!);
      await userEvent.keyboard('{Control>}a{/Control}');
      expect(screen.getByText('2 selected')).toBeInTheDocument();

      await userEvent.click(chip(/^Vimeo/));

      expect(screen.getByText('1 selected')).toBeInTheDocument();
    });

    it('say how many rows match once one is on', async () => {
      live.downloads = [reddit('a'), reddit('b'), vimeo('c')];
      render(<App />);

      await userEvent.click(chip(/^Reddit/));

      await said('2 downloads match.');
    });

    describe('one that turns itself off', () => {
      it('does as the tab shows nothing of it, says so, and does not come back', async () => {
        live.downloads = [reddit('a'), vimeo('b', Downloading), of('github.com', 'c', Downloading)];
        render(<App />);
        await userEvent.click(chip(/^Reddit/));

        await userEvent.click(button(/^In progress/));

        expect(rows()).toEqual(['download:c', 'download:b']);
        expect(chips()).toEqual(['Vimeo1', 'GitHub1']);
        await said('Site filter turned off.');
        await userEvent.click(button(/^All/));
        expect(chip(/^Reddit/)).toHaveAttribute('aria-pressed', 'false');
        expect(rows()).toHaveLength(3);
      });

      it('does as the row leaves with one site left, also once the search is emptied', async () => {
        live.downloads = [reddit('film'), vimeo('clip')];
        render(<App />);
        await userEvent.click(chip(/^Reddit/));

        await search('film');
        expect(row()).toBeNull();
        await userEvent.clear(screen.getByRole('searchbox'));

        expect(chip(/^Reddit/)).toHaveAttribute('aria-pressed', 'false');
        expect(rows()).toHaveLength(2);
      });

      it('leaves the list where it is while it shows the same rows', async () => {
        live.downloads = [reddit('a', Downloading), vimeo('b', Downloading)];
        const { rerender } = render(<App />);
        await userEvent.click(button(/^In progress/));
        await userEvent.click(chip(/^Reddit/));
        const area = screen
          .getByRole('treegrid', { name: 'Downloads' })
          .closest('.list-room')!.firstElementChild!;
        area.scrollTop = 500;
        fireEvent.scroll(area);

        live.downloads = [reddit('a', Downloading), vimeo('b')];
        rerender(<App />);

        expect(row()).toBeNull();
        expect(rows()).toEqual(['download:a']);
        expect(area.scrollTop).toBe(500);
      });

      it('gives the list back where it was left once none of its rows is there', async () => {
        live.downloads = [reddit('a', Downloading), vimeo('b', Downloading)];
        const { rerender } = render(<App />);
        await userEvent.click(button(/^In progress/));
        await userEvent.click(chip(/^Reddit/));
        const area = screen
          .getByRole('treegrid', { name: 'Downloads' })
          .closest('.list-room')!.firstElementChild!;
        area.scrollTop = 500;
        fireEvent.scroll(area);

        live.downloads = [reddit('a'), vimeo('b', Downloading)];
        rerender(<App />);

        expect(rows()).toEqual(['download:b']);
        expect(area.scrollTop).toBe(0);
      });

      it('still says how many rows match the kind that turned it off', async () => {
        live.downloads = [
          reddit('a'),
          reddit('b'),
          vimeo('c', Completed, { kind: FileKind.Audio }),
        ];
        render(<App />);
        await userEvent.click(chip(/^Reddit/));
        await said('2 downloads match.');

        await chooseKind('Video');

        expect(row()).toBeNull();
        await said('Site filter turned off.');
        // It waits behind the sentence before it (`HOLD_MS`).
        await said('2 downloads match.', 3000);
      });

      it('says nothing when the person turns it off', async () => {
        live.downloads = [reddit('a'), vimeo('b')];
        render(<App />);
        await userEvent.click(chip(/^Reddit/));
        await said('1 download matches.');

        await userEvent.click(chip(/^Reddit/));
        await new Promise((resolve) => {
          requestAnimationFrame(resolve);
        });

        expect(screen.getByRole('status')).toHaveTextContent('1 download matches.');
      });

      it('makes the buttons that now act on more ignore a press for a moment', async () => {
        const pauseAll = vi.spyOn(api, 'pauseAll').mockResolvedValue({ count: 1 });
        const startReady = vi.spyOn(api, 'startReady').mockResolvedValue([]);
        const now = vi.spyOn(performance, 'now');
        live.downloads = [
          reddit('a', Downloading),
          vimeo('b', Downloading),
          of('github.com', 'd', Ready),
        ];
        const { rerender } = render(<App />);
        await userEvent.click(button(/^In progress/));
        await userEvent.click(chip(/^Reddit/));
        expect(button('Pause Reddit')).toBeInTheDocument();

        const at = performance.now();
        now.mockReturnValue(at);
        live.downloads = [reddit('a'), ...live.downloads.slice(1)];
        rerender(<App />);
        fireEvent.click(button('Pause all'));
        fireEvent.click(button('Start all'));
        expect(pauseAll).not.toHaveBeenCalled();
        expect(startReady).not.toHaveBeenCalled();
        await vi.waitFor(() => {
          expect(button('Pause all')).not.toHaveAttribute('aria-disabled', 'true');
        });

        now.mockReturnValue(at + 500);
        fireEvent.click(button('Pause all'));
        fireEvent.click(button('Start all'));
        expect(pauseAll).toHaveBeenCalledOnce();
        expect(startReady).toHaveBeenCalledOnce();
      });

      it('does so with a kind on too, whose scope is wider than the site had', async () => {
        const pauseMany = vi.spyOn(api, 'pauseMany').mockResolvedValue({ count: 1 });
        const now = vi.spyOn(performance, 'now');
        live.downloads = [reddit('a', Downloading), vimeo('b', Downloading)];
        const { rerender } = render(<App />);
        await chooseKind('Video');
        await userEvent.click(button(/^In progress/));
        await userEvent.click(chip(/^Reddit/));

        now.mockReturnValue(performance.now());
        live.downloads = [reddit('a'), vimeo('b', Downloading)];
        rerender(<App />);
        fireEvent.click(button('Pause matching'));

        expect(pauseMany).not.toHaveBeenCalled();
      });

      it('takes back the question of "Clear", and the next press asks', async () => {
        const removeMany = vi
          .spyOn(api, 'removeMany')
          .mockResolvedValue({ count: 1, unfinished: 0 });
        const clearCompleted = vi.spyOn(api, 'clearCompleted').mockResolvedValue();
        live.downloads = [reddit('a', Downloading), reddit('b'), vimeo('c', Downloading)];
        const { rerender } = render(<App />);
        await userEvent.click(button(/^In progress/));
        await userEvent.click(chip(/^Reddit/));
        const clear = button('Clear Reddit');
        fireEvent.click(clear);
        expect(clear).toHaveAccessibleName('Clear 1 completed from Reddit');

        live.downloads = [reddit('a'), reddit('b'), vimeo('c', Downloading)];
        rerender(<App />);
        expect(clear).toHaveAccessibleName('Clear completed');
        fireEvent.click(clear);

        expect(clear).toHaveAccessibleName('Clear 2 completed');
        expect(removeMany).not.toHaveBeenCalled();
        expect(clearCompleted).not.toHaveBeenCalled();
      });

      it('hands the focus to the filter in use as the row leaves with it', async () => {
        live.downloads = [reddit('a'), vimeo('b')];
        const { rerender } = render(<App />);
        await userEvent.click(chip(/^Reddit/));
        expect(chip(/^Reddit/)).toHaveFocus();

        live.downloads = [vimeo('b')];
        rerender(<App />);

        expect(button(/^All/)).toHaveFocus();
      });

      it('hands it to the bar of the selection while rows are selected', async () => {
        live.downloads = [reddit('a'), vimeo('b')];
        const { rerender } = render(<App />);
        await userEvent.click(document.querySelector('[data-row="download:b"]')!);
        await userEvent.keyboard('{Control>}a{/Control}');
        act(() => {
          chip(/^Vimeo/).focus();
        });

        live.downloads = [vimeo('b')];
        rerender(<App />);

        expect(screen.getByRole('toolbar', { name: 'Selected downloads' })).toContainElement(
          document.activeElement as HTMLElement,
        );
      });
    });

    it('works at once on a button the person changed by turning the chip off', async () => {
      const pauseAll = vi.spyOn(api, 'pauseAll').mockResolvedValue({ count: 2 });
      live.downloads = [reddit('a', Downloading), vimeo('b', Downloading)];
      render(<App />);
      await userEvent.click(chip(/^Reddit/));
      await userEvent.click(chip(/^Reddit/));

      fireEvent.click(button('Pause all'));

      expect(pauseAll).toHaveBeenCalledOnce();
    });

    it('take no focus left on nothing when "Start" leaves with a chip the person pressed', () => {
      live.downloads = [reddit('a'), vimeo('b', Ready)];
      render(<App />);
      act(() => {
        screen.getByRole('textbox', { name: 'Links to download' }).blur();
      });

      fireEvent.click(chip(/^Reddit/));

      expect(screen.queryByRole('button', { name: /^Start/ })).not.toBeInTheDocument();
      expect(document.body).toHaveFocus();
    });

    it('are off after a link added in the window, and on after one that came by itself', async () => {
      vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      live.downloads = [reddit('a'), vimeo('b')];
      const { rerender } = render(<App />);
      await userEvent.click(chip(/^Reddit/));

      live.downloads = [...live.downloads, vimeo('offered', Ready)];
      rerender(<App />);
      expect(chip(/^Reddit/)).toHaveAttribute('aria-pressed', 'true');

      await userEvent.type(
        screen.getByRole('textbox', { name: 'Links to download' }),
        'https://example.com/a.zip{Enter}',
      );
      await vi.waitFor(() => {
        expect(chip(/^Reddit/)).toHaveAttribute('aria-pressed', 'false');
      });
      expect(screen.getByRole('status')).not.toHaveTextContent('Site filter turned off.');
    });

    it('are off once a notification leads to a row they hide, and on for one they show', async () => {
      live.downloads = [reddit('a'), vimeo('b')];
      const asked: unknown[] = [];
      let tell: () => void = () => undefined;
      aShell({
        takeRowAsked: async () => asked.shift() ?? null,
        onRowAsked: (listener) => {
          tell = listener;
          return () => undefined;
        },
      });
      render(<App />);
      await userEvent.click(chip(/^Reddit/));
      const ledTo = async (id: string) => {
        asked.push({ kind: 'download', id });
        tell();
        await vi.waitFor(() => {
          expect(document.activeElement).toHaveAttribute('data-row', `download:${id}`);
        });
      };

      await ledTo('a');
      expect(chip(/^Reddit/)).toHaveAttribute('aria-pressed', 'true');
      await ledTo('b');
      expect(chip(/^Reddit/)).toHaveAttribute('aria-pressed', 'false');
    });

    describe('and the buttons', () => {
      const everyState = (made: typeof vimeo, prefix: string) =>
        [Ready, Downloading, Queued, Completed].map((status) =>
          made(`${prefix}-${status}`, status),
        );

      it('act on the site alone, and name it', async () => {
        const startMany = vi.spyOn(api, 'startMany').mockResolvedValue({ count: 1 });
        const pauseMany = vi.spyOn(api, 'pauseMany').mockResolvedValue({ count: 2 });
        const removeMany = vi
          .spyOn(api, 'removeMany')
          .mockResolvedValue({ count: 1, unfinished: 0 });
        live.downloads = [...everyState(reddit, 'r'), ...everyState(vimeo, 'v')];
        render(<App />);
        await userEvent.click(chip(/^Reddit/));

        for (const word of ['Start Reddit', 'Pause Reddit', 'Clear Reddit']) {
          expect(button(word)).toHaveAttribute('data-tip', word);
        }
        await userEvent.click(button('Start Reddit'));
        expect(startMany).toHaveBeenCalledExactlyOnceWith([`r-${Ready}`]);
        await userEvent.click(button('Pause Reddit'));
        expect(pauseMany).toHaveBeenCalledExactlyOnceWith([`r-${Downloading}`, `r-${Queued}`]);
        await userEvent.click(button('Clear Reddit'));
        await userEvent.click(button('Clear 1 completed from Reddit'));
        expect(removeMany).toHaveBeenCalledExactlyOnceWith([`r-${Completed}`]);
      });

      it('resume the site alone', async () => {
        const resumeMany = vi.spyOn(api, 'resumeMany').mockResolvedValue({ count: 1 });
        live.downloads = [reddit('a', Paused), vimeo('b', Paused)];
        render(<App />);
        await userEvent.click(chip(/^Reddit/));

        await userEvent.click(button('Resume Reddit'));

        expect(resumeMany).toHaveBeenCalledExactlyOnceWith(['a']);
      });

      it('say "matching" with a kind on beside the site, and for "Other"', async () => {
        live.downloads = [reddit('a', Downloading), of('example.com', 'b', Downloading)];
        render(<App />);

        await userEvent.click(chip(/^Other/));
        expect(button('Pause matching')).toBeInTheDocument();
        await userEvent.click(chip(/^Reddit/));
        expect(button('Pause Reddit')).toBeInTheDocument();
        await chooseKind('Video');
        expect(button('Pause matching')).toBeInTheDocument();
      });

      it('leave an album of the site until all of it is completed', async () => {
        const group = 'g1';
        const removeMany = vi
          .spyOn(api, 'removeMany')
          .mockResolvedValue({ count: 2, unfinished: 0 });
        const bunkr = (id: string, status: DownloadStatus) =>
          of('cdn.bunkr.cr', id, status, { group });
        live.groups = [{ id: group, name: 'Holiday' }];
        live.downloads = [bunkr('p1', Completed), bunkr('p2', Downloading), reddit('a')];
        const { rerender } = render(<App />);
        await userEvent.click(chip(/^Bunkr/));
        expect(screen.queryByRole('button', { name: /^Clear/ })).not.toBeInTheDocument();

        live.downloads = [bunkr('p1', Completed), bunkr('p2', Completed), reddit('a')];
        rerender(<App />);
        await userEvent.click(button('Clear Bunkr'));
        await userEvent.click(button('Clear 1 completed from Bunkr'));

        expect(removeMany).toHaveBeenCalledExactlyOnceWith(['p1', 'p2']);
      });
    });
  });

  describe('a group of files (#214)', () => {
    const course: Group = { id: 'g1', name: 'Python course' };
    const file = (id: string, status: DownloadStatus) =>
      aDownload({ id, fileName: `${id}.mp4`, group: 'g1', status });
    const groupRow = () =>
      screen.getByText('Python course').closest<HTMLElement>('[role="row"]') ?? document.body;

    function shellWith(
      openGroupFolder: (id: string) => Promise<unknown>,
      trashDownloads: (ids: readonly string[]) => Promise<unknown> = async () => ({
        removed: 0,
        refused: 0,
      }),
    ) {
      window.scia = {
        trashDownloads,
        apiToken: 'token',
        version: '1.0.0',
        platform: 'win32',
        revealDownload: vi.fn(async (): Promise<unknown> => 'opened'),
        openDownload: vi.fn(async (): Promise<unknown> => 'opened'),
        openGroupFolder,
        chooseDownloadFolder: vi.fn(async () => 'kept'),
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

    it('counts a group once in each filter', () => {
      live.groups = [course];
      live.downloads = [
        file('f1', DownloadStatus.Completed),
        file('f2', DownloadStatus.Downloading),
        file('f3', DownloadStatus.Queued),
        aDownload({ id: 'p1', fileName: 'report.pdf', status: DownloadStatus.Completed }),
      ];

      render(<App />);

      expect(screen.getByRole('button', { name: /^All/ })).toHaveTextContent(/2$/);
      expect(screen.getByRole('button', { name: /^In progress/ })).toHaveTextContent(/1$/);
      expect(screen.getByRole('button', { name: /^Completed/ })).toHaveTextContent(/1$/);
    });

    it('draws the newest entry first, and the files of a group in the order the engine keeps', async () => {
      live.groups = [course];
      live.downloads = [
        file('f1', DownloadStatus.Downloading),
        file('f2', DownloadStatus.Queued),
        aDownload({ id: 'p1', fileName: 'report.pdf' }),
      ];
      render(<App />);

      await userEvent.click(screen.getByRole('button', { name: 'Files' }));

      const titles = screen
        .getAllByRole('row')
        .map((row) => row.querySelector('[data-tip=""]')?.textContent);
      expect(titles).toEqual(['report.pdf', 'Python course', 'f1.mp4', 'f2.mp4']);
    });

    it('keeps a group open across a filter change and a new list from the engine', async () => {
      live.groups = [course];
      live.downloads = [file('f1', DownloadStatus.Downloading), file('f2', DownloadStatus.Queued)];
      const { rerender } = render(<App />);

      await userEvent.click(screen.getByRole('button', { name: 'Files' }));
      await userEvent.click(screen.getByRole('button', { name: /^In progress/ }));
      live.downloads = [file('f1', DownloadStatus.Downloading), file('f2', DownloadStatus.Paused)];
      rerender(<App />);

      expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      expect(screen.getByText('f2.mp4')).toBeInTheDocument();
    });

    // What is open is kept only for the groups on the list: one that left is forgotten, and comes
    // back collapsed, as a group arrives.
    it('forgets that a group was open once it leaves the list', async () => {
      live.groups = [course];
      live.downloads = [file('f1', DownloadStatus.Downloading), file('f2', DownloadStatus.Queued)];
      const { rerender } = render(<App />);
      await userEvent.click(screen.getByRole('button', { name: 'Files' }));

      live.groups = [];
      live.downloads = [];
      rerender(<App />);
      expect(screen.queryByRole('button', { name: 'Files' })).not.toBeInTheDocument();
      live.groups = [course];
      live.downloads = [file('f1', DownloadStatus.Downloading), file('f2', DownloadStatus.Queued)];
      rerender(<App />);

      expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
    });

    it('draws every file of an open group under "In progress", the completed one too', async () => {
      live.groups = [course];
      live.downloads = [
        file('f1', DownloadStatus.Completed),
        file('f2', DownloadStatus.Downloading),
      ];
      render(<App />);
      await userEvent.click(screen.getByRole('button', { name: /^In progress/ }));

      await userEvent.click(screen.getByRole('button', { name: 'Files' }));

      expect(screen.getByText('f1.mp4')).toBeInTheDocument();
      expect(screen.getByText('f2.mp4')).toBeInTheDocument();
    });

    it("pauses every queued and running file of the group in one request at the group's Pause", async () => {
      const pauseMany = vi.spyOn(api, 'pauseMany').mockResolvedValue({ count: 2 });
      const pause = vi.spyOn(api, 'pause');
      live.groups = [course];
      live.downloads = [
        file('f1', DownloadStatus.Downloading),
        file('f2', DownloadStatus.Completed),
        file('f3', DownloadStatus.Queued),
      ];
      render(<App />);

      await userEvent.click(within(groupRow()).getByRole('button', { name: 'Pause' }));

      expect(pauseMany).toHaveBeenCalledExactlyOnceWith(['f1', 'f3']);
      expect(pause).not.toHaveBeenCalled();
    });

    it("resumes and retries the group's files in one request each", async () => {
      const resumeMany = vi.spyOn(api, 'resumeMany').mockResolvedValue({ count: 1 });
      const retryMany = vi.spyOn(api, 'retryMany').mockResolvedValue({ count: 1 });
      live.groups = [course];
      live.downloads = [file('f1', DownloadStatus.Paused), file('f2', DownloadStatus.Failed)];
      render(<App />);

      await userEvent.click(within(groupRow()).getByRole('button', { name: 'Resume' }));
      await userEvent.click(within(groupRow()).getByRole('button', { name: 'Retry 1 failed' }));

      expect(resumeMany).toHaveBeenCalledExactlyOnceWith(['f1']);
      expect(retryMany).toHaveBeenCalledExactlyOnceWith(['f2']);
    });

    it('says in a notice that a request of the group was refused', async () => {
      vi.spyOn(api, 'pauseMany').mockRejectedValue(
        new ApiError(500, ApiErrorCode.InternalError, 'refused'),
      );
      live.groups = [course];
      live.downloads = [file('f1', DownloadStatus.Downloading)];
      render(<App />);

      await userEvent.click(within(groupRow()).getByRole('button', { name: 'Pause' }));

      const notices = await theNotices();
      expect(notices).toHaveTextContent('Scia could not complete the operation.');
    });

    it('removes the whole group in one request at the second press of its Remove, and hands the focus to the filter in use as it leaves', async () => {
      const removeMany = vi.spyOn(api, 'removeMany').mockResolvedValue({ count: 2, unfinished: 1 });
      live.groups = [course];
      live.downloads = [file('f1', DownloadStatus.Completed), file('f2', DownloadStatus.Paused)];
      const { rerender } = render(<App />);
      within(groupRow()).getByRole('button', { name: 'Remove' }).focus();

      await userEvent.keyboard('{Enter}');
      expect(removeMany).not.toHaveBeenCalled();
      await userEvent.keyboard('{Enter}');
      live.groups = [];
      live.downloads = [];
      rerender(<App />);

      expect(removeMany).toHaveBeenCalledExactlyOnceWith(['f1', 'f2']);
      expect(screen.getByRole('button', { name: /^All/ })).toHaveFocus();
    });

    it('hands the focus to the filter in use when a group leaves under no press of its own', () => {
      live.groups = [course];
      live.downloads = [file('f1', DownloadStatus.Completed)];
      const { rerender } = render(<App />);
      within(groupRow()).getByRole('button', { name: 'Remove' }).focus();

      live.groups = [];
      live.downloads = [];
      rerender(<App />);

      expect(screen.getByRole('button', { name: /^All/ })).toHaveFocus();
    });

    it('says what the system refused to move to the trash, and that its row stays', async () => {
      const trashDownloads = vi.fn(async () => ({ removed: 0, refused: 1 }));
      shellWith(async () => undefined, trashDownloads);
      live.groups = [course];
      live.downloads = [file('f1', DownloadStatus.Completed)];
      render(<App />);

      await userEvent.click(within(groupRow()).getByRole('button', { name: 'Move to trash' }));
      await userEvent.click(within(groupRow()).getByRole('button', { name: 'Move 1 to trash' }));

      expect(trashDownloads).toHaveBeenCalledExactlyOnceWith(['f1']);
      expect(await theNotices()).toHaveTextContent(trashRefusedMessage(1));
    });

    it("asks main to open the group's folder by the group's id", async () => {
      const openGroupFolder = vi.fn(async (): Promise<unknown> => 'opened');
      shellWith(openGroupFolder);
      live.groups = [course];
      live.downloads = [file('f1', DownloadStatus.Completed)];
      render(<App />);

      await userEvent.click(within(groupRow()).getByRole('button', { name: 'Open folder' }));

      expect(openGroupFolder).toHaveBeenCalledExactlyOnceWith('g1');
      expect(noticesShown()).toHaveLength(0);
    });

    it('says the folder was not found, not that the engine is silent, when main could not ask', async () => {
      shellWith(async () => {
        throw new Error('Error invoking remote method: the folder is not there');
      });
      live.groups = [course];
      live.downloads = [file('f1', DownloadStatus.Completed)];
      render(<App />);

      await userEvent.click(within(groupRow()).getByRole('button', { name: 'Open folder' }));

      const notices = await theNotices();
      expect(notices).toHaveTextContent('Scia could not find out where the folder is. Try again.');
      expect(notices).not.toHaveTextContent(ENGINE_UNREACHABLE);
    });
  });

  // #335: a press of Start long before is not a reason to move the focus when the row leaves.
  it('leaves a focus on nothing where it is when a row started from the keyboard is cleared later', async () => {
    const ready = aDownload({ status: DownloadStatus.Ready, fileName: 'report.pdf' });
    vi.spyOn(api, 'start').mockResolvedValue({ ...ready, status: DownloadStatus.Queued });
    live.downloads = [ready];
    const { rerender } = render(<App />);
    screen.getByRole('button', { name: 'Start' }).focus();

    await userEvent.keyboard('{Enter}');
    live.downloads = [{ ...ready, status: DownloadStatus.Completed }];
    rerender(<App />);
    act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    live.downloads = [];
    rerender(<App />);

    expect(document.body).toHaveFocus();
  });

  it('starts one ready link from its row', async () => {
    const start = vi
      .spyOn(api, 'start')
      .mockResolvedValue(aDownload({ status: DownloadStatus.Queued }));
    live.downloads = [aDownload({ status: DownloadStatus.Ready })];
    render(<App />);

    await userEvent.click(screen.getByRole('button', { name: 'Start' }));

    expect(start).toHaveBeenCalledExactlyOnceWith('d1');
  });

  it('wears the theme the engine keeps, and the one chosen in Settings as soon as it is kept', async () => {
    vi.spyOn(api, 'settings').mockResolvedValue({ ...settings, theme: 'brick' });
    vi.spyOn(api, 'updateSettings').mockResolvedValue({ ...settings, theme: 'space' });
    render(<App />);
    await vi.waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('brick');
    });

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await choose(await screen.findByRole('combobox', { name: 'Theme' }), 'Space');

    await vi.waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('space');
    });
  });

  it('is written in the font the engine keeps, and in the one chosen in Settings as soon as it is kept (#723)', async () => {
    vi.spyOn(api, 'settings').mockResolvedValue({ ...settings, font: 'system' });
    vi.spyOn(api, 'updateSettings').mockResolvedValue({ ...settings, font: 'ibm-plex-sans' });
    render(<App />);
    await vi.waitFor(() => {
      expect(document.documentElement.dataset.font).toBe('system');
    });

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await choose(await screen.findByRole('combobox', { name: 'Font' }), 'IBM Plex Sans');

    await vi.waitFor(() => {
      expect(document.documentElement.dataset.font).toBe('ibm-plex-sans');
    });
  });

  it('says beside the total speed that a limit is on, as the engine has it', async () => {
    live.downloads = [aDownload({ bytesPerSecond: MIB })];
    vi.spyOn(api, 'settings').mockResolvedValue({ ...settings, speedLimitBytesPerSecond: MIB });

    render(<App />);

    expect(await screen.findByText(/limit\s1\sMB\/s/)).toBeInTheDocument();
  });

  it('asks for no settings before the engine is reached, and shows the limit once it is', async () => {
    live.connection = 'connecting';
    live.downloads = [aDownload({ bytesPerSecond: MIB })];
    const read = vi
      .spyOn(api, 'settings')
      .mockResolvedValue({ ...settings, speedLimitBytesPerSecond: MIB });
    const { rerender } = render(<App />);
    expect(read).not.toHaveBeenCalled();

    live.connection = 'live';
    rerender(<App />);

    expect(await screen.findByText(/limit\s1\sMB\/s/)).toBeInTheDocument();
    expect(read).toHaveBeenCalledOnce();
  });

  it('reads the settings again when the engine comes back, and follows a limit that changed meanwhile', async () => {
    live.downloads = [aDownload({ bytesPerSecond: MIB })];
    const read = vi
      .spyOn(api, 'settings')
      .mockResolvedValueOnce({ ...settings, speedLimitBytesPerSecond: MIB })
      .mockResolvedValueOnce({ ...settings, speedLimitBytesPerSecond: 5 * MIB });
    const { rerender } = render(<App />);
    expect(await screen.findByText(/limit\s1\sMB\/s/)).toBeInTheDocument();

    live.connection = 'offline';
    rerender(<App />);
    live.connection = 'live';
    rerender(<App />);

    expect(await screen.findByText(/limit\s5\sMB\/s/)).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('learns the limit from Settings when its own read of it failed', async () => {
    live.downloads = [aDownload({ bytesPerSecond: MIB })];
    const read = vi
      .spyOn(api, 'settings')
      .mockRejectedValueOnce(new Error('not this time'))
      .mockResolvedValue({ ...settings, speedLimitBytesPerSecond: MIB });
    render(<App />);
    await vi.waitFor(() => {
      expect(read).toHaveBeenCalledOnce();
    });
    expect(screen.queryByText(/limit\s/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));

    expect(await screen.findByText(/limit\s1\sMB\/s/)).toBeInTheDocument();
  });

  it('follows a limit set in Settings, and one taken away', async () => {
    live.downloads = [aDownload({ bytesPerSecond: MIB })];
    vi.spyOn(api, 'updateSettings')
      .mockResolvedValueOnce({ ...settings, speedLimitBytesPerSecond: 5 * MIB })
      .mockResolvedValueOnce(settings);
    render(<App />);
    expect(screen.queryByText(/limit/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const limit = await screen.findByRole('combobox', { name: 'Speed limit' });
    await choose(limit, '5\u00a0MB/s');
    expect(await screen.findByText(/limit\s5\sMB\/s/)).toBeInTheDocument();

    await choose(limit, 'No limit');
    await vi.waitFor(() => {
      expect(screen.queryByText(/limit\s/)).not.toBeInTheDocument();
    });
  });
  describe('one series of asks of the settings, the page and Settings together (#59)', () => {
    function heldRead() {
      let answer: (value: Settings) => void = () => undefined;
      let fail: (error: unknown) => void = () => undefined;
      const read = new Promise<Settings>((resolve, reject) => {
        answer = resolve;
        fail = reject;
      });
      return { read, answer, fail };
    }

    function comeBack(rerender: (ui: React.ReactNode) => void) {
      live.connection = 'offline';
      rerender(<App />);
      live.connection = 'live';
      rerender(<App />);
    }

    it('keeps what Settings changed over the page read asked before it and answered after it', async () => {
      live.downloads = [aDownload({ bytesPerSecond: MIB })];
      const late = heldRead();
      vi.spyOn(api, 'settings').mockReturnValueOnce(late.read).mockResolvedValue(settings);
      vi.spyOn(api, 'updateSettings')
        .mockResolvedValueOnce({ ...settings, theme: 'space' })
        .mockResolvedValueOnce({ ...settings, theme: 'space', speedLimitBytesPerSecond: 5 * MIB });
      render(<App />);
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      await choose(await screen.findByRole('combobox', { name: 'Theme' }), 'Space');
      await choose(screen.getByRole('combobox', { name: 'Speed limit' }), '5\u00a0MB/s');
      expect(await screen.findByText(/limit\s5\sMB\/s/)).toBeInTheDocument();

      await act(async () => {
        late.answer({ ...settings, theme: 'brick', speedLimitBytesPerSecond: MIB });
        await late.read.catch(() => undefined);
      });

      expect(document.documentElement.dataset.theme).toBe('space');
      expect(screen.getByText(/limit\s5\sMB\/s/)).toBeInTheDocument();
    });

    it('keeps the answer of Settings’ opening read when a later page read fails', async () => {
      const opening = heldRead();
      vi.spyOn(api, 'settings')
        .mockResolvedValueOnce(settings)
        .mockReturnValueOnce(opening.read)
        .mockRejectedValueOnce(new Error('not this time'));
      const { rerender } = render(<App />);
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe('black-tie');
      });
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      comeBack(rerender);

      await act(async () => {
        opening.answer({ ...settings, theme: 'brick' });
        await opening.read.catch(() => undefined);
      });

      await vi.waitFor(() => {
        expect(screen.getByRole('combobox', { name: 'Theme' })).toHaveTextContent('Brick');
      });
    });

    it('keeps a change made in Settings when a later page read fails', async () => {
      vi.spyOn(api, 'settings')
        .mockResolvedValueOnce(settings)
        .mockResolvedValueOnce(settings)
        .mockRejectedValueOnce(new Error('not this time'));
      vi.spyOn(api, 'updateSettings').mockResolvedValue({ ...settings, theme: 'space' });
      const { rerender } = render(<App />);
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      const theme = await screen.findByRole('combobox', { name: 'Theme' });
      await choose(theme, 'Space');
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe('space');
      });

      comeBack(rerender);
      await vi.waitFor(() => {
        expect(api.settings).toHaveBeenCalledTimes(3);
      });

      expect(theme).toHaveTextContent('Space');
    });

    it('shows in Settings, while it is open, what the page read when the engine came back', async () => {
      vi.spyOn(api, 'settings')
        .mockResolvedValueOnce(settings)
        .mockResolvedValueOnce(settings)
        .mockResolvedValueOnce({ ...settings, theme: 'brick' });
      const { rerender } = render(<App />);
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      const theme = await screen.findByRole('combobox', { name: 'Theme' });
      await vi.waitFor(() => {
        expect(api.settings).toHaveBeenCalledTimes(2);
      });

      comeBack(rerender);

      await vi.waitFor(() => {
        expect(theme).toHaveTextContent('Brick');
      });
    });

    function aShell() {
      const themeChanged = vi.fn(async () => undefined);
      window.scia = {
        apiToken: 'token',
        version: '1.0.0',
        platform: 'win32',
        revealDownload: vi.fn(async (): Promise<unknown> => 'opened'),
        openDownload: vi.fn(async (): Promise<unknown> => 'opened'),
        openGroupFolder: vi.fn(async (): Promise<unknown> => 'opened'),
        trashDownloads: vi.fn(async () => ({ removed: 0, refused: 0 })),
        chooseDownloadFolder: vi.fn(async () => 'kept'),
        chooseFolderOf: vi.fn(async () => 'kept'),
        chooseFolderForLinks: vi.fn(async (): Promise<unknown> => 'kept'),
        themeChanged,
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
      return themeChanged;
    }

    it('tells main once it learned the settings after reaching the engine, also for the theme the page wears', async () => {
      const themeChanged = aShell();
      document.documentElement.dataset.theme = 'black-tie';
      const { rerender } = render(<App />);

      await vi.waitFor(() => {
        expect(themeChanged).toHaveBeenCalledOnce();
      });

      comeBack(rerender);

      await vi.waitFor(() => {
        expect(themeChanged).toHaveBeenCalledTimes(2);
      });
    });

    it('tells main once when the theme it learned differs from the one the page wears', async () => {
      const themeChanged = aShell();
      document.documentElement.dataset.theme = 'brick';
      render(<App />);

      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe('black-tie');
      });

      expect(themeChanged).toHaveBeenCalledOnce();
    });

    it('tells main nothing more for a change of another setting kept after that', async () => {
      const themeChanged = aShell();
      document.documentElement.dataset.theme = 'black-tie';
      vi.spyOn(api, 'updateSettings').mockResolvedValue({ ...settings, maxConcurrentDownloads: 4 });
      render(<App />);
      await vi.waitFor(() => {
        expect(themeChanged).toHaveBeenCalledOnce();
      });

      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      const field = await screen.findByRole('textbox', { name: 'Simultaneous downloads' });
      await userEvent.type(field, '{ArrowUp}');
      expect(field).toHaveValue('4');

      expect(themeChanged).toHaveBeenCalledOnce();
    });
  });
  describe('magnets', () => {
    const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=films`;
    const magnet: Magnet = {
      id: 'm1',
      name: 'Holiday films',
      status: 'fetching',
      totalBytes: 400,
      downloadedBytes: 100,
      bytesPerSecond: 0,
      failure: null,
      accountMagnet: null,
      createdAt: '2026-11-21T12:00:00.000Z',
    };

    it('sends the magnets of a text pasted on the page to the service, and its links as downloads', async () => {
      const links = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      const magnets = vi.spyOn(api, 'addMagnets').mockResolvedValue([]);
      render(<App />);
      await userEvent.click(screen.getByRole('button', { name: /^All/ }));

      await userEvent.paste(`https://example.com/a.zip and ${MAGNET}`);

      await vi.waitFor(() => {
        expect(magnets).toHaveBeenCalledExactlyOnceWith([MAGNET]);
      });
      expect(links).toHaveBeenCalledExactlyOnceWith(['https://example.com/a.zip']);
    });

    // A magnet goes nowhere without a service: the field names magnets only while one is connected,
    // as the page last learned it (#150).
    it("names magnets in the field's placeholder only while a service is connected", async () => {
      const integrations = vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(true)]);
      render(<App />);
      const field = screen.getByRole('textbox', { name: 'Links to download' });
      await vi.waitFor(() => {
        expect(field).toHaveAttribute('placeholder', 'Paste links or magnets');
      });
      expect(screen.getByText(/^Paste a link or a magnet above/)).toBeVisible();

      integrations.mockResolvedValue([alldebrid(false)]);
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      await userEvent.click(
        within(await screen.findByRole('dialog', { name: 'Settings' })).getByRole('button', {
          name: 'Close dialog',
        }),
      );
      await vi.waitFor(() => {
        expect(field).toHaveAttribute('placeholder', 'Paste one or more links');
      });
      expect(screen.getByText(/^Paste a link above/)).toBeVisible();
    });

    it('says only links in the placeholder while no service is connected', async () => {
      render(<App />);
      await vi.waitFor(() => {
        expect(api.integrations).toHaveBeenCalled();
      });

      expect(screen.getByRole('textbox', { name: 'Links to download' })).toHaveAttribute(
        'placeholder',
        'Paste one or more links',
      );
    });

    it('counts on its button what the field sends: files, or links with a magnet among them', async () => {
      render(<App />);
      const field = screen.getByRole('textbox', { name: 'Links to download' });
      await userEvent.click(field);

      await userEvent.paste('https://example.com/a.zip https://example.com/b.zip');
      expect(screen.getByRole('button', { name: 'Download 2 files' })).toBeInTheDocument();
      await userEvent.paste(` ${MAGNET}`);
      expect(screen.getByRole('button', { name: 'Download 3 links' })).toBeInTheDocument();

      await userEvent.clear(field);
      await userEvent.paste(
        Array.from({ length: 1000 }, (_, n) => `https://example.com/${String(n)}.zip`).join(' '),
      );
      expect(screen.getByRole('button', { name: 'Download 1,000 files' })).toBeInTheDocument();
    });

    it('sends a magnet typed in the field, and asks the engine for no download', async () => {
      const links = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      const magnets = vi.spyOn(api, 'addMagnets').mockResolvedValue([]);
      render(<App />);
      const field = screen.getByRole('textbox', { name: 'Links to download' });

      await userEvent.click(field);
      await userEvent.paste(MAGNET);
      await userEvent.click(screen.getByRole('button', { name: 'Download' }));

      expect(magnets).toHaveBeenCalledExactlyOnceWith([MAGNET]);
      expect(links).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(field).toHaveValue('');
      });
    });

    it('lists the magnets the service is fetching above the downloads, not among the completed', async () => {
      live.magnets = [magnet];
      live.downloads = [aDownload({ status: DownloadStatus.Completed })];
      render(<App />);

      const rows = screen.getAllByRole('row');
      expect(within(rows[0] ?? document.body).getByText('Holiday films')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));
      expect(screen.queryByText('Holiday films')).not.toBeInTheDocument();
    });

    it('lists the newest magnet first, as the downloads below it', () => {
      live.magnets = [
        magnet,
        { ...magnet, id: 'm2', name: 'Concert', createdAt: '2026-11-21T12:05:00.000Z' },
      ];
      render(<App />);

      const rows = screen.getAllByRole('row');
      expect(within(rows[0] ?? document.body).getByText('Concert')).toBeInTheDocument();
      expect(within(rows[1] ?? document.body).getByText('Holiday films')).toBeInTheDocument();
    });

    it('stops waiting for a magnet at its Remove, and tries one that failed again at its Retry', async () => {
      live.magnets = [{ ...magnet, status: 'failed', failure: 'MAGNET_FAILED' }];
      const remove = vi.spyOn(api, 'removeMagnet').mockResolvedValue();
      const retry = vi.spyOn(api, 'retryMagnet').mockResolvedValue(magnet);
      render(<App />);

      await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await userEvent.click(screen.getByRole('button', { name: 'Remove' }));

      expect(retry).toHaveBeenCalledExactlyOnceWith('m1');
      expect(remove).toHaveBeenCalledExactlyOnceWith('m1');
    });

    it('takes the half of the field the engine took, and keeps only the half it refused', async () => {
      vi.spyOn(api, 'addDownloads').mockRejectedValue(new TypeError('Failed to fetch'));
      const magnets = vi.spyOn(api, 'addMagnets').mockResolvedValue([]);
      render(<App />);
      const field = screen.getByRole('textbox', { name: 'Links to download' });

      await userEvent.click(field);
      await userEvent.paste(`https://example.com/a.zip ${MAGNET}`);
      await userEvent.click(screen.getByRole('button', { name: 'Download 2 links' }));

      await vi.waitFor(() => {
        expect(field).toHaveValue('https://example.com/a.zip');
      });
      expect(magnets).toHaveBeenCalledExactlyOnceWith([MAGNET]);
      expect(await theNotices()).toHaveTextContent(ENGINE_UNREACHABLE);
    });

    it('keeps the whole field when nothing of it was taken', async () => {
      vi.spyOn(api, 'addDownloads').mockRejectedValue(new TypeError('Failed to fetch'));
      vi.spyOn(api, 'addMagnets').mockRejectedValue(new TypeError('Failed to fetch'));
      render(<App />);
      const field = screen.getByRole('textbox', { name: 'Links to download' });
      const typed = `https://example.com/a.zip ${MAGNET}`;

      await userEvent.click(field);
      await userEvent.paste(typed);
      await userEvent.click(screen.getByRole('button', { name: 'Download 2 links' }));

      await vi.waitFor(() => {
        expect(noticesShown()[0]).toHaveTextContent(ENGINE_UNREACHABLE);
      });
      expect(field).toHaveValue(typed);
    });

    it('counts a magnet the service is fetching among the downloads in progress', () => {
      live.magnets = [magnet];
      render(<App />);

      expect(screen.getByRole('button', { name: /^In progress/ })).toHaveTextContent(/1$/);
      expect(screen.getByRole('button', { name: /^Completed/ })).toHaveTextContent(/0$/);
    });

    it("says in a magnet's words that one changed before its Retry or Remove reached the engine", async () => {
      live.magnets = [{ ...magnet, status: 'failed', failure: 'MAGNET_FAILED' }];
      vi.spyOn(api, 'retryMagnet').mockRejectedValue(
        new ApiError(409, ApiErrorCode.Conflict, 'not failed'),
      );
      vi.spyOn(api, 'removeMagnet').mockRejectedValue(
        new ApiError(404, ApiErrorCode.NotFound, 'no magnet'),
      );
      render(<App />);

      await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await userEvent.click(screen.getByRole('button', { name: 'Remove' }));

      const notices = await theNotices();
      await vi.waitFor(() => {
        expect(notices).toHaveTextContent('This magnet is no longer in the list.');
      });
      expect(notices).toHaveTextContent('This magnet is already being sent again.');
    });
  });

  describe('files dropped on the window (#597)', () => {
    const notices = () =>
      noticesShown()
        .map((notice) => notice.textContent)
        .join(' ');

    it('are sent one a request, whatever the case of their ending, and are kept from the browser', async () => {
      const add = vi.spyOn(api, 'addTorrent').mockResolvedValue(aMagnet);
      render(<App />);
      await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));

      const drop = dropped(new File(['one'], 'a.torrent'), new File(['two'], 'B.TORRENT'));

      expect(drop.defaultPrevented).toBe(true);
      await vi.waitFor(() => {
        expect(add).toHaveBeenCalledTimes(2);
      });
      const sent = await Promise.all(add.mock.calls.map(([file]) => file.text()));
      expect(sent).toEqual(['one', 'two']);
      // What was added is in sight.
      await vi.waitFor(() => {
        expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
      });
      expect(notices()).toBe('');
    });

    // A drag the page takes over a field is one the field does not get.
    it('are let over the page, and left to the field with the link dragged with them', () => {
      render(<App />);
      const isTaken = (target: HTMLElement, ...types: string[]) => {
        const over = createEvent.dragOver(target, { dataTransfer: { types } });
        fireEvent(target, over);
        return over.defaultPrevented;
      };
      const field = screen.getByRole('textbox', { name: 'Links to download' });

      expect(isTaken(field, 'Files')).toBe(true);
      expect(isTaken(document.body, 'text/uri-list', 'Files')).toBe(true);
      expect(isTaken(field, 'text/uri-list', 'Files')).toBe(false);
      expect(isTaken(field, 'text/uri-list')).toBe(false);
    });

    // An image dragged from a page of the web is a file and its address at once.
    it('are not looked at when a link is dragged with them, unless one is a .torrent file', async () => {
      const add = vi.spyOn(api, 'addTorrent').mockResolvedValue(aMagnet);
      render(<App />);
      const withItsLink = (file: File) => {
        const drop = createEvent.drop(document.body, {
          dataTransfer: {
            types: ['text/uri-list', 'Files'],
            files: [file],
            getData: () => 'https://example.com/photo.jpg',
          },
        });
        fireEvent(document.body, drop);
        return drop;
      };

      expect(withItsLink(new File(['x'], 'photo.jpg')).defaultPrevented).toBe(false);
      expect(withItsLink(new File(['x'], 'film.torrent')).defaultPrevented).toBe(true);

      await vi.waitFor(() => {
        expect(add).toHaveBeenCalledOnce();
      });
      expect(notices()).toBe('');
    });

    it('that Scia does not take are each said, and stop none of the others', async () => {
      const add = vi
        .spyOn(api, 'addTorrent')
        .mockRejectedValueOnce(new ApiError(422, ApiErrorCode.NotATorrent, 'no'))
        .mockResolvedValue(aMagnet);
      const large = new File(['x'], 'large.torrent');
      vi.spyOn(large, 'size', 'get').mockReturnValue(TORRENT_MOST_BYTES + 1);
      render(<App />);

      dropped(
        new File(['x'], 'photo.jpg'),
        new File(['x'], 'renamed.torrent'),
        large,
        new File(['x'], 'film.torrent'),
      );

      await vi.waitFor(() => {
        expect(notices()).toContain('2 of the 4 files are not .torrent files.');
      });
      expect(notices()).toContain(
        '1 of the 4 files is larger than 10.0\u00a0MB, the most Scia takes.',
      );
      expect(add).toHaveBeenCalledTimes(2);
    });

    it('are asked for no more once the engine does not answer, which is said', async () => {
      const add = vi.spyOn(api, 'addTorrent').mockRejectedValue(new Error('no answer'));
      render(<App />);

      dropped(new File(['x'], 'a.torrent'), new File(['x'], 'b.torrent'));

      await vi.waitFor(() => {
        expect(notices()).toContain('Scia’s engine is not responding.');
      });
      expect(add).toHaveBeenCalledOnce();
    });

    it('leave a text dragged from elsewhere to the browser', () => {
      render(<App />);

      expect(fireEvent.drop(document.body, { dataTransfer: { types: ['text/plain'] } })).toBe(true);
    });
  });

  describe('links that open into several files (#181)', () => {
    const bundle: Bundle = {
      id: 'b1',
      name: 'Holiday films',
      status: 'choosing',
      failure: null,
      files: [
        { name: 'Day 1.mkv', size: 1024 },
        { name: 'Day 2.mkv', size: 2048 },
      ],
      unavailable: 0,
      leftOut: 0,
      createdAt: '2026-11-23T12:00:00.000Z',
    };

    it('lists such a link above the magnets and the downloads, newest first, not among the completed, and counts it in progress', async () => {
      live.bundles = [
        bundle,
        { ...bundle, id: 'b2', name: 'Concert', createdAt: '2026-11-23T12:05:00.000Z' },
      ];
      live.magnets = [
        {
          id: 'm1',
          name: 'A magnet',
          status: 'fetching',
          totalBytes: null,
          downloadedBytes: 0,
          bytesPerSecond: 0,
          failure: null,
          accountMagnet: null,
          createdAt: '2026-11-23T12:10:00.000Z',
        },
      ];
      render(<App />);

      const rows = screen.getAllByRole('row');
      expect(within(rows[0] ?? document.body).getByText('Concert')).toBeInTheDocument();
      expect(within(rows[1] ?? document.body).getByText('Holiday films')).toBeInTheDocument();
      expect(within(rows[2] ?? document.body).getByText('A magnet')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^In progress/ })).toHaveTextContent(/3$/);
      await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));
      expect(screen.queryByText('Holiday films')).not.toBeInTheDocument();
    });

    it('starts the files left ticked at Download, and the engine is told which', async () => {
      live.bundles = [bundle];
      const start = vi.spyOn(api, 'startBundle').mockResolvedValue([]);
      render(<App />);

      await userEvent.click(screen.getByRole('checkbox', { name: /Day 1\.mkv/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Download 1 file' }));

      expect(start).toHaveBeenCalledExactlyOnceWith('b1', [1]);
    });

    it('sends the choice once while it is on its way, and says nothing of a start that worked', async () => {
      live.bundles = [bundle];
      let answer: (downloads: Download[]) => void = () => undefined;
      const start = vi.spyOn(api, 'startBundle').mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      const { rerender } = render(<App />);
      const download = screen.getByRole('button', { name: 'Download 2 files' });

      await userEvent.click(download);
      await userEvent.click(screen.getByRole('checkbox', { name: /Day 2\.mkv/ }));
      await userEvent.click(download);
      answer([]);
      // Taken: the row waits for the next list to leave, and is still held.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await userEvent.click(download);
      live.bundles = [];
      rerender(<App />);

      expect(start).toHaveBeenCalledExactlyOnceWith('b1', [0, 1]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(noticesShown()).toHaveLength(0);
    });

    it('gives the row back with a notice when the start is refused', async () => {
      live.bundles = [bundle];
      vi.spyOn(api, 'startBundle').mockRejectedValue(
        new ApiError(409, ApiErrorCode.Conflict, 'not waiting'),
      );
      render(<App />);

      await userEvent.click(screen.getByRole('button', { name: 'Download 2 files' }));

      await theNotices();
      await vi.waitFor(() => {
        expect(screen.getByRole('button', { name: 'Download 2 files' })).not.toHaveAttribute(
          'aria-disabled',
        );
      });
    });

    it('hands the focus to the row in its place when a copied folder leaves under its Start, another link still ready', async () => {
      const folder = aDownload({
        id: 'f1',
        url: 'https://1fichier.com/dir/Holiday',
        fileName: 'Holiday',
        kind: FileKind.Other,
        status: DownloadStatus.Ready,
      });
      const report = aDownload({ id: 'r1', fileName: 'report.pdf', status: DownloadStatus.Ready });
      vi.spyOn(api, 'start').mockResolvedValue({ ...folder, status: DownloadStatus.Queued });
      live.downloads = [folder, report];
      const { rerender } = render(<App />);
      const row =
        screen.getByText('1fichier.com/dir/Holiday').closest<HTMLElement>('[role="row"]') ??
        document.body;
      within(row).getByRole('button', { name: 'Start' }).focus();

      await userEvent.keyboard('{Enter}');
      live.downloads = [report];
      live.bundles = [{ ...bundle, id: 'b9', name: 'Holiday', status: 'opening', files: [] }];
      rerender(<App />);

      expect(screen.getByRole('row', { name: /^report\.pdf/ })).toHaveFocus();
    });

    it('hands the focus to the filter in use when the row leaves under Download', async () => {
      live.bundles = [bundle];
      vi.spyOn(api, 'startBundle').mockResolvedValue([]);
      const { rerender } = render(<App />);
      screen.getByRole('button', { name: 'Download 2 files' }).focus();

      await userEvent.keyboard('{Enter}');
      live.bundles = [];
      rerender(<App />);

      expect(screen.getByRole('button', { name: /^All/ })).toHaveFocus();
    });

    it('hands the focus to the filter in use when the row leaves under its Remove', async () => {
      live.bundles = [bundle];
      vi.spyOn(api, 'removeBundle').mockResolvedValue(undefined);
      const { rerender } = render(<App />);
      screen.getByRole('button', { name: 'Remove' }).focus();

      await userEvent.keyboard('{Enter}');
      live.bundles = [];
      rerender(<App />);

      expect(screen.getByRole('button', { name: /^All/ })).toHaveFocus();
    });

    it('keeps a focus that went elsewhere between the press and the row leaving', async () => {
      live.bundles = [bundle];
      vi.spyOn(api, 'removeBundle').mockResolvedValue(undefined);
      const { rerender } = render(<App />);
      screen.getByRole('button', { name: 'Remove' }).focus();

      await userEvent.keyboard('{Enter}');
      const field = screen.getByRole('textbox', { name: 'Links to download' });
      field.focus();
      live.bundles = [];
      rerender(<App />);

      expect(field).toHaveFocus();
    });

    describe('keeps a focus that was not on the row that leaves', () => {
      // An album read in the background (#259), a link that opens into one file: both leave by
      // themselves, and so do the rows here.
      const album = aDownload({ id: 'a1', fileName: 'Album', status: DownloadStatus.Downloading });
      const other = aDownload({
        id: 'o1',
        fileName: 'other.iso',
        status: DownloadStatus.Downloading,
      });

      it('keeps it in the field', () => {
        live.downloads = [album];
        live.bundles = [bundle];
        const { rerender } = render(<App />);
        const field = screen.getByRole('textbox', { name: 'Links to download' });
        field.focus();

        live.downloads = [];
        live.bundles = [];
        rerender(<App />);

        expect(field).toHaveFocus();
      });

      it("keeps it on another row's button", () => {
        live.downloads = [album, other];
        live.bundles = [bundle];
        const { rerender } = render(<App />);
        const cancel = within(
          screen.getByText('other.iso').closest<HTMLElement>('[role="row"]') ?? document.body,
        ).getByRole('button', { name: 'Cancel and delete' });
        cancel.focus();

        live.downloads = [other];
        live.bundles = [];
        rerender(<App />);

        expect(cancel).toHaveFocus();
      });

      it('leaves a focus that was on nothing where it is', () => {
        live.downloads = [album, other];
        live.bundles = [bundle];
        const { rerender } = render(<App />);
        screen.getByRole('textbox', { name: 'Links to download' }).blur();

        live.downloads = [other];
        live.bundles = [];
        rerender(<App />);

        expect(document.body).toHaveFocus();
      });
    });

    it('asks again at Retry and forgets it at Remove, and says in its words that it moved on meanwhile', async () => {
      live.bundles = [{ ...bundle, status: 'failed', failure: 'BUNDLE_EMPTY', files: [] }];
      const retry = vi
        .spyOn(api, 'retryBundle')
        .mockRejectedValue(new ApiError(409, ApiErrorCode.Conflict, 'not failed'));
      const remove = vi
        .spyOn(api, 'removeBundle')
        .mockRejectedValue(new ApiError(404, ApiErrorCode.NotFound, 'none'));
      render(<App />);

      await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await userEvent.click(screen.getByRole('button', { name: 'Remove' }));

      expect(retry).toHaveBeenCalledExactlyOnceWith('b1');
      expect(remove).toHaveBeenCalledExactlyOnceWith('b1');
      const notices = await theNotices();
      await vi.waitFor(() => {
        expect(notices).toHaveTextContent('This link is no longer in the list.');
      });
      expect(notices).toHaveTextContent('This link is already being opened again.');
    });
  });

  describe('the page of the AllDebrid account (#592)', () => {
    beforeEach(() => {
      vi.spyOn(api, 'accountMagnets').mockResolvedValue([]);
      vi.spyOn(api, 'integrationLeft').mockResolvedValue({
        account: { name: 'ada', premium: true, premiumUntil: null },
        limits: [],
      });
    });
    const toList = () => screen.queryByRole('button', { name: 'Back to downloads' });

    it('says there too that everything is paused (#648)', async () => {
      live.connectedServices = ['alldebrid'];
      vi.mocked(api.integrations).mockResolvedValue([alldebrid(true)]);
      live.paused = true;
      render(<App />);

      await userEvent.click(await screen.findByRole('button', { name: 'AllDebrid' }));

      expect(toList()).toBeInTheDocument();
      expect(screen.getByRole('banner')).toHaveTextContent('Paused');
    });
    const toPage = () => screen.queryByRole('button', { name: 'AllDebrid' });
    const page = () => screen.queryByRole('region', { name: 'AllDebrid' });
    const list = () => screen.getByRole('treegrid', { name: 'Downloads' });
    // Out of sight and out of reach, laid out all the same: what `styles.css` does of `inert`.
    const isCovered = () => list().closest('[inert]') !== null;
    async function openPage(): Promise<HTMLElement> {
      vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(true)]);
      live.downloads = [aDownload({ id: 'd1' }), aDownload({ id: 'd2', fileName: 'song.mp3' })];
      render(<App />);
      const button = await screen.findByRole('button', { name: 'AllDebrid' });
      await userEvent.click(button);
      expect(page()).toBeInTheDocument();
      return button;
    }

    it('offers it only while AllDebrid is connected, the list shown first', async () => {
      vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(true)]);
      render(<App />);

      expect(await screen.findByRole('button', { name: 'AllDebrid' })).toBeInTheDocument();
      expect(page()).not.toBeInTheDocument();
      expect(api.accountMagnets).not.toHaveBeenCalled();
    });

    it('offers nothing while AllDebrid is not connected', async () => {
      render(<App />);

      await vi.waitFor(() => {
        expect(api.integrations).toHaveBeenCalled();
      });
      expect(toPage()).not.toBeInTheDocument();
    });

    it('takes the place of the list, which stays as it was, and gives it back at its button or at Escape', async () => {
      const button = await openPage();

      expect(isCovered()).toBe(true);
      expect(screen.getByRole('heading', { level: 1, name: 'AllDebrid' })).toHaveFocus();
      expect(button).toHaveAccessibleName('Back to downloads');
      // The field is above both.
      expect(screen.getByLabelText('Links to download').closest('[inert]')).toBeNull();
      const before = list();
      await userEvent.keyboard('{Escape}');

      expect(page()).not.toBeInTheDocument();
      expect(isCovered()).toBe(false);
      expect(list()).toBe(before);
      expect(button).toHaveAccessibleName('AllDebrid');
      expect(button).toHaveFocus();
      await userEvent.click(button);
      await userEvent.click(button);
      expect(page()).not.toBeInTheDocument();
      expect(button).toHaveFocus();
    });

    it('leaves the focus where it is in the page when the app is drawn again, in StrictMode too', async () => {
      vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(true)]);
      const { rerender } = render(<App />, { wrapper: StrictMode });
      await userEvent.click(await screen.findByRole('button', { name: 'AllDebrid' }));
      const heading = screen.getByRole('heading', { level: 1, name: 'AllDebrid' });
      expect(heading).toHaveFocus();

      live.downloads = [aDownload({ id: 'd1' })];
      rerender(<App />);

      expect(heading).toHaveFocus();
    });

    // A code confirmed once Settings closed connects AllDebrid with nobody in Settings (#146): the
    // engine's events say it, and the page asks again.
    it('learns again whether AllDebrid is connected when the engine says its services changed', async () => {
      const integrations = vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(false)]);
      const { rerender } = render(<App />);
      await vi.waitFor(() => {
        expect(integrations).toHaveBeenCalledOnce();
      });
      rerender(<App />);
      expect(integrations).toHaveBeenCalledOnce();

      integrations.mockResolvedValue([alldebrid(true)]);
      live.connectedServices = ['alldebrid'];
      rerender(<App />);

      await vi.waitFor(() => {
        expect(toPage()).toBeInTheDocument();
      });
      expect(integrations).toHaveBeenCalledTimes(2);
    });

    it('learns again whether AllDebrid is connected when Settings closes, and brings the list back when it is not', async () => {
      const integrations = vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(false)]);
      render(<App />);
      await vi.waitFor(() => {
        expect(integrations).toHaveBeenCalled();
      });

      integrations.mockResolvedValue([alldebrid(true)]);
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      await userEvent.click(
        within(await screen.findByRole('dialog', { name: 'Settings' })).getByRole('button', {
          name: 'Close dialog',
        }),
      );
      await userEvent.click(await screen.findByRole('button', { name: 'AllDebrid' }));
      expect(page()).toBeInTheDocument();

      integrations.mockResolvedValue([alldebrid(false)]);
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      await userEvent.click(
        within(await screen.findByRole('dialog', { name: 'Settings' })).getByRole('button', {
          name: 'Close dialog',
        }),
      );
      await vi.waitFor(() => {
        expect(toList()).not.toBeInTheDocument();
      });
      expect(toPage()).not.toBeInTheDocument();
      expect(page()).not.toBeInTheDocument();

      // Connected again: the list is shown, as at first.
      integrations.mockResolvedValue([alldebrid(true)]);
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      await userEvent.click(
        within(await screen.findByRole('dialog', { name: 'Settings' })).getByRole('button', {
          name: 'Close dialog',
        }),
      );
      await vi.waitFor(() => {
        expect(toPage()).toBeInTheDocument();
      });
      expect(page()).not.toBeInTheDocument();
    });

    it('goes to the page once, and back once, however long Enter is held', async () => {
      vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(true)]);
      render(<App />);
      const button = await screen.findByRole('button', { name: 'AllDebrid' });

      button.focus();
      await userEvent.keyboard('{Enter>4/}');
      expect(page()).toBeInTheDocument();

      button.focus();
      await userEvent.keyboard('{Enter>4/}');
      expect(page()).not.toBeInTheDocument();
      expect(button).toHaveFocus();
    });

    it('gives the list back at Ctrl+F, the search open and focused', async () => {
      await openPage();

      await userEvent.keyboard('{Control>}f{/Control}');

      expect(page()).not.toBeInTheDocument();
      expect(screen.getByRole('searchbox', { name: 'Search downloads' })).toHaveFocus();
    });

    it('gives the list back at an add that lands, the focus on the button of the page', async () => {
      const button = await openPage();
      const add = vi.spyOn(api, 'addDownloads').mockRejectedValue(new Error('no answer'));
      await userEvent.paste('https://example.com/a.zip');
      await vi.waitFor(() => {
        expect(add).toHaveBeenCalledOnce();
      });
      expect(page()).toBeInTheDocument();

      add.mockResolvedValue([]);
      await userEvent.paste('https://example.com/a.zip');

      await vi.waitFor(() => {
        expect(page()).not.toBeInTheDocument();
      });
      expect(button).toHaveFocus();
    });

    it('gives the list back at a .torrent file taken, and stays for one that is not (#597)', async () => {
      await openPage();
      const add = vi.spyOn(api, 'addTorrent').mockResolvedValue(aMagnet);
      dropped(new File(['x'], 'notes.txt'));
      expect(await theNotices()).toHaveTextContent('This file is not a .torrent file.');
      expect(page()).toBeInTheDocument();

      dropped(new File(['x'], 'film.torrent'));

      await vi.waitFor(() => {
        expect(page()).not.toBeInTheDocument();
      });
      expect(add).toHaveBeenCalledOnce();
    });

    it('leaves the focus in the field when what was typed there lands', async () => {
      await openPage();
      vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      const field = screen.getByLabelText('Links to download');

      await userEvent.type(field, 'https://example.com/a.zip{Enter}');

      await vi.waitFor(() => {
        expect(page()).not.toBeInTheDocument();
      });
      expect(field).toHaveFocus();
    });

    describe('Show, on a magnet in the list', () => {
      const magnet = {
        id: 7,
        name: 'Holiday films',
        stage: 'ready' as const,
        totalBytes: 24 * MIB,
        downloadedBytes: 24 * MIB,
        bytesPerSecond: 0,
        addedAt: null,
      };
      const rowOf = (key: string) => document.querySelector(`[data-row="${key}"]`);
      async function pageWith(...downloads: Download[]) {
        vi.spyOn(api, 'accountMagnets').mockResolvedValue([magnet]);
        vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(true)]);
        live.downloads = downloads;
        render(<App />);
        return {
          show: async () => {
            await userEvent.click(await screen.findByRole('button', { name: 'AllDebrid' }));
            await userEvent.click(
              await screen.findByRole('button', { name: 'Show Holiday films' }),
            );
          },
        };
      }

      it('leads to its row, focused', async () => {
        const { show } = await pageWith(
          aDownload({ id: 'd1', accountMagnet: 7 }),
          aDownload({ id: 'd2' }),
        );

        await show();

        expect(page()).not.toBeInTheDocument();
        expect(rowOf('download:d1')).toHaveFocus();
      });

      it('leaves the filter and the search that show the row, and lifts those that hide it', async () => {
        const { show } = await pageWith(
          aDownload({ id: 'd1', fileName: 'beach.mkv', accountMagnet: 7 }),
          aDownload({ id: 'd2', fileName: 'song.mp3' }),
        );
        const search = async (text: string) => {
          await userEvent.keyboard('{Control>}f{/Control}');
          const field = screen.getByRole('searchbox', { name: 'Search downloads' });
          await userEvent.clear(field);
          await userEvent.type(field, text);
        };

        await search('beach');
        await show();
        expect(rowOf('download:d1')).toHaveFocus();
        expect(rowOf('download:d2')).not.toBeInTheDocument();

        await search('song');
        expect(rowOf('download:d1')).not.toBeInTheDocument();
        await show();
        expect(rowOf('download:d1')).toHaveFocus();
        expect(rowOf('download:d2')).toBeInTheDocument();
      });
    });

    it('asks the account again when Settings closes, also after a refused key', async () => {
      vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(true)]);
      const asked = vi
        .spyOn(api, 'accountMagnets')
        .mockRejectedValue(new ApiError(422, ApiErrorCode.KeyRefused, 'refused'));
      render(<App />);
      await userEvent.click(await screen.findByRole('button', { name: 'AllDebrid' }));
      await vi.waitFor(() => {
        expect(asked).toHaveBeenCalledTimes(1);
      });

      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      await userEvent.click(
        within(await screen.findByRole('dialog', { name: 'Settings' })).getByRole('button', {
          name: 'Close dialog',
        }),
      );

      await vi.waitFor(() => {
        expect(asked).toHaveBeenCalledTimes(2);
      });
    });

    it('keeps what the last ask learned, not an older answer that came after it', async () => {
      let late: (integrations: ReturnType<typeof alldebrid>[]) => void = () => undefined;
      const integrations = vi.spyOn(api, 'integrations').mockReturnValueOnce(
        new Promise((resolve) => {
          late = resolve;
        }),
      );
      render(<App />);
      await vi.waitFor(() => {
        expect(integrations).toHaveBeenCalledOnce();
      });

      // Disconnected in Settings while the first ask was on its way.
      integrations.mockResolvedValue([alldebrid(false)]);
      await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
      await userEvent.click(
        within(await screen.findByRole('dialog', { name: 'Settings' })).getByRole('button', {
          name: 'Close dialog',
        }),
      );
      // Asked by Settings as it opened, and by the page once it closed.
      await vi.waitFor(() => {
        expect(integrations.mock.calls.length).toBeGreaterThanOrEqual(3);
      });
      await act(async () => {
        late([alldebrid(true)]);
        await Promise.resolve();
      });

      expect(toPage()).not.toBeInTheDocument();
    });
  });

  describe('the rows selected (#411)', () => {
    it('starts with no row selected, and again after a reload: nothing of it is kept', () => {
      live.groups = [{ id: 'g1', name: 'Python course' }];
      live.downloads = [
        aDownload({ id: 'f1', fileName: 'one.mp4', group: 'g1' }),
        aDownload({ id: 'f2', fileName: 'two.mp4', group: 'g1' }),
        aDownload({ id: 'p1', fileName: 'report.pdf' }),
      ];
      const selectedRows = () =>
        screen
          .getAllByRole('row')
          .map((row) => [row.dataset.row, row.getAttribute('aria-selected')]);
      const { unmount } = render(<App />);
      expect(selectedRows()).toEqual([
        ['download:p1', 'false'],
        ['group:g1', 'false'],
      ]);

      unmount();
      render(<App />);

      expect(selectedRows()).toEqual([
        ['download:p1', 'false'],
        ['group:g1', 'false'],
      ]);
    });

    const rowOf = (key: string) => {
      const row = document.querySelector<HTMLElement>(`[data-row="${key}"]`);
      if (row === null) throw new Error(`no row ${key}`);
      return row;
    };
    const press = (target: Element, keys: Record<string, boolean | number> = {}) => {
      fireEvent.pointerDown(target, { button: 0, buttons: 1, ...keys });
      fireEvent.pointerUp(target, { button: 0 });
    };
    const selectedRows = () =>
      [...document.querySelectorAll<HTMLElement>('[aria-selected="true"]')].map(
        (row) => row.dataset.row,
      );
    // While anything at all is selected, every tile at rest shows its empty box, not its icon.
    const anythingSelected = () =>
      [...document.querySelectorAll('[data-tile]')].some(
        (tile) => tile.querySelector('svg') === null,
      );

    it('lets go of a selected row that leaves the list, which comes back not selected', () => {
      const report = aDownload({ id: 'p1', fileName: 'report.pdf' });
      const film = aDownload({ id: 'p2', fileName: 'film.mkv' });
      live.downloads = [report, film];
      const { rerender } = render(<App />);
      press(rowOf('download:p1'));
      expect(selectedRows()).toEqual(['download:p1']);

      live.downloads = [film];
      rerender(<App />);
      expect(anythingSelected()).toBe(false);

      live.downloads = [report, film];
      rerender(<App />);
      expect(selectedRows()).toEqual([]);
      expect(anythingSelected()).toBe(false);
    });

    it('lets go of a selected download that completes under "In progress"', async () => {
      const film = aDownload({
        id: 'p1',
        fileName: 'film.mkv',
        status: DownloadStatus.Downloading,
      });
      live.downloads = [film, aDownload({ id: 'p2', fileName: 'other.mkv' })];
      const { rerender } = render(<App />);
      await userEvent.click(screen.getByRole('button', { name: /^In progress/ }));
      press(rowOf('download:p1'));
      expect(selectedRows()).toEqual(['download:p1']);

      live.downloads = [
        { ...film, status: DownloadStatus.Completed },
        aDownload({ id: 'p2', fileName: 'other.mkv' }),
      ];
      rerender(<App />);
      expect(anythingSelected()).toBe(false);
      await userEvent.click(screen.getByRole('button', { name: /^All/ }));

      expect(selectedRows()).toEqual([]);
    });

    it('keeps the selected files of a group that closes', async () => {
      live.groups = [{ id: 'g1', name: 'Python course' }];
      live.downloads = [
        aDownload({ id: 'f1', fileName: 'one.mp4', group: 'g1' }),
        aDownload({ id: 'f2', fileName: 'two.mp4', group: 'g1' }),
      ];
      render(<App />);
      await userEvent.click(screen.getByRole('button', { name: 'Files' }));
      press(rowOf('download:f1'));
      press(rowOf('download:f2'), { ctrlKey: true });

      await userEvent.click(screen.getByRole('button', { name: 'Files' }));

      expect(selectedRows()).toEqual(['group:g1']);
    });

    it('selects none at a press on the area the list scrolls in, but not on its scroll bar', () => {
      live.downloads = [aDownload({ id: 'p1', fileName: 'report.pdf' })];
      render(<App />);
      const room = screen.getByRole('treegrid').closest('.list-room');
      const area = room?.firstElementChild;
      if (!(room instanceof HTMLElement && area instanceof HTMLElement))
        throw new Error('no area the list scrolls in');
      press(rowOf('download:p1'));

      // Its scroll bar lies beside what scrolls, in the same room.
      press(room);
      press(area, { button: 2, buttons: 2 });
      expect(selectedRows()).toEqual(['download:p1']);
      press(area);
      expect(selectedRows()).toEqual([]);
    });

    describe('the bar of actions', () => {
      const bar = () => screen.queryByRole('toolbar', { name: 'Selected downloads' });
      const filters = () => screen.queryByRole('group', { name: 'Filter downloads' });

      it('takes the place of the filters, "Start all" and "Clear completed" while any row is selected', () => {
        live.downloads = [
          aDownload({ id: 'r1', fileName: 'ready.zip', status: DownloadStatus.Ready }),
          aDownload({ id: 'c1', fileName: 'done.zip', status: DownloadStatus.Completed }),
        ];
        render(<App />);
        expect(bar()).not.toBeInTheDocument();
        const place = filters()?.parentElement;

        press(rowOf('download:c1'));

        expect(bar()).toBeInTheDocument();
        expect(place).toContainElement(bar());
        expect(filters()).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Start all' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Clear completed' })).not.toBeInTheDocument();
        expect(within(bar()!).getByText('1 selected')).toBeInTheDocument();
      });

      it('selects every failed row at one press, to retry or remove together (#682)', async () => {
        const retryMany = vi.spyOn(api, 'retryMany').mockResolvedValue({ count: 2 });
        const failed = (id: string) =>
          aDownload({ id, fileName: `${id}.zip`, status: DownloadStatus.Failed });
        live.downloads = [failed('p1'), aDownload({ id: 'p2', fileName: 'two.zip' }), failed('p3')];
        render(<App />);

        await userEvent.click(screen.getByRole('button', { name: 'Select 2 failed' }));

        expect(selectedRows()).toHaveLength(2);
        const retry = within(bar()!).getByRole('button', { name: 'Retry' });
        expect(retry).toHaveFocus();
        await userEvent.click(retry);
        expect([...(retryMany.mock.calls[0]?.[0] ?? [])].sort()).toEqual(['p1', 'p3']);
      });

      it('selects the failed files of a closed group, magnets and links alike', async () => {
        const answer = { count: 1 };
        const retryMany = vi.spyOn(api, 'retryMany').mockResolvedValue(answer);
        const retryMagnets = vi.spyOn(api, 'retryMagnets').mockResolvedValue(answer);
        const retryBundles = vi.spyOn(api, 'retryBundles').mockResolvedValue(answer);
        live.groups = [{ id: 'g1', name: 'Python course' }];
        live.downloads = [
          aDownload({ id: 'f1', group: 'g1', status: DownloadStatus.Failed }),
          aDownload({ id: 'f2', group: 'g1', status: DownloadStatus.Paused }),
        ];
        live.magnets = [
          { ...aMagnet, status: 'failed', failure: 'MAGNET_FAILED' },
          { ...aMagnet, id: 'm2' },
        ];
        live.bundles = [
          {
            ...{
              id: 'b1',
              name: 'Holiday films',
              status: 'choosing',
              failure: null,
              files: [
                { name: 'Day 1.mkv', size: 1024 },
                { name: 'Day 2.mkv', size: 2048 },
              ],
              unavailable: 0,
              leftOut: 0,
              createdAt: '2026-11-23T12:00:00.000Z',
            },
            id: 'b1',
            status: 'failed',
          },
        ];
        render(<App />);

        const offer = screen.getByRole('button', { name: 'Select 3 failed' });
        offer.focus();
        // Held: it opens the bar, and never presses the Retry that takes the focus.
        await userEvent.keyboard('{Enter>4/}');
        const retry = within(bar()!).getByRole('button', { name: 'Retry' });
        expect(retry).toHaveFocus();
        expect(retryMany).not.toHaveBeenCalled();
        await userEvent.click(retry);

        expect(retryMany).toHaveBeenCalledExactlyOnceWith(['f1']);
        expect(retryMagnets).toHaveBeenCalledExactlyOnceWith(['m1']);
        expect(retryBundles).toHaveBeenCalledExactlyOnceWith(['b1']);
      });

      it('offers to select what failed only where several failed rows are shown', async () => {
        const offer = () => screen.queryByRole('button', { name: /^Select \d+ failed$/ });
        const failed = (id: string) =>
          aDownload({ id, fileName: `${id}.zip`, status: DownloadStatus.Failed });
        live.downloads = [failed('p1')];
        const { rerender } = render(<App />);
        expect(offer()).not.toBeInTheDocument();

        live.downloads = [failed('p1'), failed('p2')];
        rerender(<App />);
        expect(offer()).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));
        expect(offer()).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: /^All/ }));
        offer()!.focus();

        live.downloads = [failed('p1')];
        rerender(<App />);
        expect(offer()).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^All/ })).toHaveFocus();
      });

      it('counts what Remove would throw away from the list as the engine last said it', async () => {
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'one.zip', status: DownloadStatus.Downloading }),
          aDownload({ id: 'p2', fileName: 'two.zip', status: DownloadStatus.Completed }),
        ];
        const { rerender } = render(<App />);
        press(rowOf('download:p1'));
        press(rowOf('download:p2'), { ctrlKey: true });
        expect(within(bar()!).getByRole('button', { name: 'Pause 1' })).toBeInTheDocument();

        live.downloads = [
          aDownload({ id: 'p1', fileName: 'one.zip', status: DownloadStatus.Paused }),
          aDownload({ id: 'p2', fileName: 'two.zip', status: DownloadStatus.Completed }),
        ];
        rerender(<App />);
        expect(within(bar()!).getByRole('button', { name: 'Resume 1' })).toBeInTheDocument();
        await userEvent.click(within(bar()!).getByRole('button', { name: 'Remove' }));

        expect(
          within(bar()!).getByRole('button', { name: 'Delete 1 unfinished' }),
        ).toBeInTheDocument();
      });

      it('gives the filters back at "Select none", with the focus on the filter in use', async () => {
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'report.pdf', status: DownloadStatus.Downloading }),
        ];
        render(<App />);
        await userEvent.click(screen.getByRole('button', { name: /^In progress/ }));
        press(rowOf('download:p1'));

        await userEvent.click(within(bar()!).getByRole('button', { name: 'Select none' }));

        expect(bar()).not.toBeInTheDocument();
        expect(selectedRows()).toEqual([]);
        expect(screen.getByRole('button', { name: /^In progress/ })).toHaveFocus();
      });

      it('gives the filters back at Escape in the bar, with the focus on the filter in use', async () => {
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'report.pdf', status: DownloadStatus.Downloading }),
        ];
        render(<App />);
        await userEvent.click(screen.getByRole('button', { name: /^In progress/ }));
        press(rowOf('download:p1'));
        within(bar()!).getByRole('button', { name: 'Pause' }).focus();

        await userEvent.keyboard('{Escape}');

        expect(bar()).not.toBeInTheDocument();
        expect(selectedRows()).toEqual([]);
        expect(screen.getByRole('button', { name: /^In progress/ })).toHaveFocus();
      });

      it('hands the focus to the filter in use when its Remove empties the selection', async () => {
        const report = aDownload({ id: 'p1', fileName: 'report.pdf' });
        const film = aDownload({ id: 'p2', fileName: 'film.mkv' });
        const other = aDownload({ id: 'p3', fileName: 'other.mkv' });
        live.downloads = [report, film, other];
        const { rerender } = render(<App />);
        press(rowOf('download:p1'));
        press(rowOf('download:p2'), { ctrlKey: true });
        const remove = within(bar()!).getByRole('button', { name: 'Remove' });
        await userEvent.click(remove);
        await userEvent.click(remove);

        live.downloads = [other];
        rerender(<App />);

        expect(bar()).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^All/ })).toHaveFocus();
      });

      it('keeps a focus that went elsewhere when the bar leaves', async () => {
        live.downloads = [aDownload({ id: 'p1', fileName: 'report.pdf' })];
        const { rerender } = render(<App />);
        press(rowOf('download:p1'));
        within(bar()!).getByRole('button', { name: 'Pause' }).focus();
        const field = screen.getByRole('textbox', { name: 'Links to download' });
        await userEvent.click(field);

        live.downloads = [];
        rerender(<App />);

        expect(bar()).not.toBeInTheDocument();
        expect(field).toHaveFocus();
      });

      it('hands the focus of a selected row that leaves to the row in its place, while the bar stays', () => {
        const report = aDownload({ id: 'p1', fileName: 'report.pdf' });
        const film = aDownload({ id: 'p2', fileName: 'film.mkv' });
        const other = aDownload({ id: 'p3', fileName: 'other.mkv' });
        live.downloads = [report, film, other];
        const { rerender } = render(<App />);
        press(rowOf('download:p1'));
        press(rowOf('download:p2'), { ctrlKey: true });
        rowOf('download:p2').focus();

        live.downloads = [report, other];
        rerender(<App />);

        expect(within(bar()!).getByText('1 selected')).toBeInTheDocument();
        // Newest first: p3, then p1 slid up into the place p2 left.
        expect(rowOf('download:p1')).toHaveFocus();
      });
    });

    describe('the keys of the selection', () => {
      const bar = () => screen.queryByRole('toolbar', { name: 'Selected downloads' });
      const twoSelected = () => {
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'report.pdf', status: DownloadStatus.Downloading }),
          aDownload({ id: 'p2', fileName: 'film.mkv', status: DownloadStatus.Completed }),
        ];
        render(<App />);
        press(rowOf('download:p1'));
        press(rowOf('download:p2'), { ctrlKey: true });
        act(() => {
          rowOf('download:p2').focus();
        });
      };

      it("moves the focus to the bar's Remove at Delete in the list, asking once however long it is held", async () => {
        const removeMany = vi.spyOn(api, 'removeMany');
        twoSelected();

        await userEvent.keyboard('{Delete>5/}');

        const asking = within(bar()!).getByRole('button', { name: 'Delete 1 unfinished' });
        expect(asking).toHaveFocus();
        expect(removeMany).not.toHaveBeenCalled();
        expect(selectedRows()).toEqual(['download:p2', 'download:p1']);
      });

      it("makes the bar's Remove ask at Delete in the bar", async () => {
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'report.pdf', status: DownloadStatus.Completed }),
          aDownload({ id: 'p2', fileName: 'film.mkv', status: DownloadStatus.Completed }),
        ];
        render(<App />);
        press(rowOf('download:p1'));
        press(rowOf('download:p2'), { ctrlKey: true });
        act(() => {
          within(bar()!).getByRole('button', { name: 'Select none' }).focus();
        });

        await userEvent.keyboard('{Delete}');

        expect(within(bar()!).getByRole('button', { name: 'Remove 2' })).toHaveFocus();
      });

      it('selects none at Escape in the list', async () => {
        twoSelected();

        await userEvent.keyboard('{Escape}');

        expect(selectedRows()).toEqual([]);
        expect(bar()).not.toBeInTheDocument();
      });

      it("selects the field's text at Ctrl+A in the add bar, and no row", async () => {
        live.downloads = [aDownload({ id: 'p1', fileName: 'report.pdf' })];
        render(<App />);
        const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Links to download' });
        await userEvent.type(field, 'https://example.com/a.zip');

        await userEvent.keyboard('{Control>}a{/Control}');

        expect(field.selectionStart).toBe(0);
        expect(field.selectionEnd).toBe(field.value.length);
        expect(selectedRows()).toEqual([]);
      });

      it("goes back from the account's page at Escape in it, the selection kept", async () => {
        vi.spyOn(api, 'accountMagnets').mockResolvedValue([]);
        vi.spyOn(api, 'integrations').mockResolvedValue([alldebrid(true)]);
        twoSelected();
        await userEvent.click(await screen.findByRole('button', { name: 'AllDebrid' }));
        expect(screen.getByRole('region', { name: 'AllDebrid' })).toBeInTheDocument();

        await userEvent.keyboard('{Escape}');

        expect(screen.queryByRole('region', { name: 'AllDebrid' })).not.toBeInTheDocument();
        expect(selectedRows()).toEqual(['download:p2', 'download:p1']);
      });

      it('still adds the links pasted with the focus in the list', async () => {
        const add = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
        twoSelected();

        await userEvent.paste('https://example.com/a.zip');

        await vi.waitFor(() => {
          expect(add).toHaveBeenCalledExactlyOnceWith(['https://example.com/a.zip']);
        });
        expect(selectedRows()).toEqual(['download:p2', 'download:p1']);
      });
    });

    it('sends nothing to the engine for selecting', async () => {
      live.groups = [{ id: 'g1', name: 'Python course' }];
      live.downloads = [
        aDownload({ id: 'f1', fileName: 'one.mp4', group: 'g1' }),
        aDownload({ id: 'f2', fileName: 'two.mp4', group: 'g1' }),
        aDownload({ id: 'p1', fileName: 'report.pdf', status: DownloadStatus.Completed }),
        aDownload({ id: 'p2', fileName: 'film.mkv', status: DownloadStatus.Paused }),
      ];
      render(<App />);
      await vi.waitFor(() => {
        expect(api.integrations).toHaveBeenCalled();
        expect(api.settings).toHaveBeenCalled();
      });
      const fetching = vi.spyOn(globalThis, 'fetch');
      // Every call of the page's API, each spied on as a plain function: their union of types is
      // too wide for TypeScript to spell out (TS2590).
      const calls = api as unknown as Record<string, () => unknown>;
      const asks = Object.keys(calls).map((name) => vi.spyOn(calls, name));
      for (const ask of asks) ask.mockClear();

      press(rowOf('download:p1'));
      press(rowOf('download:p2'), { ctrlKey: true });
      press(rowOf('group:g1'), { shiftKey: true });
      press(rowOf('download:p2').querySelector('[data-tile]')!);
      press(screen.getByRole('treegrid'));

      expect(fetching).not.toHaveBeenCalled();
      for (const ask of asks) expect(ask).not.toHaveBeenCalled();
    });

    describe('what the bar does, and what the status region says', () => {
      // A debounce is read on a clock the spec alone moves; a press of userEvent waits on one that
      // moves by itself too (Testing Library's own wait is on a timer Vitest's clock holds).
      const exactClock = () => {
        vi.useFakeTimers();
      };
      const user = () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        return userEvent;
      };
      afterEach(() => {
        vi.useRealTimers();
      });
      const status = () => screen.getByRole('status');
      const bar = () => screen.getByRole('toolbar', { name: 'Selected downloads' });
      const later = (ms: number) => {
        act(() => {
          vi.advanceTimersByTime(ms);
        });
      };
      // Every answer given is taken in: the presses' promises settle in a few turns.
      const settled = () =>
        act(async () => {
          for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
        });
      const deferred = <T,>() => {
        let resolve: (value: T) => void = () => undefined;
        const promise = new Promise<T>((done) => {
          resolve = done;
        });
        return { promise, resolve };
      };
      const shiftDown = () => {
        fireEvent.keyDown(document.activeElement ?? document.body, {
          key: 'ArrowDown',
          shiftKey: true,
        });
      };

      it('keeps the region in the page before it says anything', () => {
        render(<App />);

        expect(status()).toBeEmptyDOMElement();
      });

      it('says the count once, half a second after the last of a run of Shift+↓', () => {
        exactClock();
        live.downloads = ['p1', 'p2', 'p3', 'p4'].map((id) =>
          aDownload({ id, fileName: `${id}.zip` }),
        );
        render(<App />);
        // Newest first: p4 is drawn at the top.
        act(() => {
          rowOf('download:p4').focus();
        });

        shiftDown();
        later(400);
        shiftDown();
        later(400);
        shiftDown();
        later(499);
        expect(status()).toBeEmptyDOMElement();

        later(1);
        expect(status()).toHaveTextContent(/^4 selected$/);
      });

      it('says "None selected" at Escape, and nothing at a press that selected none of nothing', () => {
        exactClock();
        live.downloads = [aDownload({ id: 'p1', fileName: 'report.pdf' })];
        render(<App />);
        press(screen.getByRole('treegrid'));
        later(1000);
        expect(status()).toBeEmptyDOMElement();

        press(rowOf('download:p1'));
        later(500);
        expect(status()).toHaveTextContent(/^1 selected$/);
        fireEvent.keyDown(rowOf('download:p1'), { key: 'Escape' });
        later(500);

        expect(status()).toHaveTextContent(/^None selected$/);
      });

      it('pauses in one request what can be paused, keeps the selection and says what the engine paused', async () => {
        const typing = user();
        const pauseMany = vi.spyOn(api, 'pauseMany').mockResolvedValue({ count: 2 });
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'one.zip', status: DownloadStatus.Downloading }),
          aDownload({ id: 'p2', fileName: 'two.zip', status: DownloadStatus.Queued }),
          aDownload({ id: 'p3', fileName: 'three.zip', status: DownloadStatus.Downloading }),
          aDownload({ id: 'p4', fileName: 'four.zip', status: DownloadStatus.Completed }),
        ];
        render(<App />);
        press(rowOf('download:p4'));
        press(rowOf('download:p1'), { shiftKey: true });

        await typing.click(within(bar()).getByRole('button', { name: 'Pause 3' }));

        expect(pauseMany).toHaveBeenCalledOnce();
        expect([...(pauseMany.mock.calls[0]?.[0] ?? [])].sort()).toEqual(['p1', 'p2', 'p3']);
        // From the answer: one moved on meanwhile.
        await settled();
        expect(status()).toHaveTextContent(/^Paused 2 downloads\.$/);
        expect(selectedRows()).toHaveLength(4);
        // "4 selected", still waiting as the answer came, is not said after it.
        later(1000);
        expect(status()).toHaveTextContent(/^Paused 2 downloads\.$/);
      });

      it('starts the ready rows in one request, and says so', async () => {
        const typing = user();
        const startMany = vi.spyOn(api, 'startMany').mockResolvedValue({ count: 2 });
        live.downloads = [
          aDownload({ id: 'r1', fileName: 'one.zip', status: DownloadStatus.Ready }),
          aDownload({ id: 'r2', fileName: 'two.zip', status: DownloadStatus.Ready }),
        ];
        render(<App />);
        press(rowOf('download:r2'));
        press(rowOf('download:r1'), { shiftKey: true });

        await typing.click(within(bar()).getByRole('button', { name: 'Start' }));

        expect(startMany).toHaveBeenCalledOnce();
        expect([...(startMany.mock.calls[0]?.[0] ?? [])].sort()).toEqual(['r1', 'r2']);
        await settled();
        expect(status()).toHaveTextContent(/^Started 2 downloads\.$/);
      });

      it('starts the queued rows now in one request, and says what went back to the queue (#492)', async () => {
        const typing = user();
        const startNowMany = vi
          .spyOn(api, 'startNowMany')
          .mockResolvedValue({ count: 1, sentBack: ['other'] });
        live.downloads = [
          aDownload({ id: 'q1', fileName: 'one.zip', status: DownloadStatus.Queued }),
          aDownload({ id: 'q2', fileName: 'two.zip', status: DownloadStatus.Queued }),
        ];
        render(<App />);
        press(rowOf('download:q2'));
        press(rowOf('download:q1'), { shiftKey: true });

        await typing.click(within(bar()).getByRole('button', { name: 'More actions' }));
        await typing.click(await screen.findByRole('menuitem', { name: 'Start now' }));

        expect(startNowMany).toHaveBeenCalledOnce();
        expect([...(startNowMany.mock.calls[0]?.[0] ?? [])].sort()).toEqual(['q1', 'q2']);
        await settled();
        expect(status()).toHaveTextContent(/^Started 1 download\. 1 went back to the queue\.$/);
      });

      it('counts on the bar no more queued rows than "Downloads at once" lets start (#492)', async () => {
        const typing = user();
        vi.spyOn(api, 'settings').mockResolvedValue({ ...settings, maxConcurrentDownloads: 1 });
        live.downloads = [
          aDownload({ id: 'q1', fileName: 'one.zip', status: DownloadStatus.Queued }),
          aDownload({ id: 'q2', fileName: 'two.zip', status: DownloadStatus.Queued }),
        ];
        render(<App />);
        await settled();
        press(rowOf('download:q2'));
        press(rowOf('download:q1'), { shiftKey: true });

        await typing.click(within(bar()).getByRole('button', { name: 'More actions' }));
        expect(await screen.findByRole('menuitem', { name: 'Start 1 now' })).toBeInTheDocument();
      });

      it('starts a queued row now at its own button, and names what went back to the queue (#492)', async () => {
        const typing = user();
        const startNow = vi
          .spyOn(api, 'startNow')
          .mockResolvedValue({ count: 1, sentBack: ['r1'] });
        live.downloads = [
          aDownload({ id: 'r1', fileName: 'running.zip', status: DownloadStatus.Downloading }),
          aDownload({ id: 'q1', fileName: 'queued.zip', status: DownloadStatus.Queued }),
        ];
        render(<App />);

        await typing.click(within(rowOf('download:q1')).getByRole('button', { name: 'Start now' }));

        expect(startNow).toHaveBeenCalledExactlyOnceWith('q1');
        await settled();
        expect(status()).toHaveTextContent(
          /^Started queued\.zip\. running\.zip went back to the queue\.$/,
        );
      });

      it("says nothing at a row's Start now that sent nothing back, and a notice when refused (#492)", async () => {
        const typing = user();
        vi.spyOn(api, 'startNow')
          .mockResolvedValueOnce({ count: 1, sentBack: [] })
          .mockRejectedValueOnce(new ApiError(409, ApiErrorCode.Conflict, 'moved on'));
        live.downloads = [
          aDownload({ id: 'q1', fileName: 'queued.zip', status: DownloadStatus.Queued }),
        ];
        render(<App />);
        const startNow = () =>
          within(rowOf('download:q1')).getByRole('button', { name: 'Start now' });

        await typing.click(startNow());
        await settled();
        expect(status()).toBeEmptyDOMElement();

        await typing.click(startNow());
        await theNotices();
      });

      it('retries each kind in one request of its own, and says one sentence of them all', async () => {
        const typing = user();
        const retryMany = vi.spyOn(api, 'retryMany').mockResolvedValue({ count: 2 });
        const retryMagnets = vi.spyOn(api, 'retryMagnets').mockResolvedValue({ count: 1 });
        const retryBundles = vi.spyOn(api, 'retryBundles');
        live.magnets = [
          {
            id: 'm1',
            name: 'Holiday films',
            status: 'failed',
            totalBytes: 400,
            downloadedBytes: 100,
            bytesPerSecond: 0,
            failure: 'MAGNET_FAILED',
            accountMagnet: null,
            createdAt: '2026-11-21T12:00:00.000Z',
          },
        ];
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'one.zip', status: DownloadStatus.Failed }),
          aDownload({ id: 'p2', fileName: 'two.zip', status: DownloadStatus.Failed }),
        ];
        render(<App />);
        press(rowOf('magnet:m1'));
        press(rowOf('download:p1'), { shiftKey: true });

        await typing.click(within(bar()).getByRole('button', { name: 'Retry' }));

        expect(retryMany).toHaveBeenCalledOnce();
        expect([...(retryMany.mock.calls[0]?.[0] ?? [])].sort()).toEqual(['p1', 'p2']);
        expect(retryMagnets).toHaveBeenCalledExactlyOnceWith(['m1']);
        expect(retryBundles).not.toHaveBeenCalled();
        await settled();
        expect(status()).toHaveTextContent(/^Retrying 3 downloads\.$/);
      });

      it('says a removal of several kinds once every answer is in, and nothing as the rows leave', async () => {
        const downloadsRemoved = deferred<{ count: number; unfinished: number }>();
        const magnetsRemoved = deferred<{ count: number }>();
        vi.spyOn(api, 'removeMany').mockReturnValue(downloadsRemoved.promise);
        vi.spyOn(api, 'removeMagnets').mockReturnValue(magnetsRemoved.promise);
        live.magnets = [
          {
            id: 'm1',
            name: 'Holiday films',
            status: 'fetching',
            totalBytes: 400,
            downloadedBytes: 100,
            bytesPerSecond: 0,
            failure: null,
            accountMagnet: null,
            createdAt: '2026-11-21T12:00:00.000Z',
          },
        ];
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'one.zip', status: DownloadStatus.Downloading }),
          aDownload({ id: 'p2', fileName: 'two.zip', status: DownloadStatus.Completed }),
        ];
        const typing = user();
        const { rerender } = render(<App />);
        press(rowOf('magnet:m1'));
        press(rowOf('download:p1'), { shiftKey: true });
        later(500);
        expect(status()).toHaveTextContent(/^3 selected$/);
        const remove = within(bar()).getByRole('button', { name: 'Remove' });
        await typing.click(remove);
        await typing.click(remove);

        downloadsRemoved.resolve({ count: 2, unfinished: 1 });
        await settled();
        expect(status()).toHaveTextContent(/^3 selected$/);
        magnetsRemoved.resolve({ count: 1 });
        await settled();
        expect(status()).toHaveTextContent(/^Removed 3 from the list, 1 unfinished deleted\.$/);

        live.magnets = [];
        live.downloads = [];
        rerender(<App />);
        later(1000);

        expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
        expect(status()).toHaveTextContent(/^Removed 3 from the list, 1 unfinished deleted\.$/);
      });

      it('says nothing new when the engine acted on none', async () => {
        const typing = user();
        vi.spyOn(api, 'pauseMany').mockResolvedValue({ count: 1 });
        vi.spyOn(api, 'resumeMany').mockResolvedValue({ count: 0 });
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'one.zip', status: DownloadStatus.Downloading }),
          aDownload({ id: 'p2', fileName: 'two.zip', status: DownloadStatus.Paused }),
        ];
        render(<App />);
        press(rowOf('download:p2'));
        press(rowOf('download:p1'), { shiftKey: true });
        await typing.click(within(bar()).getByRole('button', { name: 'Pause 1' }));
        await settled();
        expect(status()).toHaveTextContent(/^Paused 1 download\.$/);

        await typing.click(within(bar()).getByRole('button', { name: 'Resume 1' }));
        await settled();

        expect(api.resumeMany).toHaveBeenCalledExactlyOnceWith(['p2']);
        expect(status()).toHaveTextContent(/^Paused 1 download\.$/);
      });

      it('tells a refused request in a notice, and says what the others did', async () => {
        const typing = user();
        vi.spyOn(api, 'retryMany').mockRejectedValue(
          new ApiError(500, ApiErrorCode.InternalError, 'broken'),
        );
        vi.spyOn(api, 'retryMagnets').mockResolvedValue({ count: 1 });
        live.magnets = [
          {
            id: 'm1',
            name: 'Holiday films',
            status: 'failed',
            totalBytes: 400,
            downloadedBytes: 100,
            bytesPerSecond: 0,
            failure: 'MAGNET_FAILED',
            accountMagnet: null,
            createdAt: '2026-11-21T12:00:00.000Z',
          },
        ];
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'one.zip', status: DownloadStatus.Failed }),
        ];
        render(<App />);
        press(rowOf('magnet:m1'));
        press(rowOf('download:p1'), { shiftKey: true });

        await typing.click(within(bar()).getByRole('button', { name: 'Retry' }));
        await settled();

        const notices = await theNotices();
        expect(notices).toBeInTheDocument();
        expect(status()).toHaveTextContent(/^Retrying 1 download\.$/);
      });

      it('pauses the 100,000 files of a group selected with Ctrl+A in one request', async () => {
        const typing = user();
        const pauseMany = vi.spyOn(api, 'pauseMany').mockResolvedValue({ count: 100_000 });
        live.groups = [{ id: 'g1', name: 'Archive' }];
        live.downloads = Array.from({ length: 100_000 }, (_, index) =>
          aDownload({ id: `f${String(index)}`, fileName: `${String(index)}.bin`, group: 'g1' }),
        );
        render(<App />);
        act(() => {
          rowOf('group:g1').focus();
        });
        fireEvent.keyDown(rowOf('group:g1'), { key: 'a', ctrlKey: true });

        await typing.click(within(bar()).getByRole('button', { name: 'Pause' }));

        expect(pauseMany).toHaveBeenCalledOnce();
        expect(pauseMany.mock.calls[0]?.[0]).toHaveLength(100_000);
        await settled();
        expect(status()).toHaveTextContent(`Paused ${formatCount(100_000)} downloads.`);
      }, 60_000);

      const copyOn = (target: Element) => {
        const setData = vi.fn();
        fireEvent(target, createEvent.copy(target, { clipboardData: { setData } }));
        return setData;
      };

      it('says how many names a copy in the list put on the clipboard', () => {
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'report.pdf' }),
          aDownload({ id: 'p2', fileName: 'film.mkv' }),
        ];
        render(<App />);
        press(rowOf('download:p1'));
        press(rowOf('download:p2'), { shiftKey: true });

        copyOn(rowOf('download:p1'));

        expect(status()).toHaveTextContent(/^Copied 2 names\.$/);
      });

      // A region whose text is set to what it already says changes nothing, and says nothing.
      it('says the same sentence again at a second copy of the same rows', async () => {
        live.downloads = [
          aDownload({ id: 'p1', fileName: 'report.pdf' }),
          aDownload({ id: 'p2', fileName: 'film.mkv' }),
        ];
        render(<App />);
        press(rowOf('download:p1'));
        press(rowOf('download:p2'), { shiftKey: true });
        copyOn(rowOf('download:p1'));
        const changes: MutationRecord[] = [];
        const watching = new MutationObserver((records) => changes.push(...records));
        watching.observe(status(), { childList: true, subtree: true, characterData: true });

        copyOn(rowOf('download:p1'));
        await settled();
        watching.disconnect();

        expect(changes.length, 'Changes of the region at the second copy').toBeGreaterThan(0);
        expect(status()).toHaveTextContent(/^Copied 2 names\.$/);
      });

      it("copies the selected rows' names from the bar too, a group selected whole by its name", () => {
        live.groups = [{ id: 'g1', name: 'Python course' }];
        live.downloads = [
          aDownload({ id: 'f1', fileName: 'one.mp4', group: 'g1' }),
          aDownload({ id: 'f2', fileName: 'two.mp4', group: 'g1' }),
          aDownload({ id: 'p1', fileName: 'report.pdf' }),
        ];
        render(<App />);
        press(rowOf('download:p1'));
        press(rowOf('group:g1'), { shiftKey: true });
        const selectNone = within(bar()).getByRole('button', { name: 'Select none' });

        const setData = copyOn(selectNone);

        expect(setData).toHaveBeenCalledExactlyOnceWith('text/plain', 'report.pdf\nPython course');
        expect(status()).toHaveTextContent(/^Copied 2 names\.$/);
      });
    });
  });
});

describe('what the status region says of the list (#336)', () => {
  const holidayFilms: Magnet = {
    id: 'm1',
    name: 'Holiday films',
    status: 'fetching',
    totalBytes: 400,
    downloadedBytes: 100,
    bytesPerSecond: 0,
    failure: null,
    accountMagnet: null,
    createdAt: '2026-11-21T12:00:00.000Z',
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const status = () => screen.getByRole('status');
  const later = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };
  // The engine's next list, as the page hears it.
  const next = (rerender: (ui: React.ReactNode) => void, change: () => void) => {
    change();
    act(() => {
      rerender(<App />);
    });
  };
  const failed = (id: string, fileName: string) =>
    aDownload({
      id,
      fileName,
      status: DownloadStatus.Failed,
      failure: DownloadFailure.HttpStatus,
      failureStatus: 404,
    });

  it('says a download that failed a second after the list changed, not before', () => {
    live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip' })];
    const { rerender } = render(<App />);

    next(rerender, () => {
      live.downloads = [failed('d1', 'a.zip')];
    });
    later(999);
    expect(status()).toBeEmptyDOMElement();
    later(1);

    expect(status()).toHaveTextContent(/^Download failed: a\.zip\.$/);
  });

  it('says nothing of the first list', () => {
    live.downloads = [failed('d1', 'a.zip')];
    render(<App />);

    later(3000);

    expect(status()).toBeEmptyDOMElement();
  });

  it('says nothing of the first list after the engine came back', () => {
    live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip' })];
    const { rerender } = render(<App />);

    next(rerender, () => {
      live.connection = 'offline';
    });
    next(rerender, () => {
      live.connection = 'live';
      live.downloads = [failed('d1', 'a.zip')];
    });
    later(3000);

    expect(status()).toBeEmptyDOMElement();
  });

  it('says nothing of a download paused or resumed', () => {
    live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip' })];
    const { rerender } = render(<App />);

    next(rerender, () => {
      live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip', status: DownloadStatus.Paused })];
    });
    later(1500);
    next(rerender, () => {
      live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip' })];
    });
    later(1500);

    expect(status()).toBeEmptyDOMElement();
  });

  it('says nothing while the window has not the focus, nor later when it has it again', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip' })];
    const { rerender } = render(<App />);

    next(rerender, () => {
      live.downloads = [failed('d1', 'a.zip')];
    });
    later(1500);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    later(3000);

    expect(status()).toBeEmptyDOMElement();
  });

  it('says nothing while the window is hidden', () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip' })];
    const { rerender } = render(<App />);

    next(rerender, () => {
      live.downloads = [failed('d1', 'a.zip')];
    });
    later(1500);

    expect(status()).toBeEmptyDOMElement();
  });

  it('says a magnet ready when it leaves and its files arrive', () => {
    live.magnets = [{ ...holidayFilms, accountMagnet: 1 }];
    const { rerender } = render(<App />);

    next(rerender, () => {
      live.magnets = [];
      live.downloads = [aDownload({ id: 'd1', fileName: 'beach.mkv', accountMagnet: 1 })];
    });
    later(1000);

    expect(status()).toHaveTextContent(
      /^Magnet ready: Holiday films\. Its files are in the list\.$/,
    );
  });

  it('says nothing of a magnet the person removed, as its row leaves', () => {
    vi.spyOn(api, 'removeMagnet').mockResolvedValue(undefined);
    live.magnets = [{ ...holidayFilms, accountMagnet: 1 }];
    const { rerender } = render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    next(rerender, () => {
      live.magnets = [];
      live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip', accountMagnet: 1 })];
    });
    later(1500);

    expect(status()).not.toHaveTextContent(/Magnet ready/);
  });

  it('still says nothing of a magnet the person removed when a list comes between the ask and its leaving', () => {
    vi.spyOn(api, 'removeMagnet').mockResolvedValue(undefined);
    live.magnets = [{ ...holidayFilms, accountMagnet: 1 }];
    live.downloads = [aDownload({ id: 'd0', fileName: 'z.zip' })];
    const { rerender } = render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    next(rerender, () => {
      live.downloads = [aDownload({ id: 'd0', fileName: 'z.zip', downloadedBytes: 1 })];
    });
    next(rerender, () => {
      live.magnets = [];
      live.downloads = [
        ...live.downloads,
        aDownload({ id: 'd1', fileName: 'a.zip', accountMagnet: 1 }),
      ];
    });
    later(1500);

    expect(status()).not.toHaveTextContent(/Magnet ready/);
  });

  it('says nothing of a magnet the person removed from the selection, as its row leaves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'removeMagnets').mockResolvedValue({ count: 1 });
    live.magnets = [{ ...holidayFilms, accountMagnet: 1 }];
    const { rerender } = render(<App />);
    const row = document.querySelector('[data-row="magnet:m1"]');
    if (row === null) throw new Error('no row');
    fireEvent.pointerDown(row, { button: 0, buttons: 1 });
    fireEvent.pointerUp(row, { button: 0 });
    const bar = screen.getByRole('toolbar', { name: 'Selected downloads' });
    const remove = within(bar).getByRole('button', { name: 'Remove' });
    await userEvent.click(remove);
    await userEvent.click(remove);

    next(rerender, () => {
      live.magnets = [];
      live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip', accountMagnet: 1 })];
    });
    later(1500);

    expect(status()).not.toHaveTextContent(/Magnet ready/);
  });

  it('counts a link added as the person removes one that opens into several files', () => {
    vi.spyOn(api, 'removeBundle').mockResolvedValue(undefined);
    live.bundles = [
      {
        id: 'b1',
        name: 'Holiday films',
        status: 'choosing',
        failure: null,
        files: [
          { name: 'Day 1.mkv', size: 1024 },
          { name: 'Day 2.mkv', size: 2048 },
        ],
        unavailable: 0,
        leftOut: 0,
        createdAt: '2026-11-23T12:00:00.000Z',
      },
    ];
    const { rerender } = render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    next(rerender, () => {
      live.bundles = [];
      live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip' })];
    });
    later(1000);

    expect(status()).toHaveTextContent(/^Added 1 link\.$/);
  });

  describe('counts a link added as downloads the person took off the list leave', () => {
    const completed = aDownload({ id: 'd1', fileName: 'a.zip', status: DownloadStatus.Completed });
    const goes = (press: () => void, group: string | null = null) => {
      aShell();
      vi.spyOn(api, 'remove').mockResolvedValue(undefined);
      vi.spyOn(api, 'removeMany').mockResolvedValue({ count: 1, unfinished: 0 });
      vi.spyOn(api, 'clearCompleted').mockResolvedValue(undefined);
      live.downloads = [{ ...completed, group }];
      const { rerender } = render(<App />);
      press();
      next(rerender, () => {
        live.downloads = [aDownload({ id: 'd2', fileName: 'b.zip' })];
      });
      later(1000);
    };

    it('by a row of its own', () => {
      goes(() => {
        fireEvent.click(screen.getByRole('button', { name: 'Remove from list' }));
      });

      expect(status()).toHaveTextContent(/^Added 1 link\.$/);
    });

    it('by a row moved to the trash', () => {
      goes(() => {
        fireEvent.click(screen.getByRole('button', { name: 'Move to trash' }));
        fireEvent.click(screen.getByRole('button', { name: 'Move file to trash' }));
      });

      expect(status()).toHaveTextContent(/^Added 1 link\.$/);
    });

    it("by a group's Remove", () => {
      live.groups = [{ id: 'g1', name: 'Python course' }];
      goes(() => {
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
        fireEvent.click(screen.getByRole('button', { name: 'Remove 1' }));
      }, 'g1');

      expect(status()).toHaveTextContent(/^Added 1 link\.$/);
    });

    it("by the selection's Remove", () => {
      goes(() => {
        fireEvent.keyDown(document.querySelector('[data-row="download:d1"]')!, { key: ' ' });
        const bar = within(screen.getByRole('toolbar', { name: 'Selected downloads' }));
        fireEvent.click(bar.getByRole('button', { name: 'Remove' }));
        fireEvent.click(bar.getByRole('button', { name: 'Remove 1' }));
      });

      // After what the selection says of itself.
      later(3000);
      expect(status()).toHaveTextContent(/^Added 1 link\.$/);
    });

    it('by "Clear completed"', () => {
      goes(() => {
        fireEvent.click(screen.getByRole('button', { name: 'Clear completed' }));
        fireEvent.click(screen.getByRole('button', { name: 'Clear 1 completed' }));
      });

      expect(status()).toHaveTextContent(/^Added 1 link\.$/);
    });
  });

  it('says a magnet ready whose removal the engine refused', async () => {
    vi.spyOn(api, 'removeMagnet').mockRejectedValue(new Error('refused'));
    live.magnets = [{ ...holidayFilms, accountMagnet: 1 }];
    const { rerender } = render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await act(async () => {
      for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    });
    next(rerender, () => {
      live.magnets = [];
      live.downloads = [aDownload({ id: 'd1', fileName: 'beach.mkv', accountMagnet: 1 })];
    });
    later(1000);

    expect(status()).toHaveTextContent(/^Magnet ready: Holiday films\./);
  });

  it('counts a link added as the person removes, from the selection, one that opens into several files', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'removeBundles').mockResolvedValue({ count: 1 });
    live.bundles = [
      {
        id: 'b1',
        name: 'Holiday films',
        status: 'choosing',
        failure: null,
        files: [{ name: 'Day 1.mkv', size: 1024 }],
        unavailable: 0,
        leftOut: 0,
        createdAt: '2026-11-23T12:00:00.000Z',
      },
    ];
    const { rerender } = render(<App />);
    const row = document.querySelector('[data-row="bundle:b1"]');
    if (row === null) throw new Error('no row');
    fireEvent.pointerDown(row, { button: 0, buttons: 1 });
    fireEvent.pointerUp(row, { button: 0 });
    const bar = screen.getByRole('toolbar', { name: 'Selected downloads' });
    const remove = within(bar).getByRole('button', { name: 'Remove' });
    await userEvent.click(remove);
    await userEvent.click(remove);

    next(rerender, () => {
      live.bundles = [];
      live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip' })];
    });
    later(1500);

    expect(status()).toHaveTextContent(/Added 1 link\.$/);
  });

  it('says what changed inside Settings while it is open, the rest of the page out of reach', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip' })];
    const { rerender } = render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });

    next(rerender, () => {
      live.downloads = [failed('d1', 'a.zip')];
    });
    later(1000);

    expect(
      within(dialog)
        .getAllByRole('status')
        .map((region) => region.textContent),
    ).toContain('Download failed: a.zip.');
  });

  it('says what changed after the sentence of a gesture, a second after it', () => {
    live.downloads = [
      aDownload({ id: 'd1', fileName: 'a.zip' }),
      aDownload({ id: 'd2', fileName: 'b.zip' }),
    ];
    const { rerender } = render(<App />);
    const row = document.querySelector('[data-row="download:d2"]');
    if (row === null) throw new Error('no row');

    fireEvent.pointerDown(row, { button: 0, buttons: 1 });
    fireEvent.pointerUp(row, { button: 0 });
    next(rerender, () => {
      live.downloads = [failed('d1', 'a.zip'), aDownload({ id: 'd2', fileName: 'b.zip' })];
    });
    later(500);
    expect(status()).toHaveTextContent(/^1 selected$/);
    later(999);
    expect(status()).toHaveTextContent(/^1 selected$/);
    later(1);

    expect(status()).toHaveTextContent(/^Download failed: a\.zip\.$/);
  });

  it('says the changes of one second in one sentence, in their order', () => {
    live.downloads = [aDownload({ id: 'd1', fileName: 'a.zip' })];
    const { rerender } = render(<App />);

    next(rerender, () => {
      live.downloads = [...live.downloads, aDownload({ id: 'd2', fileName: 'b.zip' })];
    });
    later(400);
    next(rerender, () => {
      live.downloads = [
        failed('d1', 'a.zip'),
        aDownload({ id: 'd2', fileName: 'b.zip' }),
        aDownload({ id: 'd3', fileName: 'c.zip' }),
      ];
    });
    later(600);

    expect(status()).toHaveTextContent(/^Download failed: a\.zip\. Added 2 links\.$/);
  });
});

describe('App, its version and an update', () => {
  beforeEach(() => {
    live.downloads = [];
  });

  it.each([
    { answer: 'changed', said: 'The download will be saved in the folder you chose.' },
    { answer: 'too-late', said: 'It is too late to change the folder of the download.' },
    { answer: 'refused', said: 'Scia could not use the folder you chose.' },
    { answer: undefined, said: 'Scia could not change the folder of the download. Try again.' },
  ])('asks main for the folder of one download, and says "$answer" (#39)', async (each) => {
    live.downloads = [aDownload({ id: 'd1', status: DownloadStatus.Ready, downloadedBytes: 0 })];
    const { shell } = aShell({ chooseFolderOf: vi.fn(async () => each.answer) });
    render(<App />);

    fireEvent.contextMenu(screen.getByRole('row'));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Save in…/ }));

    expect(shell.chooseFolderOf).toHaveBeenCalledExactlyOnceWith('d1');
    expect((await screen.findAllByText(new RegExp(each.said))).length).toBeGreaterThan(0);
  });

  describe('the two other ways beside Download (#757)', () => {
    const LINK = 'https://example.com/a.zip';
    const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}`;
    const field = () => screen.getByRole('textbox', { name: 'Links to download' });
    const opener = () => screen.getByRole('button', { name: 'More ways to download' });
    const choose = async (pasted: string, name: string) => {
      await userEvent.click(field());
      await userEvent.paste(pasted);
      await userEvent.click(opener());
      await userEvent.click(await screen.findByRole('menuitem', { name }));
    };

    it('adds what is pasted, magnets too, into the folder chosen, known by its id alone', async () => {
      const links = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      const magnets = vi.spyOn(api, 'addMagnets').mockResolvedValue([]);
      aShell({ chooseFolderForLinks: vi.fn(async () => ({ folder: 'f-1' })) });
      render(<App />);

      await choose(`${LINK} ${MAGNET}`, 'Choose a folder…');

      await vi.waitFor(() => {
        expect(field()).toHaveValue('');
      });
      expect(links).toHaveBeenCalledExactlyOnceWith([LINK], { folder: 'f-1' });
      expect(magnets).toHaveBeenCalledExactlyOnceWith([MAGNET], 'f-1');
      expect(field()).toHaveFocus();
    });

    it.each([
      { answer: 'kept', said: null },
      { answer: 'refused', said: 'Scia could not use the folder you chose.' },
      { answer: undefined, said: 'Scia could not get a folder for these links. Try again.' },
    ])('adds nothing and keeps the text when main answers "$answer"', async ({ answer, said }) => {
      const links = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      const { shell } = aShell({ chooseFolderForLinks: vi.fn(async () => answer) });
      render(<App />);

      await choose(LINK, 'Choose a folder…');

      if (said === null) {
        await vi.waitFor(() => {
          expect(shell.chooseFolderForLinks).toHaveBeenCalledTimes(1);
        });
        expect(noticesShown()).toHaveLength(0);
      } else {
        expect((await screen.findAllByText(new RegExp(said))).length).toBeGreaterThan(0);
      }
      expect(field()).toHaveValue(LINK);
      expect(links).not.toHaveBeenCalled();
    });

    it('sends once, and what the field holds as the folder is chosen', async () => {
      const links = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      let answer: (value: unknown) => void = () => undefined;
      const { shell } = aShell({
        chooseFolderForLinks: vi.fn(
          () =>
            new Promise<unknown>((resolve) => {
              answer = resolve;
            }),
        ),
      });
      render(<App />);
      await choose(LINK, 'Choose a folder…');

      // The dialog is open: neither way of the button sends the same links again.
      expect(opener()).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
      await userEvent.type(field(), '{Enter}');
      const other = 'https://example.com/other.zip';
      await userEvent.clear(field());
      await userEvent.type(field(), other);
      answer({ folder: 'f-1' });

      await vi.waitFor(() => {
        expect(field()).toHaveValue('');
      });
      expect(links).toHaveBeenCalledExactlyOnceWith([other], { folder: 'f-1' });
      expect(shell.chooseFolderForLinks).toHaveBeenCalledTimes(1);
    });

    it('sends nothing when the field was emptied while the folder was chosen, and works again', async () => {
      const links = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      let answer: (value: unknown) => void = () => undefined;
      aShell({
        chooseFolderForLinks: vi.fn(
          () =>
            new Promise<unknown>((resolve) => {
              answer = resolve;
            }),
        ),
      });
      render(<App />);
      await choose(LINK, 'Choose a folder…');
      await userEvent.clear(field());
      answer({ folder: 'f-1' });

      await userEvent.type(field(), LINK);
      await vi.waitFor(() => {
        expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();
      });
      expect(links).not.toHaveBeenCalled();
    });

    it('says that the folder is gone when the engine no longer has it, and keeps the text', async () => {
      vi.spyOn(api, 'addDownloads').mockRejectedValue(
        new ApiError(409, ApiErrorCode.Conflict, 'No such folder was chosen.'),
      );
      aShell({ chooseFolderForLinks: vi.fn(async () => ({ folder: 'f-1' })) });
      render(<App />);

      await choose(LINK, 'Choose a folder…');

      expect(
        (await screen.findAllByText('Scia no longer has the folder you chose. Choose it again.'))
          .length,
      ).toBeGreaterThan(0);
      expect(field()).toHaveValue(LINK);
    });

    it('adds the links ready, and never a magnet, which has no such state', async () => {
      const links = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      aShell();
      live.downloads = [aDownload()];
      render(<App />);

      await userEvent.click(screen.getByRole('button', { name: /^In progress/ }));
      await choose(LINK, 'Add without starting');
      await vi.waitFor(() => {
        expect(links).toHaveBeenCalledExactlyOnceWith([LINK], { start: false });
      });
      // Its row is ready, and seen under "All" alone.
      await vi.waitFor(() => {
        expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
      });

      await userEvent.click(field());
      await userEvent.paste(`${LINK} ${MAGNET}`);
      await userEvent.click(opener());
      expect(await screen.findByRole('menuitem', { name: 'Add without starting' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    it('is out of the way while the field holds nothing, and offers no folder in a browser tab', async () => {
      render(<App />);
      expect(opener()).toBeDisabled();

      await userEvent.click(field());
      await userEvent.paste(LINK);
      await userEvent.click(opener());

      expect(await screen.findByRole('menuitem', { name: 'Add without starting' })).toBeVisible();
      expect(screen.queryByRole('menuitem', { name: 'Choose a folder…' })).not.toBeInTheDocument();
    });
  });

  it('asks what closing does over Settings too, which an Escape there leaves open (#740)', async () => {
    let close: () => void = () => undefined;
    const { shell } = aShell({
      onCloseAsked: (listener) => {
        close = listener;
        return () => undefined;
      },
      takeCloseQuestion: async () => ({ tray: true }),
    });
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await screen.findByRole('dialog', { name: 'Settings' });

    await act(async () => {
      close();
    });
    await screen.findByRole('dialog', { name: 'Close Scia?' });
    await userEvent.keyboard('{Escape}');

    await vi.waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Close Scia?' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(shell.closeWindow).not.toHaveBeenCalled();
  });

  it('sends the .torrent files opened from the system before it started, and those opened since (#598)', async () => {
    const add = vi.spyOn(api, 'addTorrent').mockResolvedValue(aMagnet);
    const waiting = ['one', 'two'].map((text) => new TextEncoder().encode(text));
    let tell: () => void = () => undefined;
    aShell({
      takeOpened: async () => waiting.shift() ?? null,
      onOpened: (listener) => {
        tell = listener;
        return () => undefined;
      },
    });
    render(<App />);
    const sent = () => Promise.all(add.mock.calls.map(([file]) => file.text()));
    await vi.waitFor(async () => {
      expect(await sent()).toEqual(['one', 'two']);
    });
    await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));

    waiting.push(new TextEncoder().encode('three'));
    tell();

    await vi.waitFor(async () => {
      expect(await sent()).toEqual(['one', 'two', 'three']);
    });
    // What was added is in sight.
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
    });
  });

  it('sends the magnets opened from the system, among the files, each by itself (#777)', async () => {
    const addTorrent = vi.spyOn(api, 'addTorrent').mockResolvedValue(aMagnet);
    const addMagnets = vi
      .spyOn(api, 'addMagnets')
      .mockRejectedValueOnce(new ApiError(422, ApiErrorCode.InvalidRequest, 'no'))
      .mockResolvedValue([aMagnet]);
    const waiting = ['magnet:?dn=nothing', new TextEncoder().encode('one'), 'magnet:?xt=urn:two'];
    aShell({ takeOpened: async () => waiting.shift() ?? null });
    render(<App />);

    const notices = await theNotices();
    await vi.waitFor(() => {
      expect(notices).toHaveTextContent('Scia’s engine did not take the magnet you opened.');
    });
    await vi.waitFor(() => {
      expect(addMagnets.mock.calls).toEqual([[['magnet:?dn=nothing']], [['magnet:?xt=urn:two']]]);
    });
    expect(addTorrent).toHaveBeenCalledOnce();
  });

  it('leads to the row of a clicked notification, and clears what hides it (#57)', async () => {
    live.downloads = [
      aDownload({ id: 'a', status: DownloadStatus.Failed }),
      aDownload({ id: 'b', status: DownloadStatus.Completed }),
    ];
    const asked: unknown[] = [];
    let tell: () => void = () => undefined;
    aShell({
      takeRowAsked: async () => asked.shift() ?? null,
      onRowAsked: (listener) => {
        tell = listener;
        return () => undefined;
      },
    });
    render(<App />);
    const all = () => screen.getByRole('button', { name: /^All/ });
    await userEvent.click(screen.getByRole('button', { name: /^Completed/ }));

    // One removed since hides nothing: what the person was looking at stays.
    asked.push({ kind: 'download', id: 'gone' }, 'nothing of a row');
    tell();
    tell();
    await vi.waitFor(() => {
      expect(asked).toEqual([]);
    });
    // The answers reach the page after they are taken.
    await act(async () => undefined);
    expect(all()).toHaveAttribute('aria-pressed', 'false');

    asked.push({ kind: 'download', id: 'a' });
    tell();

    await vi.waitFor(() => {
      expect(document.activeElement).toHaveAttribute('data-row', 'download:a');
    });
    expect(all()).toHaveAttribute('aria-pressed', 'true');
  });

  it('asks for the row of a notification clicked before the page was there (#57)', async () => {
    live.downloads = [aDownload({ id: 'a', status: DownloadStatus.Completed })];
    aShell({ takeRowAsked: async () => ({ kind: 'download', id: 'a' }) });

    render(<App />);

    await vi.waitFor(() => {
      expect(document.activeElement).toHaveAttribute('data-row', 'download:a');
    });
  });

  // Main gives each file once: one taken with no engine to send it to would be lost.
  it('leaves the files opened while the engine is away to main until it is back (#598)', async () => {
    const add = vi.spyOn(api, 'addTorrent').mockResolvedValue(aMagnet);
    const takeOpened = vi.fn(async () => null as Uint8Array | null);
    const tellings = new Set<() => void>();
    aShell({
      takeOpened,
      onOpened: (listener) => {
        tellings.add(listener);
        return () => tellings.delete(listener);
      },
    });
    live.connection = 'offline';
    const { rerender } = render(<App />);
    for (const tell of tellings) tell();
    await Promise.resolve();
    expect(takeOpened).not.toHaveBeenCalled();

    takeOpened.mockResolvedValueOnce(new TextEncoder().encode('one'));
    live.connection = 'live';
    rerender(<App />);

    await vi.waitFor(() => {
      expect(add).toHaveBeenCalledOnce();
    });
  });

  it('says of an opened file too large, or that main could not read, what it says of a dropped one (#598)', async () => {
    const add = vi
      .spyOn(api, 'addTorrent')
      .mockRejectedValue(new ApiError(422, ApiErrorCode.NotATorrent, 'no'));
    const waiting = [new Uint8Array(TORRENT_MOST_BYTES + 1), new Uint8Array()];
    aShell({ takeOpened: async () => waiting.shift() ?? null });
    render(<App />);

    const notices = await theNotices();
    await vi.waitFor(() => {
      expect(notices).toHaveTextContent('1 of the 2 files is not a .torrent file.');
    });
    expect(notices).toHaveTextContent('1 of the 2 files is larger than');
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('says beside the name the version Scia is', () => {
    aShell();
    render(<App />);

    expect(within(screen.getByRole('banner')).getByText('1.0.0-beta.17')).toBeInTheDocument();
  });

  it('offers the update main says a quit would install, and asks again when main says it changed', async () => {
    const offered = vi.fn(async (): Promise<unknown> => null);
    const { change } = aShell({ updateOffered: offered });
    render(<App />);
    await vi.waitFor(() => {
      expect(offered).toHaveBeenCalled();
    });
    expect(screen.queryByRole('button', { name: /^Update to/ })).not.toBeInTheDocument();

    offered.mockResolvedValue(updateState({ offered: '1.0.0-beta.18' }));
    change();

    expect(await screen.findByRole('button', { name: 'Update to 1.0.0-beta.18' })).toBeVisible();
  });

  it('asks again what is offered once it learns the settings: a beta goes with its switch', async () => {
    const offered = vi.fn(async (): Promise<unknown> => updateState({ offered: '1.0.0-beta.18' }));
    aShell({ updateOffered: offered });
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Update to 1.0.0-beta.18' })).toBeVisible();

    offered.mockResolvedValue(null);
    vi.spyOn(api, 'updateSettings').mockResolvedValue({ ...settings, betaUpdates: false });
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));

    await vi.waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Update to 1.0.0-beta.18' }),
      ).not.toBeInTheDocument();
    });
  });

  it('keeps what main answered last, whichever answer comes back first', async () => {
    const answers: ((answer: unknown) => void)[] = [];
    const offered = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          answers.push(resolve);
        }),
    );
    const { change } = aShell({ updateOffered: offered });
    render(<App />);
    await vi.waitFor(() => {
      expect(answers).toHaveLength(1);
    });
    const before = answers.length;
    change();
    await vi.waitFor(() => {
      expect(answers.length).toBeGreaterThan(before);
    });

    // The last ask is answered first; every earlier one after it, with a version.
    answers.at(-1)?.(null);
    for (const answer of answers.slice(0, -1)) answer(updateState({ offered: '1.0.0-beta.18' }));

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('button', { name: /^Update to/ })).not.toBeInTheDocument();
  });

  it('hands the focus to the field when the offer leaves under it', async () => {
    const offered = vi.fn(async (): Promise<unknown> => updateState({ offered: '1.0.0-beta.18' }));
    const { change } = aShell({ updateOffered: offered });
    render(<App />);
    const button = await screen.findByRole('button', { name: 'Update to 1.0.0-beta.18' });
    button.focus();

    offered.mockResolvedValue(null);
    change();

    await vi.waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Links to download' })).toHaveFocus();
    });
  });

  it('stops listening to main when the page goes', () => {
    const stop = vi.fn();
    aShell({ onUpdateChanged: vi.fn(() => stop) });
    const { unmount } = render(<App />);

    unmount();

    expect(stop).toHaveBeenCalledOnce();
  });

  it('asks main to restart when the person says so', async () => {
    const { shell } = aShell({
      updateOffered: vi.fn(async () => updateState({ offered: '1.0.0-beta.18' })),
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    await userEvent.click(screen.getByRole('button', { name: 'Restart now' }));

    expect(shell.restartToUpdate).toHaveBeenCalledOnce();
  });

  it('says the update waits for the quit while a download runs', async () => {
    live.downloads = [aDownload({ status: DownloadStatus.Downloading })];
    const { shell } = aShell({
      updateOffered: vi.fn(async () => updateState({ offered: '1.0.0-beta.18' })),
    });
    render(<App />);

    await userEvent.click(await screen.findByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      '1.0.0-\u2060beta.18 installs when you quit Scia. Pause your downloads to restart now.',
    );
    expect(shell.restartToUpdate).not.toHaveBeenCalled();
  });

  // #455: a quit whose install failed is said at the next start, once, whatever is offered.
  it('says once that a quit before could not install an update', async () => {
    const offered = vi.fn(async (): Promise<unknown> =>
      updateState({ notInstalled: '1.0.0-beta.18' }),
    );
    const { change } = aShell({ updateOffered: offered });
    render(<App />);

    const said =
      'Scia could not install 1.0.0-\u2060beta.18. Download it from github.com/m-bonanno/scia/releases and install it yourself.';
    expect(await theNotices()).toHaveTextContent(said);
    offered.mockResolvedValue(
      updateState({ offered: '1.0.0-beta.18', notInstalled: '1.0.0-beta.18' }),
    );
    change();
    await screen.findByRole('button', { name: 'Update to 1.0.0-beta.18' });

    expect(noticesShown()).toHaveLength(1);
  });

  it('does not say it again once the person dismissed it', async () => {
    const offered = vi.fn(async (): Promise<unknown> =>
      updateState({ notInstalled: '1.0.0-beta.18' }),
    );
    const { change } = aShell({ updateOffered: offered });
    render(<App />);
    const said = /^Scia could not install 1\.0\.0/;
    const notices = await theNotices();
    expect(notices).toHaveTextContent(said);

    await userEvent.click(theDismiss(notices));
    await noNotices();
    offered.mockClear();
    change();
    await vi.waitFor(() => {
      expect(offered).toHaveBeenCalled();
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByText(said)).not.toBeInTheDocument();
  });

  it('offers to install by hand, not to restart, what a quit before could not install', async () => {
    const { shell } = aShell({
      updateOffered: vi.fn(async () =>
        updateState({ offered: '1.0.0-beta.18', notInstalled: '1.0.0-beta.18' }),
      ),
      showUpdateFile: vi.fn(async (): Promise<unknown> => true),
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Update to 1.0.0-beta.18' }));

    expect(screen.queryByRole('button', { name: 'Restart now' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show in folder' }));

    expect(shell.showUpdateFile).toHaveBeenCalledOnce();
    expect(shell.restartToUpdate).not.toHaveBeenCalled();
  });

  it('offers a newer version as ever after one a quit could not install', async () => {
    aShell({
      updateOffered: vi.fn(async () =>
        updateState({ offered: '1.0.0-beta.19', notInstalled: '1.0.0-beta.18' }),
      ),
    });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Update to 1.0.0-beta.19' }));

    expect(screen.getByRole('button', { name: 'Restart now' })).toBeVisible();
  });

  it.each([{ version: '9' }, '', 18, '1.0.0-beta.18', updateState({ offered: '' })])(
    'offers nothing for an answer of main that is not what it says of the update: %j',
    async (notAVersion) => {
      const offered = vi.fn(async (): Promise<unknown> =>
        updateState({ offered: '1.0.0-beta.18' }),
      );
      const { change } = aShell({ updateOffered: offered });
      render(<App />);
      expect(await screen.findByRole('button', { name: 'Update to 1.0.0-beta.18' })).toBeVisible();

      offered.mockResolvedValue(notAVersion);
      change();

      await vi.waitFor(() => {
        expect(screen.queryByRole('button', { name: /^Update to/ })).not.toBeInTheDocument();
      });
      expect(within(screen.getByRole('banner')).getByText('1.0.0-beta.17')).toBeVisible();
    },
  );
});

describe('the check for updates in Settings (#916)', () => {
  const at = (stage: UpdateStage, version = '1.3.0') => updateState({ coming: { version, stage } });
  const waiting = at(UpdateStage.Waiting);
  const downloading = at(UpdateStage.Downloading);
  const failed = at(UpdateStage.Failed);
  const ready = updateState({ offered: '1.3.0' });
  const FOUND = 'Scia found 1.3.0. It downloads it once your downloads end.';
  const DOWNLOADING = 'Scia is downloading 1.3.0.';
  const READY =
    '1.3.0 is ready. It installs when you quit Scia. To restart sooner, use the button in the title bar.';
  const UP_TO_DATE = 'Scia is up to date.';
  const NOT_CHECKED = 'Scia could not check for updates. It tries again later by itself.';
  const NOT_DOWNLOADED = 'Scia could not download 1.3.0. It tries again later by itself.';

  // Main's answers, which a spec changes, and Settings open over the page.
  function theApp(first: UpdateState) {
    let state: unknown = first;
    const checkForUpdates = vi.fn(async (): Promise<unknown> => 'nothing');
    const { change } = aShell({ updateOffered: vi.fn(async () => state), checkForUpdates });
    render(<App />);
    return {
      checkForUpdates,
      becomes: (next: unknown) => {
        state = next;
      },
      told: (next: unknown) => {
        state = next;
        change();
      },
    };
  }
  async function openSettings() {
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await screen.findByRole('switch', { name: 'Beta versions' });
  }
  async function closeSettings() {
    await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    await vi.waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
    });
  }
  const theCheck = () => screen.findByRole('button', { name: 'Check for updates' });
  const said = async () => {
    const row = (await theCheck()).parentElement;
    if (row === null) throw new Error('The check is in no row.');
    return within(row).getByRole('status');
  };
  const says = async (sentence: string) => {
    await vi.waitFor(async () => {
      expect((await said()).textContent).toBe(sentence);
    });
  };
  const press = async () => {
    await userEvent.click(await theCheck());
  };

  it.each([
    ['waiting', waiting, FOUND],
    ['being downloaded', downloading, DOWNLOADING],
    ['ready', ready, READY],
    ['nowhere, though Scia’s own check failed', updateState(), ''],
    ['one whose download failed before', failed, ''],
  ])('says with no press a version that is %s', async (_where, state, sentence) => {
    theApp(state);
    await openSettings();

    await says(sentence);
  });

  it('follows the version as main tells of it', async () => {
    const { told, checkForUpdates } = theApp(waiting);
    await openSettings();
    await says(FOUND);

    told(downloading);
    await says(DOWNLOADING);
    told(waiting);
    await says(FOUND);
    told(downloading);
    await says(DOWNLOADING);
    told(ready);
    await says(READY);

    expect(checkForUpdates).not.toHaveBeenCalled();
  });

  it('says a download that fails while it is open, with no notice, and no more once opened again', async () => {
    const { told } = theApp(downloading);
    await openSettings();
    await says(DOWNLOADING);
    told(failed);
    await says(NOT_DOWNLOADED);
    expect(noticesShown()).toEqual([]);

    await closeSettings();
    await openSettings();

    await says('');
  });

  it.each([
    ['up-to-date', UP_TO_DATE],
    ['failed', NOT_CHECKED],
  ])('answers a press with "%s", and forgets it as it closes', async (answer, sentence) => {
    const { checkForUpdates } = theApp(updateState());
    checkForUpdates.mockResolvedValue(answer);
    await openSettings();
    await press();
    await says(sentence);
    // The page names nothing.
    expect(checkForUpdates).toHaveBeenCalledExactlyOnceWith();
    expect(noticesShown()).toEqual([]);

    await closeSettings();
    await openSettings();

    await says('');
  });

  it('says the version a press found, asked of main after its answer', async () => {
    const { checkForUpdates, becomes } = theApp(updateState());
    checkForUpdates.mockImplementation(async () => {
      becomes(downloading);
      return 'found';
    });
    await openSettings();

    await press();

    await says(DOWNLOADING);
  });

  it.each([
    ['an answer the page does not know', async () => 'maybe'],
    ['nothing', async () => undefined],
    ['a rejection', async () => Promise.reject(new Error('gone'))],
  ])('says %s as a check that failed, and can be pressed again', async (_what, answer) => {
    const { checkForUpdates } = theApp(updateState());
    checkForUpdates.mockImplementation(answer);
    await openSettings();
    await press();
    await says(NOT_CHECKED);

    checkForUpdates.mockImplementation(async () => 'up-to-date');
    await press();

    await says(UP_TO_DATE);
  });

  it('says nothing of a beta once the betas are turned off, nor of one a press then finds', async () => {
    vi.spyOn(api, 'settings').mockResolvedValue({ ...settings, betaUpdates: true });
    const { becomes, checkForUpdates } = theApp(at(UpdateStage.Downloading, '1.4.0-beta.1'));
    await openSettings();
    await says('Scia is downloading 1.4.0-\u2060beta.1.');

    vi.spyOn(api, 'updateSettings').mockImplementation(async () => {
      becomes(updateState());
      return { ...settings, betaUpdates: false };
    });
    await userEvent.click(screen.getByRole('switch', { name: 'Beta versions' }));
    await says('');

    checkForUpdates.mockResolvedValue('found');
    await press();
    await says('');
    await press();
    expect(checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('says that the check failed over a version that is ready, which the title bar still offers', async () => {
    const { checkForUpdates } = theApp(ready);
    checkForUpdates.mockResolvedValue('failed');
    await openSettings();
    await says(READY);
    await press();
    await says(NOT_CHECKED);

    await closeSettings();
    expect(screen.getByRole('button', { name: 'Update to 1.3.0' })).toBeVisible();
    await openSettings();

    await says(READY);
  });

  it('gives way, from a check that failed, to the version once it is ready', async () => {
    const { checkForUpdates, told } = theApp(downloading);
    checkForUpdates.mockResolvedValue('failed');
    await openSettings();
    await press();
    await says(NOT_CHECKED);

    told(ready);

    await says(READY);
  });

  // The answer is kept with what was true as it came: an older state would undo it at once.
  it('keeps the answer to a press though main told of a change as it came', async () => {
    const { checkForUpdates, told } = theApp(downloading);
    checkForUpdates.mockImplementation(async () => {
      told(waiting);
      return 'failed';
    });
    await openSettings();

    await press();

    await says(NOT_CHECKED);
  });
});

describe('a search and a kind over the list (#489)', () => {
  const holiday = aDownload({ id: 'h1', fileName: 'holiday.mp4', url: 'https://mega.nz/f/1' });
  const report = aDownload({
    id: 'r1',
    fileName: 'report.pdf',
    kind: FileKind.Document,
    status: DownloadStatus.Completed,
  });
  const song = aDownload({
    id: 's1',
    fileName: 'song.mp3',
    kind: FileKind.Audio,
    status: DownloadStatus.Completed,
  });
  const keysOf = () =>
    screen
      .queryAllByRole('row')
      .map((row) => row.dataset.row)
      .filter((key) => key !== undefined);
  const searchbox = () => screen.getByRole('searchbox', { name: 'Search downloads' });
  const tab = (name: RegExp) => screen.getByRole('button', { name });
  async function search(text: string) {
    await userEvent.click(screen.getByRole('button', { name: 'Search downloads' }));
    await userEvent.type(searchbox(), text);
  }

  beforeEach(() => {
    live.downloads = [holiday, report, song];
  });

  it('narrows the list by a name, a host and a group’s file, every word needed', async () => {
    live.groups = [{ id: 'g1', name: 'Course' }];
    live.downloads = [
      holiday,
      report,
      aDownload({ id: 'f1', fileName: 'intro.mp4', group: 'g1' }),
      aDownload({ id: 'f2', fileName: 'outro.mp4', group: 'g1' }),
    ];
    render(<App />);

    await search('HOLI');
    expect(keysOf()).toEqual(['download:h1']);
    await userEvent.clear(searchbox());
    await userEvent.type(searchbox(), 'mega.nz');
    expect(keysOf()).toEqual(['download:h1']);
    await userEvent.clear(searchbox());
    await userEvent.type(searchbox(), 'course intro');
    expect(keysOf()).toEqual(['group:g1']);
    await userEvent.click(screen.getByRole('button', { name: 'Files' }));
    expect(keysOf()).toEqual(['group:g1', 'download:f1']);
  });

  it('narrows the list by a kind, combined with the tabs, whose counts follow both', async () => {
    render(<App />);
    expect(tab(/^All/)).toHaveTextContent('All3');

    await chooseKind('Audio');
    expect(kindMenu()).toHaveAccessibleName('Kind: Audio');
    expect(keysOf()).toEqual(['download:s1']);
    expect(tab(/^All/)).toHaveTextContent('All1');
    expect(tab(/^Completed/)).toHaveTextContent('Completed1');
    expect(tab(/^In progress/)).toHaveTextContent('In progress0');

    await chooseKind('All kinds');
    await search('re');
    expect(tab(/^All/)).toHaveTextContent('All1');
    expect(keysOf()).toEqual(['download:r1']);
  });

  it('counts in "Clear" the completed downloads the search keeps, and every one without it (#924)', async () => {
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear completed' }));
    expect(screen.getByRole('button', { name: 'Clear 2 completed' })).toBeVisible();
    await search('song');
    await userEvent.click(screen.getByRole('button', { name: 'Clear matching' }));
    expect(screen.getByRole('button', { name: 'Clear 1 completed' })).toBeVisible();
  });

  it('walks Tab in the drawn order: tabs, Start all, Clear completed, Pause all, kind, the search, then the chips once', async () => {
    live.downloads = [holiday, report, song, aDownload({ id: 'q1', status: DownloadStatus.Ready })];
    render(<App />);
    tab(/^All/).focus();

    const stops = [
      tab(/^In progress/),
      tab(/^Completed/),
      screen.getByRole('button', { name: 'Start all' }),
      screen.getByRole('button', { name: 'Clear completed' }),
      screen.getByRole('button', { name: 'Pause all' }),
      kindMenu(),
      screen.getByRole('button', { name: 'Search downloads' }),
      screen.getByRole('button', { name: /^MEGA/ }),
    ];
    for (const stop of stops) {
      await userEvent.tab();
      expect(stop).toHaveFocus();
    }
    await userEvent.tab();
    expect(document.activeElement).toBe(
      screen.getAllByRole('row').find((row) => row.dataset.row === keysOf()[0]),
    );
  });

  it('lands one Tab from the search field in the narrowed list', async () => {
    render(<App />);
    await search('song');
    await userEvent.tab();
    expect(screen.getByRole('row', { name: /^song\.mp3/ })).toHaveFocus();
  });

  it('opens the field at Ctrl+F, focused, but not while Settings is open', async () => {
    render(<App />);
    await userEvent.keyboard('{Control>}f{/Control}');
    expect(searchbox()).toHaveFocus();
    await userEvent.keyboard('{Escape}');

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await screen.findByRole('dialog', { name: 'Settings' });
    await userEvent.keyboard('{Control>}f{/Control}');
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('takes a paste in the field as text, adding no link', async () => {
    const add = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Search downloads' }));
    await userEvent.paste('https://example.com/a.zip');
    expect(searchbox()).toHaveValue('https://example.com/a.zip');
    expect(add).not.toHaveBeenCalled();
  });

  it('selects at Ctrl+A only the rows shown, and of a group only the files shown', async () => {
    live.groups = [{ id: 'g1', name: 'Course' }];
    live.downloads = [
      holiday,
      aDownload({ id: 'f1', fileName: 'intro.mp4', group: 'g1' }),
      aDownload({ id: 'f2', fileName: 'outro.mp4', group: 'g1' }),
      aDownload({ id: 'f3', fileName: 'extra.mp4', group: 'g1' }),
    ];
    render(<App />);
    await search('intro');
    screen.getByRole('row', { name: /^Course/ }).focus();
    await userEvent.keyboard('{Control>}a{/Control}');

    expect(
      within(screen.getByRole('toolbar', { name: 'Selected downloads' })).getByText('1 selected'),
    ).toBeVisible();
  });

  it('lets go of a selected row the search no longer shows, the field and the menu still there', async () => {
    render(<App />);
    fireEvent.pointerDown(screen.getByRole('row', { name: /^holiday/ }), { button: 0, buttons: 1 });
    expect(screen.getByRole('toolbar', { name: 'Selected downloads' })).toBeVisible();
    expect(kindMenu()).toBeVisible();

    await search('report');
    expect(screen.queryByRole('toolbar', { name: 'Selected downloads' })).toBeNull();
    expect(searchbox()).toHaveFocus();
  });

  it('keeps the focus in the field when the search empties the list', async () => {
    render(<App />);
    await search('zzz');
    expect(screen.getByText('No downloads match “zzz”')).toBeVisible();
    expect(searchbox()).toHaveFocus();
  });

  it('hands the focus to the filter in use when the bar leaves, a search in force', async () => {
    render(<App />);
    await search('holi');
    const row = screen.getByRole('row', { name: /^holiday/ });
    fireEvent.pointerDown(row, { button: 0, buttons: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Select none' }));
    expect(tab(/^All/)).toHaveFocus();
  });

  it('is reached by Tab after the tabs and their buttons, the menu first, then the chips and the list', async () => {
    render(<App />);
    tab(/^Completed/).focus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Clear completed' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Pause all' })).toHaveFocus();
    await userEvent.tab();
    expect(kindMenu()).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Search downloads' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('group', { name: 'Filter by site' })).toContainElement(
      document.activeElement as HTMLElement,
    );
    await userEvent.tab();
    expect(screen.getByRole('treegrid', { name: 'Downloads' })).toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  // The stylesheet reads these two, and makes "Start all" and "Clear completed" their icons.
  it('says on the filters’ line that a kind is chosen, and holds the open search in it (#545)', async () => {
    render(<App />);
    const line = tab(/^All/).closest('.filters-line');
    expect(line).not.toHaveAttribute('data-kind');

    await chooseKind('Audio');
    expect(line).toHaveAttribute('data-kind', 'audio');
    await search('song');

    expect(line).toContainElement(searchbox());
  });

  it('keeps the empty search open while the focus is in the filters’ line, and folds it after (#545)', async () => {
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Search downloads' }));

    await userEvent.click(screen.getByRole('button', { name: 'Clear completed' }));
    expect(searchbox()).toBeVisible();
    await userEvent.click(screen.getByRole('textbox', { name: 'Links to download' }));

    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('keeps the empty search open while the menu of kinds beside it is open (#556)', async () => {
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Search downloads' }));

    await userEvent.click(kindMenu());
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitemradio', { name: 'All kinds' })).toHaveFocus();
    expect(screen.getByRole('searchbox', { hidden: true })).toBeInTheDocument();
  });

  it('leaves Ctrl+F alone while the menu of kinds is open (#556)', async () => {
    render(<App />);
    await userEvent.click(kindMenu());
    await userEvent.keyboard('{ArrowDown}{Control>}f{/Control}');
    expect(screen.getByRole('menu')).toBeVisible();
    expect(screen.queryByRole('searchbox', { hidden: true })).toBeNull();
  });

  it('folds the empty search when a row pressed takes the filter in focus off the page (#545)', async () => {
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Search downloads' }));
    await userEvent.click(tab(/^All/));
    expect(searchbox()).toBeVisible();

    // The bar takes the filters' place at the press, before the focus moves: no blur is heard.
    fireEvent.pointerDown(screen.getAllByRole('row')[0]!, { button: 0, buttons: 1 });

    expect(screen.getByRole('toolbar', { name: 'Selected downloads' })).toBeVisible();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  describe('in a list scrolled down (#544)', () => {
    const area = () => {
      const found = screen
        .getByRole('treegrid', { name: 'Downloads' })
        .closest('.list-room')?.firstElementChild;
      if (!(found instanceof HTMLElement)) throw new Error('The list scrolls in no area.');
      return found;
    };
    const scrolledTo = (top: number) => {
      area().scrollTop = top;
      fireEvent.scroll(area());
    };

    it('shows a kind and a filter from their first row, and every row again where they were left', async () => {
      render(<App />);
      scrolledTo(500);

      await chooseKind('Video');
      expect(area().scrollTop, 'A kind').toBe(0);
      await chooseKind('All kinds');
      expect(area().scrollTop, 'Every kind').toBe(500);

      await userEvent.click(tab(/^Completed/));
      expect(area().scrollTop, 'A filter').toBe(0);
      await userEvent.click(tab(/^All/));
      expect(area().scrollTop, 'Every row').toBe(500);
    });

    it('shows the new row, the first, at an add with nothing narrowed, also after a later search (#841)', async () => {
      const add = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      render(<App />);
      scrolledTo(500);
      const field = screen.getByRole('textbox', { name: 'Links to download' });

      await userEvent.type(field, 'https://example.com/a.zip{Enter}');
      await vi.waitFor(() => {
        expect(add).toHaveBeenCalledOnce();
        expect(field).toHaveValue('');
      });
      expect(area().scrollTop, 'The add').toBe(0);
      fireEvent.scroll(area());
      await search('song');
      await userEvent.clear(searchbox());

      expect(area().scrollTop, 'The search emptied').toBe(0);
    });

    it('stays where it is at an add the engine refused whole', async () => {
      const add = vi
        .spyOn(api, 'addDownloads')
        .mockRejectedValue(new ApiError(401, ApiErrorCode.Unauthorized, 'who are you'));
      render(<App />);
      scrolledTo(500);

      await userEvent.type(
        screen.getByRole('textbox', { name: 'Links to download' }),
        'https://example.com/a.zip{Enter}',
      );
      await vi.waitFor(() => {
        expect(add).toHaveBeenCalledOnce();
      });
      await theNotices();

      expect(area().scrollTop).toBe(500);
    });

    it('shows the new row, the first, once an add empties the search', async () => {
      vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      render(<App />);
      scrolledTo(500);
      await search('song');

      const field = screen.getByRole('textbox', { name: 'Links to download' });
      await userEvent.type(field, 'https://example.com/a.zip{Enter}');
      await vi.waitFor(() => {
        expect(screen.queryByRole('searchbox')).toBeNull();
      });

      expect(area().scrollTop).toBe(0);
    });
  });

  it('is cleared, the kind with it, by an add that lands, and kept by one refused', async () => {
    const add = vi
      .spyOn(api, 'addDownloads')
      .mockRejectedValueOnce(new ApiError(400, ApiErrorCode.InvalidRequest, 'not links'))
      .mockResolvedValue([]);
    render(<App />);
    await chooseKind('Audio');
    await search('song');
    const field = screen.getByRole('textbox', { name: 'Links to download' });

    await userEvent.type(field, 'https://example.com/a.zip');
    await userEvent.click(screen.getByRole('button', { name: /^Download/ }));
    await vi.waitFor(() => {
      expect(add).toHaveBeenCalledOnce();
    });
    expect(searchbox()).toHaveValue('song');
    expect(kindMenu()).toHaveAccessibleName('Kind: Audio');

    await userEvent.click(screen.getByRole('button', { name: /^Download/ }));
    await vi.waitFor(() => {
      expect(screen.queryByRole('searchbox')).toBeNull();
    });
    expect(kindMenu()).toHaveAccessibleName('Kind: All kinds');
  });

  it('empties the search at the empty list’s "Clear search", the focus in the field', async () => {
    render(<App />);
    await search('zzz');
    expect(screen.getByText('No downloads match “zzz”')).toBeVisible();
    // The field's own is an icon.
    await userEvent.click(screen.getByText('Clear search'));
    expect(searchbox()).toHaveValue('');
    expect(searchbox()).toHaveFocus();
    expect(keysOf()).toHaveLength(3);
  });

  it('starts again with no search after a reload: nothing of it is kept', async () => {
    const { unmount } = render(<App />);
    await search('song');
    unmount();
    render(<App />);
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(keysOf()).toHaveLength(3);
  });

  describe('said in the status region', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('says how many rows match once the typing pauses, and nothing once it is emptied', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      render(<App />);
      await user.click(screen.getByRole('button', { name: 'Search downloads' }));
      await user.type(searchbox(), 'd');
      act(() => {
        vi.advanceTimersByTime(1500);
      });
      expect(screen.getByRole('status')).toHaveTextContent(/^2 downloads match\.$/);

      await user.type(searchbox(), 'a');
      act(() => {
        vi.advanceTimersByTime(1500);
      });
      expect(screen.getByRole('status')).toHaveTextContent(/^1 download matches\.$/);

      await user.clear(searchbox());
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.getByRole('status')).toHaveTextContent(/^1 download matches\.$/);
    });
  });
});
