import { afterEach, describe, expect, it, vi } from 'vitest';
import { wearTheme } from './theme.ts';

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

describe('wearTheme', () => {
  afterEach(() => {
    delete document.documentElement.dataset.theme;
    delete window.scia;
  });

  it('names the theme on the page, where the stylesheet reads it', () => {
    wearTheme('ice');

    expect(document.documentElement.dataset.theme).toBe('ice');
  });

  it('tells the desktop shell when the theme changes, naming nothing', () => {
    const themeChanged = aShell();

    wearTheme('ice');

    expect(themeChanged).toHaveBeenCalledExactlyOnceWith();
  });

  it('says nothing for the theme the page already wears, as the engine served it', () => {
    document.documentElement.dataset.theme = 'ice';
    const themeChanged = aShell();

    wearTheme('ice');

    expect(themeChanged).not.toHaveBeenCalled();
  });

  it('names the theme on the page whatever the shell answers', async () => {
    aShell().mockRejectedValue(new Error('the engine is silent'));

    wearTheme('space');
    await Promise.resolve();

    expect(document.documentElement.dataset.theme).toBe('space');
  });
});
