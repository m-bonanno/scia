import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SciaBridge } from '@/lib/bridge.ts';
import { SupportScia } from './support-scia.tsx';

describe('SupportScia', () => {
  let openSupportPage: ReturnType<typeof vi.fn<SciaBridge['openSupportPage']>>;

  beforeEach(() => {
    openSupportPage = vi.fn<SciaBridge['openSupportPage']>(async () => undefined);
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
      themeChanged: vi.fn(async () => undefined),
      updateOffered: vi.fn(async () => null),
      onUpdateChanged: vi.fn(() => () => undefined),
      checkForUpdates: vi.fn(async (): Promise<unknown> => 'nothing'),
      restartToUpdate: vi.fn(async () => 'nothing'),
      showUpdateFile: vi.fn(async (): Promise<unknown> => false),
      openCodePage: vi.fn(async () => undefined),
      openSupportPage,
      reportProblem: vi.fn(async () => 'opened'),
      takeOpened: vi.fn(async () => null),
      onOpened: vi.fn(() => () => undefined),
      onCloseAsked: vi.fn(() => () => undefined),
      takeCloseQuestion: vi.fn(async () => null),
      closeWindow: vi.fn(async () => undefined),
      takeRowAsked: vi.fn(async () => null),
      onRowAsked: vi.fn(() => () => undefined),
    };
  });
  afterEach(() => {
    delete window.scia;
  });

  it('asks main to open the support page, naming nothing', async () => {
    render(<SupportScia />);

    await userEvent.click(screen.getByRole('button', { name: 'Support Scia' }));

    expect(openSupportPage).toHaveBeenCalledExactlyOnceWith();
  });

  it('opens the page again at a press made on purpose, once the burst of the first has ended', () => {
    render(<SupportScia />);
    const support = screen.getByRole('button', { name: 'Support Scia' });

    fireEvent.click(support, { detail: 1 });
    fireEvent.click(support, { detail: 1 });

    expect(openSupportPage).toHaveBeenCalledTimes(2);
  });

  it('says why to who comes back to it, and nothing before', async () => {
    openSupportPage.mockRejectedValueOnce(new Error('no browser'));
    render(<SupportScia />);
    const support = screen.getByRole('button', { name: 'Support Scia' });
    expect(support).not.toHaveAttribute('aria-describedby');

    await userEvent.click(support);

    await vi.waitFor(() => {
      expect(support).toHaveAccessibleDescription(
        'Scia could not open Ko-fi. Go to ko-fi.com/notsosnake.',
      );
    });
  });

  it('opens one page for a double click', () => {
    render(<SupportScia />);
    const support = screen.getByRole('button', { name: 'Support Scia' });

    fireEvent.click(support, { detail: 1 });
    fireEvent.click(support, { detail: 2 });

    expect(openSupportPage).toHaveBeenCalledOnce();
  });

  it('opens one page for Enter held down', async () => {
    render(<SupportScia />);
    screen.getByRole('button', { name: 'Support Scia' }).focus();

    await userEvent.keyboard('{Enter>5/}');

    expect(openSupportPage).toHaveBeenCalledOnce();
  });

  it('says where the page is when main could not open it', async () => {
    openSupportPage.mockRejectedValue(new Error('No browser.'));
    render(<SupportScia />);

    await userEvent.click(screen.getByRole('button', { name: 'Support Scia' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Scia could not open Ko-fi. Go to ko-fi.com/notsosnake.',
    );
  });

  it('forgets that it could not open the page at the next press', async () => {
    openSupportPage.mockRejectedValueOnce(new Error('No browser.'));
    render(<SupportScia />);
    const support = screen.getByRole('button', { name: 'Support Scia' });
    await userEvent.click(support);
    await screen.findByRole('alert');

    await userEvent.click(support);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // Settings stays mounted: what one visit said does not greet the next.
  it('forgets that it could not open the page when Settings closes and opens again', async () => {
    openSupportPage.mockRejectedValue(new Error('No browser.'));
    const { rerender } = render(<SupportScia />);
    await userEvent.click(screen.getByRole('button', { name: 'Support Scia' }));
    await screen.findByRole('alert');

    rerender(<></>);
    rerender(<SupportScia />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // Main answers when the system has handed the page over, which takes its own time: an answer is
  // said only while its ask is still the last one.
  it('does not greet the next visit with the failure of an ask made in the visit before', async () => {
    let refuse: (reason: Error) => void = () => undefined;
    openSupportPage.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        refuse = reject;
      }),
    );
    const { rerender } = render(<SupportScia />);
    await userEvent.click(screen.getByRole('button', { name: 'Support Scia' }));

    rerender(<></>);
    rerender(<SupportScia />);
    await act(async () => {
      refuse(new Error('No browser.'));
      await Promise.resolve();
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not say that the page was not opened under a later press that opened it', async () => {
    let refuse: (reason: Error) => void = () => undefined;
    openSupportPage.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        refuse = reject;
      }),
    );
    render(<SupportScia />);
    const support = screen.getByRole('button', { name: 'Support Scia' });
    // Two presses, each a burst of its own.
    fireEvent.click(support, { detail: 1 });
    fireEvent.click(support, { detail: 0 });
    expect(openSupportPage).toHaveBeenCalledTimes(2);

    await act(async () => {
      refuse(new Error('No browser.'));
      await Promise.resolve();
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('is not offered in a plain browser, which has no main to open the page', () => {
    delete window.scia;
    render(<SupportScia />);

    expect(screen.queryByRole('button', { name: 'Support Scia' })).not.toBeInTheDocument();
  });
});
