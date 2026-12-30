import {
  type AccountMagnet,
  ApiErrorCode,
  type IntegrationLeft,
  type SavedLink,
} from '@scia/contracts';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { AccountPage } from './account-page.tsx';
import { LEFT_STANDS_MS } from './use-account-left.ts';
import { RETRY_MS } from './use-asked.ts';
import { ACCOUNT_POLL_MS } from './use-account-magnets.ts';
import { api, ApiError } from '@/lib/api.ts';
import { NBSP } from '@/lib/format.ts';

const MIB = 1024 * 1024;
const holiday: AccountMagnet = {
  id: 7,
  name: 'Holiday films',
  stage: 'ready',
  totalBytes: 24 * MIB,
  downloadedBytes: 24 * MIB,
  bytesPerSecond: 0,
  addedAt: '2026-11-20T12:00:00.000Z',
};
const concert: AccountMagnet = {
  ...holiday,
  id: 8,
  name: 'Concert',
  stage: 'fetching',
  downloadedBytes: 12 * MIB,
  bytesPerSecond: MIB,
  addedAt: '2026-11-21T12:00:00.000Z',
};
const taken = [{ id: 7, refusal: null }];
const unavailable = () => new ApiError(502, ApiErrorCode.Unavailable, 'not answering');

const nowhere: ReadonlyMap<number, string> = new Map();

const premium: IntegrationLeft = {
  account: { name: 'ada', premium: true, premiumUntil: '2027-06-30T12:00:00.000Z' },
  limits: [],
};

const noLinks: ReadonlyMap<string, string> = new Map();

function page(inList = nowhere, linksInList = noLinks) {
  const spies = {
    tell: vi.fn(),
    onBack: vi.fn(),
    onAddTorrents: vi.fn(() => Promise.resolve()),
    onShow: vi.fn(),
    say: vi.fn(),
    onGesture: vi.fn(),
    onCopied: vi.fn(),
  };
  const drawn = (again: number, magnets = inList, links = linksInList) => (
    <AccountPage again={again} inList={magnets} linksInList={links} {...spies} />
  );
  const { rerender, unmount } = render(drawn(0));
  return {
    ...spies,
    unmount,
    region: () => screen.getByRole('region', { name: 'AllDebrid' }),
    settingsClosed: () => {
      rerender(drawn(1));
    },
    listed: (now: ReadonlyMap<number, string>) => {
      rerender(drawn(0, now));
    },
    linksListed: (now: ReadonlyMap<string, string>) => {
      rerender(drawn(0, inList, now));
    },
  };
}

function visibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.spyOn(api, 'integrationLeft').mockResolvedValue(premium);
  vi.spyOn(api, 'savedLinks').mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AccountPage', () => {
  it('says nothing while it first asks, but that it is asking once that takes a second', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let answer: (magnets: AccountMagnet[]) => void = () => undefined;
    vi.spyOn(api, 'accountMagnets').mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { region } = page();
    const status = within(region()).getByRole('status');

    expect(within(region()).queryByRole('treegrid')).not.toBeInTheDocument();
    expect(status).toHaveTextContent(/^$/);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(status).toHaveTextContent('Asking AllDebrid…');
    await act(async () => {
      answer([holiday]);
      await Promise.resolve();
    });

    expect(status).toHaveTextContent(/^$/);
  });

  it('draws the magnets in three groups, each with its count and newest first, and no empty one', async () => {
    const course = { ...holiday, id: 9, name: 'Course', addedAt: '2026-11-22T12:00:00.000Z' };
    const lost = { ...holiday, id: 10, name: 'Lost', stage: 'failed' as const };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'accountMagnets')
      .mockResolvedValueOnce([holiday, concert, lost, course])
      .mockResolvedValue([concert]);
    const { region } = page();
    await within(region()).findByText('Holiday films');
    const groups = () =>
      within(region())
        .getAllByRole('treegrid')
        .map((list) => [
          within(region()).getAllByRole('heading', { level: 2 })[
            within(region()).getAllByRole('treegrid').indexOf(list)
          ]?.textContent,
          ...within(list)
            .getAllByRole('row')
            .map((row) => row.querySelector('[dir="auto"]')?.textContent),
        ]);

    expect(groups()).toEqual([
      ['Ready magnets 2', 'Course', 'Holiday films'],
      ['Magnets being fetched 1', 'Concert'],
      ['Failed magnets 1', 'Lost'],
    ]);
    expect(within(region()).getByRole('treegrid', { name: 'Ready magnets 2' })).toBeVisible();

    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));
    expect(groups()).toEqual([['Magnets being fetched 1', 'Concert']]);
  });

  const films = (length: number) =>
    Array.from({ length }, (_, index) => ({
      ...holiday,
      id: index + 1,
      name: `Film ${String(index + 1)}`,
      addedAt: null,
    }));

  it('draws the first 20 of a group as large as an account holds, and says how many there are', async () => {
    vi.spyOn(api, 'accountMagnets').mockResolvedValue(films(1000));
    const { region } = page();

    expect(await within(region()).findByRole('button', { name: 'Show all 1,000' })).toBeVisible();
    expect(within(region()).getAllByRole('row')).toHaveLength(20);
  });

  it('draws all of a group at its button, the focus on the first new one', async () => {
    vi.spyOn(api, 'accountMagnets').mockResolvedValue(films(50));
    const { region } = page();
    const all = await within(region()).findByRole('button', { name: 'Show all 50' });

    await userEvent.click(all);

    const rows = within(region()).getAllByRole('row');
    expect(rows).toHaveLength(50);
    expect(rows[20]).toHaveFocus();
    expect(all).not.toBeInTheDocument();
  });

  it('has its tooltip on a name and a line that may be cut', async () => {
    vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday]);
    const { region } = page();

    const name = await within(region()).findByText('Holiday films');
    expect(name).toHaveAttribute('data-tip', '');
    expect(within(region()).getByText(/^24\.0\sMB$/)).toHaveAttribute('data-tip', '');
    // The name's opens for its button too: a tip is found by what names the control.
    const download = within(region()).getByRole('button', { name: 'Download Holiday films' });
    expect(download.getAttribute('aria-labelledby')?.split(' ')).toContain(name.id);
  });

  it('takes the focus to its heading when it opens, and goes back at Escape', async () => {
    vi.spyOn(api, 'accountMagnets').mockResolvedValue([]);
    const { region, onBack } = page();

    expect(within(region()).getByRole('heading', { name: 'AllDebrid' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');

    expect(onBack).toHaveBeenCalledOnce();
  });

  it('says the account has no magnets', async () => {
    vi.spyOn(api, 'accountMagnets').mockResolvedValue([]);
    const { region } = page();

    expect(
      await within(region()).findByText(
        'No magnets on the AllDebrid account. A magnet pasted in Scia is added to it.',
      ),
    ).toBeVisible();
  });

  it('says AllDebrid could not be asked, and keeps the list it had', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'accountMagnets')
      .mockResolvedValueOnce([holiday])
      .mockRejectedValue(unavailable());
    const { region } = page();
    await within(region()).findByText('Holiday films');

    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

    expect(
      within(region()).getByText(
        'AllDebrid could not be asked just now. This is the list from before.',
      ),
    ).toBeVisible();
    expect(within(region()).getByText('Holiday films')).toBeVisible();
  });

  it('says AllDebrid could not be asked when it has no list yet, and that it is no longer connected', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'accountMagnets')
      .mockRejectedValueOnce(unavailable())
      .mockRejectedValue(new ApiError(409, ApiErrorCode.ServiceNeeded, 'none'));
    const { region } = page();

    expect(
      await within(region()).findByText(
        'AllDebrid could not be asked just now. Scia asks again soon.',
      ),
    ).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));
    expect(
      within(region()).getByText('AllDebrid is no longer connected. Connect it in Settings.'),
    ).toBeVisible();
  });

  it('asks again at its pace while the window is visible, never while it is hidden, and at once when it shows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const asked = vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday]);
    page();
    await vi.waitFor(() => {
      expect(asked).toHaveBeenCalledTimes(1);
    });

    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));
    expect(asked).toHaveBeenCalledTimes(2);
    act(() => {
      visibility('hidden');
    });
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS * 4));
    expect(asked).toHaveBeenCalledTimes(2);
    act(() => {
      visibility('visible');
    });
    await vi.waitFor(() => {
      expect(asked).toHaveBeenCalledTimes(3);
    });
  });

  it('asks nothing more once it is closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const asked = vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday]);
    page().unmount();

    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS * 3));

    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('takes a ready magnet into the list at its Download, once however often it is pressed', async () => {
    vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday, concert]);
    const take = vi.spyOn(api, 'takeAccountMagnets').mockReturnValue(new Promise(() => undefined));
    const { region } = page();
    const download = await within(region()).findByRole('button', {
      name: 'Download Holiday films',
    });

    await userEvent.dblClick(download);
    download.focus();
    await userEvent.keyboard('{Enter>3/}');

    expect(take).toHaveBeenCalledExactlyOnceWith([7]);
    expect(download).toHaveAttribute('aria-disabled', 'true');
    await vi.waitFor(() => {
      expect(download).toHaveAttribute('aria-busy', 'true');
    });
    expect(download).toHaveFocus();
    // Only a ready one is offered.
    expect(within(region()).getAllByRole('button', { name: /^Download/ })).toHaveLength(1);
  });

  it('walks on with the arrows from a button that spins', async () => {
    vi.spyOn(api, 'accountMagnets').mockResolvedValue([
      holiday,
      { ...holiday, id: 8, name: 'Two' },
    ]);
    vi.spyOn(api, 'takeAccountMagnets').mockReturnValue(new Promise(() => undefined));
    const { region } = page();
    const download = await within(region()).findByRole('button', {
      name: 'Download Holiday films',
    });
    await userEvent.click(download);
    await vi.waitFor(() => {
      expect(download).toHaveAttribute('aria-busy', 'true');
    });
    expect(download).toHaveFocus();

    await userEvent.keyboard('{ArrowDown}');
    const next = within(region()).getByRole('row', { name: /^Two/ });
    expect(next).toHaveFocus();

    // And the selection's keys.
    await userEvent.keyboard(' ');
    expect(next).toHaveAttribute('aria-selected', 'true');
    download.focus();
    await userEvent.keyboard('{Escape}');
    expect(next).toHaveAttribute('aria-selected', 'false');
  });

  it('offers Download again once a read made after the press finds the magnet nowhere in the list', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const asked = vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday]);
    vi.spyOn(api, 'takeAccountMagnets').mockResolvedValue(taken);
    const { region } = page();
    const download = await within(region()).findByRole('button', {
      name: 'Download Holiday films',
    });
    await userEvent.click(download);
    expect(download).toHaveAttribute('aria-disabled', 'true');

    // Removed from Scia's list at once, before its row was heard of.
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

    await vi.waitFor(() => {
      expect(asked).toHaveBeenCalledTimes(2);
    });
    expect(download).not.toHaveAttribute('aria-disabled');
  });

  it('hands the focus to its heading when the row that held it leaves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'accountMagnets').mockResolvedValueOnce([holiday]).mockResolvedValue([]);
    const { region } = page();
    (await within(region()).findByRole('button', { name: 'Download Holiday films' })).focus();

    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

    await within(region()).findByText(
      'No magnets on the AllDebrid account. A magnet pasted in Scia is added to it.',
    );
    expect(within(region()).getByRole('heading', { name: 'AllDebrid' })).toHaveFocus();
  });

  // The window losing the activation blurs the focused control and leaves it the document's focus.
  it('hands the focus to its heading when the row that held it leaves while the window is in the background', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'accountMagnets').mockResolvedValueOnce([holiday]).mockResolvedValue([]);
    const { region } = page();
    const download = await within(region()).findByRole('button', {
      name: 'Download Holiday films',
    });
    download.focus();

    fireEvent.blur(download);
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

    await within(region()).findByText(/No magnets on the AllDebrid account/);
    expect(within(region()).getByRole('heading', { name: 'AllDebrid' })).toHaveFocus();
  });

  it('leaves a focus that moved elsewhere while the window was in the background', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'accountMagnets').mockResolvedValueOnce([holiday]).mockResolvedValue([]);
    const { region } = page();
    const download = await within(region()).findByRole('button', {
      name: 'Download Holiday films',
    });
    download.focus();

    // Chromium says nothing to the element a focus left while its window was behind another.
    const elsewhere = document.body.appendChild(document.createElement('input'));
    const unheard = (event: FocusEvent) => {
      event.stopImmediatePropagation();
    };
    window.addEventListener('focusout', unheard, true);
    elsewhere.focus();
    window.removeEventListener('focusout', unheard, true);
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

    await within(region()).findByText(/No magnets on the AllDebrid account/);
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
  });

  describe('what went wrong, each cause in its own words', () => {
    // Mended in Settings: asked about again when Settings closes.
    const mendedInSettings: [ApiErrorCode, string][] = [
      [
        ApiErrorCode.KeyRefused,
        'AllDebrid no longer accepts the key. In Settings, disconnect it and connect again.',
      ],
      [ApiErrorCode.ServiceNeeded, 'AllDebrid is no longer connected. Connect it in Settings.'],
    ];
    // Mended outside Scia: only a new read can see it.
    const mendedElsewhere: [ApiErrorCode, string][] = [
      [
        ApiErrorCode.KeyBlocked,
        'AllDebrid is blocking the key from here. If AllDebrid emailed you about a new sign-in, confirm it; otherwise check your network.',
      ],
      [ApiErrorCode.AccountBanned, 'AllDebrid says this account is banned.'],
      [
        ApiErrorCode.NetworkRefused,
        'AllDebrid does not serve this network: it refuses servers and some VPNs. Use it from another network.',
      ],
      [ApiErrorCode.NotPremium, 'AllDebrid fetches magnets for premium accounts only.'],
    ];
    const refusals = [...mendedInSettings, ...mendedElsewhere];

    it.each(mendedInSettings)(
      'says %s, and asks no more until Settings closes, also when the window is shown again',
      async (code, sentence) => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const asked = vi
          .spyOn(api, 'accountMagnets')
          .mockRejectedValue(new ApiError(422, code, 'refused'));
        const { settingsClosed } = page();

        await vi.waitFor(() => {
          expect(screen.getByRole('status')).toHaveTextContent(sentence);
        });
        await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS * 3));
        act(() => {
          visibility('hidden');
          visibility('visible');
        });
        await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS * 2));
        expect(asked).toHaveBeenCalledTimes(1);
        settingsClosed();
        await vi.waitFor(() => {
          expect(asked).toHaveBeenCalledTimes(2);
        });
      },
    );

    it.each(mendedElsewhere)(
      'says %s, keeps asking at its pace, and shows the list once the account answers again',
      async (code, sentence) => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        vi.spyOn(api, 'accountMagnets')
          .mockResolvedValueOnce([holiday])
          .mockRejectedValueOnce(new ApiError(422, code, 'refused'))
          .mockResolvedValue([holiday, concert]);
        const { region } = page();
        await within(region()).findByText('Holiday films');

        await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));
        await vi.waitFor(() => {
          expect(screen.getByRole('status')).toHaveTextContent(
            `${sentence} This is the list from before.`,
          );
        });
        await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

        expect(await within(region()).findByText('Concert')).toBeVisible();
        expect(screen.getByRole('status')).toHaveTextContent('');
      },
    );

    it.each(refusals)('says %s when Download meets it', async (code, sentence) => {
      vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday]);
      vi.spyOn(api, 'takeAccountMagnets').mockRejectedValue(new ApiError(422, code, 'refused'));
      const { region, tell } = page();

      await userEvent.click(
        await within(region()).findByRole('button', { name: 'Download Holiday films' }),
      );

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledWith(sentence);
      });
    });

    it('says nothing of AllDebrid when the engine did not answer, keeps the list, and asks again', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const asked = vi
        .spyOn(api, 'accountMagnets')
        .mockResolvedValueOnce([holiday])
        .mockRejectedValue(new TypeError('Failed to fetch'));
      const { region } = page();
      await within(region()).findByText('Holiday films');

      await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS * 2));

      expect(asked).toHaveBeenCalledTimes(3);
      expect(screen.getByRole('status')).toHaveTextContent('');
      expect(within(region()).getByText('Holiday films')).toBeVisible();
    });

    it('says Scia could not read the list when the engine failed on it, and asks again', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const asked = vi
        .spyOn(api, 'accountMagnets')
        .mockRejectedValue(new ApiError(500, ApiErrorCode.InternalError, 'failed'));
      page();

      await vi.waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(
          'Scia could not read the magnets of the account just now. Scia asks again soon.',
        );
      });
      await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));
      expect(asked).toHaveBeenCalledTimes(2);
    });
  });

  describe('when Settings closes while an ask is on its way', () => {
    function held() {
      let answer: (outcome: AccountMagnet[] | Error) => void = () => undefined;
      return {
        promise: new Promise<AccountMagnet[]>((resolve, reject) => {
          answer = (outcome) => {
            if (outcome instanceof Error) reject(outcome);
            else resolve(outcome);
          };
        }),
        answer: (outcome: AccountMagnet[] | Error) => {
          answer(outcome);
        },
      };
    }
    const refused = () => new ApiError(422, ApiErrorCode.KeyRefused, 'refused');

    it.each([
      ['a list, and the newer a refusal', [holiday], refused(), /no longer accepts the key/],
      ['a refusal, and the newer a list', refused(), [holiday], /^$/],
    ] as const)(
      'asks once more after it, and keeps only the newer answer: the older %s',
      async (_, older, newer, status) => {
        const first = held();
        const second = held();
        const asked = vi
          .spyOn(api, 'accountMagnets')
          .mockReturnValueOnce(first.promise)
          .mockReturnValueOnce(second.promise);
        const { settingsClosed } = page();
        settingsClosed();
        expect(asked).toHaveBeenCalledTimes(1);

        await act(async () => {
          first.answer(older instanceof Error ? older : [...older]);
          await Promise.resolve();
        });
        await vi.waitFor(() => {
          expect(asked).toHaveBeenCalledTimes(2);
        });
        // The older answer is not drawn: neither its list nor its refusal.
        expect(screen.getByRole('status')).toHaveTextContent(/^$/);
        expect(screen.queryAllByRole('row')).toEqual([]);
        await act(async () => {
          second.answer(newer instanceof Error ? newer : [...newer]);
          await Promise.resolve();
        });

        await vi.waitFor(() => {
          expect(screen.getByRole('status')).toHaveTextContent(status);
        });
        expect(screen.queryAllByRole('row')).toHaveLength(newer instanceof Error ? 0 : 1);
      },
    );
  });

  it('asks nothing more when the window is hidden while an ask is on its way', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let answer: (magnets: AccountMagnet[]) => void = () => undefined;
    const asked = vi
      .spyOn(api, 'accountMagnets')
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      )
      .mockResolvedValue([holiday]);
    page();

    act(() => {
      visibility('hidden');
    });
    await act(async () => {
      answer([holiday]);
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS * 3));

    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('says AllDebrid could not be asked when Download meets it, and that Scia could not read an answer', async () => {
    vi.spyOn(api, 'accountMagnets')
      .mockResolvedValueOnce([holiday])
      .mockRejectedValue(new ZodError([]));
    vi.spyOn(api, 'takeAccountMagnets').mockRejectedValue(unavailable());
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { region, tell } = page();

    await userEvent.click(
      await within(region()).findByRole('button', { name: 'Download Holiday films' }),
    );
    await vi.waitFor(() => {
      expect(tell).toHaveBeenCalledWith(
        'AllDebrid could not be asked just now. Try again in a moment.',
      );
    });
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

    await vi.waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Scia could not read the magnets of the account just now. This is the list from before.',
      );
    });
  });

  it('says its state in a status region that is always there', async () => {
    let answer: (magnets: AccountMagnet[]) => void = () => undefined;
    vi.spyOn(api, 'accountMagnets').mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { region } = page();
    const status = within(region()).getByRole('status');

    expect(status).toHaveTextContent('');
    await act(async () => {
      answer([]);
      await Promise.resolve();
    });
    expect(within(region()).getByRole('status')).toBe(status);
    expect(status).toHaveTextContent('No magnets on the AllDebrid account.');
  });

  it('leaves the focus where a click sent it, out of the page, when a read comes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday]);
    vi.spyOn(api, 'takeAccountMagnets').mockReturnValue(new Promise(() => undefined));
    const { region } = page();
    await userEvent.click(
      await within(region()).findByRole('button', { name: 'Download Holiday films' }),
    );

    await userEvent.click(within(region()).getByText(/^Premium until/));
    expect(document.body).toHaveFocus();
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

    expect(document.body).toHaveFocus();
  });

  it('keeps Download pressed while its request is on its way, also across a read', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let readLate: (magnets: AccountMagnet[]) => void = () => undefined;
    vi.spyOn(api, 'accountMagnets')
      .mockResolvedValueOnce([holiday])
      .mockReturnValueOnce(
        new Promise((resolve) => {
          readLate = resolve;
        }),
      )
      .mockResolvedValue([holiday]);
    const take = vi.spyOn(api, 'takeAccountMagnets').mockReturnValue(new Promise(() => undefined));
    const { region } = page();
    const download = await within(region()).findByRole('button', {
      name: 'Download Holiday films',
    });
    // A read is on its way when Download is pressed; it answers that the magnet is not taken.
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

    fireEvent.click(download);
    await act(async () => {
      readLate([holiday]);
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));
    fireEvent.click(download);

    expect(download).toHaveAttribute('aria-disabled', 'true');
    expect(take).toHaveBeenCalledOnce();
  });

  it('asks once when the window is hidden and shown again quickly, and never twice at once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let answer: (magnets: AccountMagnet[]) => void = () => undefined;
    const asked = vi.spyOn(api, 'accountMagnets').mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    asked.mockResolvedValue([holiday]);
    page();
    // Shown again while its first ask is on its way: no second ask beside it.
    act(() => {
      visibility('hidden');
      visibility('visible');
    });
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(asked).toHaveBeenCalledTimes(1);
    await act(async () => {
      answer([holiday]);
      await Promise.resolve();
    });

    for (let times = 0; times < 3; times += 1) {
      act(() => {
        visibility('hidden');
        visibility('visible');
      });
      await act(() => vi.advanceTimersByTimeAsync(100));
    }

    expect(asked).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('keeps Download pressed when its request settles while a read begun before is on its way', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let readLate: (magnets: AccountMagnet[]) => void = () => undefined;
    vi.spyOn(api, 'accountMagnets')
      .mockResolvedValueOnce([holiday])
      .mockReturnValueOnce(
        new Promise((resolve) => {
          readLate = resolve;
        }),
      )
      .mockResolvedValue([holiday]);
    let settle: () => void = () => undefined;
    vi.spyOn(api, 'takeAccountMagnets').mockReturnValue(
      new Promise((resolve) => {
        settle = () => {
          resolve(taken);
        };
      }),
    );
    const { region } = page();
    const download = await within(region()).findByRole('button', {
      name: 'Download Holiday films',
    });
    fireEvent.click(download);
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

    // Taken while that read was on its way: it does not know of it yet.
    await act(async () => {
      settle();
      await Promise.resolve();
    });
    await act(async () => {
      readLate([holiday]);
      await Promise.resolve();
    });

    expect(download).toHaveAttribute('aria-disabled', 'true');
  });

  it('leaves the focus on the page when the row that held it leaves after a click sent it there', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'accountMagnets').mockResolvedValueOnce([holiday]).mockResolvedValue([]);
    const { region } = page();
    (await within(region()).findByRole('button', { name: 'Download Holiday films' })).focus();

    await userEvent.click(within(region()).getByText(/^Premium until/));
    await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

    await within(region()).findByText(/No magnets on the AllDebrid account/);
    expect(document.body).toHaveFocus();
  });

  it('says that a magnet is in the list, with no numbers, and leads to its row at Show', async () => {
    vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday, concert]);
    const { region, onShow } = page(
      new Map([
        [7, 'group:g1'],
        [8, 'magnet:m2'],
      ]),
    );
    const show = await within(region()).findByRole('button', { name: 'Show Holiday films' });
    const rows = within(region()).getAllByRole('row');

    expect(rows.map((row) => row.textContent)).toEqual([
      'Holiday filmsIn Scia’s listShow',
      'ConcertIn Scia’s listShow',
    ]);
    await userEvent.click(show);

    expect(onShow).toHaveBeenCalledExactlyOnceWith('group:g1');
  });

  it('turns Download into Show once the list has the magnet, the focus kept, and presses it once', async () => {
    vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday]);
    const take = vi.spyOn(api, 'takeAccountMagnets').mockResolvedValue(taken);
    const { region, listed, onShow } = page();
    const download = await within(region()).findByRole('button', {
      name: 'Download Holiday films',
    });

    download.focus();
    fireEvent.click(download, { detail: 1 });
    listed(new Map([[7, 'magnet:m1']]));
    // The rest of a double click, and of an Enter held down.
    fireEvent.click(download, { detail: 2 });
    expect(fireEvent.keyDown(download, { key: 'Enter', repeat: true })).toBe(false);

    expect(download).toHaveAccessibleName('Show Holiday films');
    expect(download).toHaveFocus();
    expect(download).not.toHaveAttribute('aria-disabled');
    expect(take).toHaveBeenCalledOnce();
    expect(onShow).not.toHaveBeenCalled();
  });

  it('says why a magnet was not taken, and offers it again', async () => {
    vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday]);
    vi.spyOn(api, 'takeAccountMagnets').mockResolvedValue([{ id: 7, refusal: 'GONE' }]);
    const { region, tell } = page();
    const download = await within(region()).findByRole('button', {
      name: 'Download Holiday films',
    });

    await userEvent.click(download);

    await vi.waitFor(() => {
      expect(tell).toHaveBeenCalledWith('This magnet is no longer on the AllDebrid account.');
    });
    expect(download).not.toHaveAttribute('aria-disabled');
  });

  describe('what the account has left', () => {
    const GIB = 1024 ** 3;
    const holding = (left: IntegrationLeft) => {
      vi.spyOn(api, 'accountMagnets').mockResolvedValue([holiday]);
      vi.spyOn(api, 'integrationLeft').mockResolvedValue(left);
      return page().region();
    };

    it.each([
      [premium.account, 'Premium until Jun 30, 2027'],
      [{ name: 'bob', premium: false, premiumUntil: null }, 'Not premium'],
      [{ name: 'eve', premium: true, premiumUntil: null }, 'Premium'],
    ])('says of the account %o: %s', async (account, said) => {
      const region = holding({ account, limits: [] });

      expect(await within(region).findByText(said)).toBeVisible();
      expect(within(region).queryByText('Left today')).not.toBeInTheDocument();
    });

    it('says what is left at each host with a daily limit, the nearest its end first', async () => {
      const region = holding({
        ...premium,
        limits: [
          { host: 'bighost', unit: 'bytes', left: 20 * GIB, most: 20 * GIB },
          { host: 'megafile', unit: 'downloads', left: 3, most: 10 },
          { host: 'nomost', unit: 'downloads', left: 1, most: null },
          { host: 'onefile', unit: 'bytes', left: 12 * GIB, most: 20 * GIB },
          { host: 'spent', unit: 'bytes', left: 0, most: 20 * GIB },
        ],
      });

      const limits = await within(region).findByRole('list', { name: 'Left today' });
      expect(
        within(limits)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual([
        'spent used up',
        'nomost 1 download',
        'megafile 3 of 10 downloads',
        `onefile 12.0${NBSP}GB of 20.0${NBSP}GB`,
        `bighost 20.0${NBSP}GB of 20.0${NBSP}GB`,
      ]);
    });

    it('draws eight hosts, and the rest when it is asked for', async () => {
      const region = holding({
        ...premium,
        limits: Array.from({ length: 12 }, (_, at) => ({
          host: `host${String(at)}`,
          unit: 'downloads' as const,
          left: at + 1,
          most: 20,
        })),
      });
      const limits = await within(region).findByRole('list', { name: 'Left today' });
      expect(within(limits).getAllByRole('listitem')).toHaveLength(8);

      await userEvent.click(within(region).getByRole('button', { name: 'Show all 12' }));

      expect(within(limits).getAllByRole('listitem')).toHaveLength(12);
      expect(within(limits).getAllByRole('listitem')[8]).toHaveFocus();
    });

    describe('and when it is asked', () => {
      const used: IntegrationLeft = {
        ...premium,
        limits: [{ host: 'spent', unit: 'bytes', left: 0, most: 20 * GIB }],
      };
      const STEP_MS = 100;
      const NOT_SAID = /did not say what the account has left today/;
      const later = <T,>(ms: number, value: T) =>
        // eslint-disable-next-line scia/no-fixed-sleep -- the answer's own delay, on a clock the spec moves
        new Promise<T>((resolve) => {
          setTimeout(() => {
            resolve(value);
          }, ms);
        });
      // A step at a time: what one draws, such as a wait it begins, is there for the next.
      const pass = async (ms: number) => {
        for (let passed = 0; passed <= ms; passed += STEP_MS) {
          await act(() => vi.advanceTimersByTimeAsync(Math.min(STEP_MS, ms - passed)));
        }
      };
      beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        vi.spyOn(api, 'accountMagnets').mockImplementation(() => Promise.resolve([holiday]));
      });

      it('draws the magnets with them, waiting a second from the magnets’ own answer at most', async () => {
        vi.spyOn(api, 'accountMagnets').mockImplementation(() => later(1200, [holiday]));
        vi.spyOn(api, 'integrationLeft').mockReturnValueOnce(later(1500, used));
        const slow = page();
        const magnet = () => within(slow.region()).queryByText('Holiday films');
        await pass(1400);
        expect(magnet()).not.toBeInTheDocument();
        await pass(200);
        expect(magnet()).toBeVisible();
        expect(within(slow.region()).getByText('used up')).toBeVisible();
        slow.unmount();

        vi.spyOn(api, 'integrationLeft').mockReturnValue(new Promise(() => undefined));
        const { region } = page();
        await pass(2100);
        expect(within(region()).queryByText('Holiday films')).not.toBeInTheDocument();
        await pass(200);
        expect(within(region()).getByText('Holiday films')).toBeVisible();
      });

      it('says so when the service does not say, and asks again a minute after, one at a time', async () => {
        const left = vi.spyOn(api, 'integrationLeft').mockRejectedValueOnce(unavailable());
        // Slower than the magnets are asked: none replaces the one on its way.
        left.mockImplementation(() => later(3 * ACCOUNT_POLL_MS, used));
        const { region } = page();
        await pass(0);
        expect(within(region()).getByText('Holiday films')).toBeVisible();
        expect(within(region()).getByText(NOT_SAID)).toBeVisible();

        await pass(RETRY_MS - ACCOUNT_POLL_MS);
        expect(left).toHaveBeenCalledTimes(1);
        await pass(6 * ACCOUNT_POLL_MS);

        expect(left).toHaveBeenCalledTimes(2);
        expect(within(region()).getByText('Premium until Jun 30, 2027')).toBeVisible();
        expect(within(region()).getByText('used up')).toBeVisible();
        expect(within(region()).queryByText(NOT_SAID)).not.toBeInTheDocument();
      });

      it('asks again when Settings closes, and keeps the limits an answer leaves out', async () => {
        const left = vi
          .spyOn(api, 'integrationLeft')
          .mockResolvedValueOnce(used)
          .mockResolvedValueOnce({
            account: { name: 'ada', premium: true, premiumUntil: null },
            limits: null,
          })
          .mockRejectedValue(unavailable());
        const { region, settingsClosed } = page();
        await pass(0);

        settingsClosed();
        await pass(0);

        expect(left).toHaveBeenCalledTimes(2);
        expect(within(region()).getByText('Premium')).toBeVisible();
        expect(within(region()).getByText('used up')).toBeVisible();
        await pass(RETRY_MS + ACCOUNT_POLL_MS);
        expect(left).toHaveBeenCalledTimes(3);
        expect(within(region()).getByText('used up')).toBeVisible();
      });

      it('says no limit is known when only they are not said', async () => {
        vi.spyOn(api, 'integrationLeft').mockResolvedValue({ ...premium, limits: null });
        const { region } = page();
        await pass(0);

        expect(within(region()).getByText('Premium until Jun 30, 2027')).toBeVisible();
        expect(within(region()).getByText(NOT_SAID)).toBeVisible();
      });

      it('asks nothing while the window is hidden, and says the day’s when it is shown the next', async () => {
        const left = vi
          .spyOn(api, 'integrationLeft')
          .mockResolvedValueOnce(used)
          .mockResolvedValue(premium);
        const { region } = page();
        await pass(LEFT_STANDS_MS - ACCOUNT_POLL_MS);
        expect(left).toHaveBeenCalledTimes(1);
        visibility('hidden');
        await act(() => vi.advanceTimersByTimeAsync(12 * 60 * 60_000));
        expect(left).toHaveBeenCalledTimes(1);

        visibility('visible');
        await pass(ACCOUNT_POLL_MS);

        expect(left).toHaveBeenCalledTimes(2);
        expect(within(region()).queryByText('used up')).not.toBeInTheDocument();
      });
    });
  });

  describe('a magnet deleted and started again (#594)', () => {
    const lost: AccountMagnet = { ...holiday, id: 10, name: 'Lost', stage: 'failed' };
    const onTheAccount = (...magnets: AccountMagnet[]) =>
      vi.spyOn(api, 'accountMagnets').mockImplementation(() => Promise.resolve(magnets));
    const button = (region: HTMLElement, name: string) =>
      within(region).findByRole('button', { name });

    it('deletes a magnet at the second press, and never at one', async () => {
      const listed = onTheAccount(holiday, concert);
      const remove = vi.spyOn(api, 'deleteAccountMagnets').mockImplementation(([id]) => {
        onTheAccount(concert);
        return Promise.resolve([{ id: id ?? 0, refusal: null }]);
      });
      const { region, tell } = page();
      (await button(region(), 'Delete Holiday films')).focus();

      // Held down, Enter repeats: it asks, and does not answer.
      await userEvent.keyboard('{Enter>4/}');
      expect(remove).not.toHaveBeenCalled();
      expect(await button(region(), 'Delete from AllDebrid Holiday films')).toHaveFocus();
      const asked = listed.mock.calls.length;
      await userEvent.keyboard('{Enter}');

      expect(remove).toHaveBeenCalledExactlyOnceWith([7]);
      await vi.waitFor(() => {
        expect(within(region()).queryByText('Holiday films')).not.toBeInTheDocument();
      });
      // Asked again at once, not at the next turn.
      expect(vi.mocked(api.accountMagnets).mock.calls.length).toBeGreaterThan(asked);
      expect(tell).not.toHaveBeenCalled();
    });

    it('does not delete with the two clicks of a double click', async () => {
      onTheAccount(holiday);
      const remove = vi.spyOn(api, 'deleteAccountMagnets');
      const { region } = page();

      await userEvent.dblClick(await button(region(), 'Delete Holiday films'));

      expect(remove).not.toHaveBeenCalled();
      expect(await button(region(), 'Delete from AllDebrid Holiday films')).toBeVisible();
    });

    it('starts a failed magnet again at one press, and offers it on a failed one alone', async () => {
      onTheAccount(holiday, concert, lost);
      const restart = vi.spyOn(api, 'restartAccountMagnets').mockImplementation(([id]) => {
        onTheAccount(holiday, concert, { ...lost, stage: 'fetching' });
        return Promise.resolve([{ id: id ?? 0, refusal: null }]);
      });
      const { region } = page();
      expect(await within(region()).findAllByRole('button', { name: /^Start again/ })).toHaveLength(
        1,
      );

      await userEvent.click(await button(region(), 'Start again Lost'));

      expect(restart).toHaveBeenCalledExactlyOnceWith([10]);
      expect(await within(region()).findByText('Magnets being fetched 2')).toBeVisible();
      expect(within(region()).queryByRole('button', { name: /^Start again/ })).toBeNull();
    });

    it('offers neither for a magnet in Scia’s list, but the way to it', async () => {
      onTheAccount(holiday, lost);
      const { region } = page(
        new Map([
          [7, 'd1'],
          [10, 'm1'],
        ]),
      );
      await button(region(), 'Show Holiday films');

      expect(
        within(region())
          .getAllByRole('row')
          .flatMap((row) => within(row).getAllByRole('button'))
          .map((each) => each.textContent),
      ).toEqual(['Show', 'Show']);
    });

    it.each([
      ['GONE', 'This magnet is no longer on the AllDebrid account.'],
      ['NOT_FAILED', 'AllDebrid is already fetching this magnet, or has it ready.'],
      ['IN_LIST', 'This magnet is in Scia’s list. Remove it there first.'],
      ['NOT_DONE', 'AllDebrid could not be asked just now. Try again in a moment.'],
    ] as const)(
      'says why the account did not change (%s), and offers it again',
      async (refusal, said) => {
        onTheAccount(lost);
        vi.spyOn(api, 'restartAccountMagnets').mockResolvedValue([{ id: 10, refusal }]);
        const { region, tell } = page();

        await userEvent.click(await button(region(), 'Start again Lost'));

        await vi.waitFor(() => {
          expect(tell).toHaveBeenCalledExactlyOnceWith(said);
        });
        expect(await button(region(), 'Start again Lost')).not.toHaveAttribute('aria-disabled');
      },
    );

    it('does nothing more to a magnet while what was asked of it is on its way', async () => {
      onTheAccount(holiday);
      let refuse: (error: Error) => void = () => undefined;
      const remove = vi.spyOn(api, 'deleteAccountMagnets').mockReturnValue(
        new Promise((_, reject) => {
          refuse = reject;
        }),
      );
      const take = vi.spyOn(api, 'takeAccountMagnets');
      const { region, tell } = page();
      const deleting = await button(region(), 'Delete Holiday films');
      await userEvent.click(deleting);
      await userEvent.click(deleting);

      expect(deleting).toHaveFocus();
      expect(deleting).toHaveAttribute('aria-disabled', 'true');
      await userEvent.click(deleting);
      await userEvent.click(deleting);
      await userEvent.click(await button(region(), 'Download Holiday films'));
      expect(remove).toHaveBeenCalledTimes(1);
      expect(take).not.toHaveBeenCalled();
      // The one pressed, of the two that do nothing.
      await vi.waitFor(() => {
        expect(deleting).toHaveAttribute('aria-busy', 'true');
      });
      expect(await button(region(), 'Download Holiday films')).not.toHaveAttribute('aria-busy');
      await act(async () => {
        refuse(unavailable());
        await Promise.resolve();
      });

      expect(tell).toHaveBeenCalledWith(
        'AllDebrid could not be asked just now. Try again in a moment.',
      );
      expect(deleting).not.toHaveAttribute('aria-disabled', 'true');
    });

    it('hands the focus of a deleted magnet to the next one’s Delete, else the one before', async () => {
      const three = [
        holiday,
        { ...holiday, id: 8, name: 'Second' },
        { ...holiday, id: 9, name: 'Third' },
      ];
      let left: AccountMagnet[] = three;
      vi.spyOn(api, 'accountMagnets').mockImplementation(() => Promise.resolve(left));
      vi.spyOn(api, 'deleteAccountMagnets').mockImplementation(([id]) => {
        left = left.filter((magnet) => magnet.id !== id);
        return Promise.resolve([{ id: id ?? 0, refusal: null }]);
      });
      const { region } = page();
      (await button(region(), 'Delete Second')).focus();

      await userEvent.keyboard('{Enter}');
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => {
        expect(within(region()).getByRole('button', { name: 'Delete Third' })).toHaveFocus();
      });
      await userEvent.keyboard('{Enter}');
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => {
        expect(
          within(region()).getByRole('button', { name: 'Delete Holiday films' }),
        ).toHaveFocus();
      });
      await userEvent.keyboard('{Enter}');
      await userEvent.keyboard('{Enter}');

      await vi.waitFor(() => {
        expect(within(region()).getByRole('heading', { name: 'AllDebrid' })).toHaveFocus();
      });
    });

    it('passes a row with no Delete by, when it hands the focus of a deleted one on', async () => {
      const three = [
        holiday,
        { ...holiday, id: 8, name: 'Second' },
        { ...holiday, id: 9, name: 'Third' },
      ];
      let left: AccountMagnet[] = three;
      vi.spyOn(api, 'accountMagnets').mockImplementation(() => Promise.resolve(left));
      vi.spyOn(api, 'deleteAccountMagnets').mockImplementation(([id]) => {
        left = left.filter((magnet) => magnet.id !== id);
        return Promise.resolve([{ id: id ?? 0, refusal: null }]);
      });
      const { region } = page(new Map([[8, 'd1']]));
      (await button(region(), 'Delete Holiday films')).focus();

      await userEvent.keyboard('{Enter}');
      await userEvent.keyboard('{Enter}');

      await vi.waitFor(() => {
        expect(within(region()).getByRole('button', { name: 'Delete Third' })).toHaveFocus();
      });
    });

    // The press that answers the question must not land on another magnet's Delete.
    it('follows a magnet that changes group with its focus, and asks again there', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const other: AccountMagnet = { ...concert, id: 9, name: 'Other' };
      onTheAccount(concert, other);
      const remove = vi.spyOn(api, 'deleteAccountMagnets');
      const { region } = page();
      (await button(region(), 'Delete Concert')).focus();
      await user.keyboard('{Enter}');

      onTheAccount({ ...concert, stage: 'ready' }, other);
      await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));
      expect(within(region()).getByRole('button', { name: 'Delete Concert' })).toHaveFocus();
      await user.keyboard('{Enter}');

      expect(remove).not.toHaveBeenCalled();
      expect(await button(region(), 'Delete from AllDebrid Concert')).toHaveFocus();
    });

    it('hands the focus of a magnet that left by itself to the heading, never to another Delete', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      onTheAccount(holiday, { ...holiday, id: 9, name: 'Other' });
      const { region } = page();
      (await button(region(), 'Delete Holiday films')).focus();

      onTheAccount({ ...holiday, id: 9, name: 'Other' });
      await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));

      expect(within(region()).queryByText('Holiday films')).not.toBeInTheDocument();
      expect(within(region()).getByRole('heading', { name: 'AllDebrid' })).toHaveFocus();
    });

    it('leaves the focus on the row of a magnet started again, which has nothing more to press there', async () => {
      onTheAccount(lost);
      vi.spyOn(api, 'restartAccountMagnets').mockImplementation(([id]) => {
        onTheAccount({ ...lost, stage: 'fetching' });
        return Promise.resolve([{ id: id ?? 0, refusal: null }]);
      });
      const { region } = page();
      (await button(region(), 'Start again Lost')).focus();
      await userEvent.keyboard('{Enter}');

      await within(region()).findByText('Magnets being fetched 1');
      expect(within(region()).getByRole('row')).toHaveFocus();
      // Free with the read that showed it, not a turn later.
      expect(await button(region(), 'Delete Lost')).not.toHaveAttribute('aria-disabled', 'true');
    });

    it('reads the account again at once also when the answer was lost', async () => {
      const listed = onTheAccount(holiday);
      vi.spyOn(api, 'deleteAccountMagnets').mockImplementation(() => {
        onTheAccount();
        return Promise.reject(unavailable());
      });
      const { region, tell } = page();
      const deleting = await button(region(), 'Delete Holiday films');
      expect(listed).toHaveBeenCalledTimes(1);
      await userEvent.click(deleting);
      await userEvent.click(deleting);

      await within(region()).findByText(/No magnets on the AllDebrid account/);
      expect(tell).toHaveBeenCalledOnce();
    });

    it('goes on asking once an ask of its own is answered after a refusal that stopped it', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const listed = onTheAccount(holiday);
      const { region } = page();
      const deleting = await button(region(), 'Delete Holiday films');
      listed.mockRejectedValueOnce(new ApiError(422, ApiErrorCode.KeyRefused, 'refused'));
      await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));
      vi.spyOn(api, 'deleteAccountMagnets').mockResolvedValue([{ id: 7, refusal: 'NOT_DONE' }]);
      await user.click(deleting);
      await user.click(deleting);
      const asked = listed.mock.calls.length;

      await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS + 100));

      expect(listed.mock.calls.length).toBeGreaterThan(asked);
    });
  });

  describe('the links saved on the account (#595)', () => {
    const archive: SavedLink = {
      link: 'https://www.onefile.example/archive',
      name: 'archive.zip',
      size: 2 * MIB,
      savedAt: '2026-11-20T12:00:00.000Z',
    };
    const video: SavedLink = {
      link: 'https://www.videos.example/watch?v=1',
      name: null,
      size: null,
      savedAt: '2026-11-21T12:00:00.000Z',
    };
    const saved = (...links: SavedLink[]) => vi.spyOn(api, 'savedLinks').mockResolvedValue(links);
    const rows = async (region: HTMLElement) =>
      within(await within(region).findByRole('treegrid', { name: /^Saved links/ })).getAllByRole(
        'row',
      );
    const openField = async (region: HTMLElement) => {
      await userEvent.click(within(region).getByRole('button', { name: 'Save links' }));
      return screen.findByRole('textbox', { name: 'Links to save on AllDebrid' });
    };
    beforeEach(() => {
      vi.spyOn(api, 'accountMagnets').mockResolvedValue([]);
    });

    it('are drawn newest first, a video’s page by its address and with no size', async () => {
      saved(archive, video);
      const { region } = page();

      expect((await rows(region())).map((row) => row.textContent)).toEqual([
        expect.stringMatching(
          /^videos\.example\/watch\?v=1videos\.example · Saved Nov 21, 2026/,
        ) as string,
        expect.stringMatching(
          new RegExp(`^archive\\.zip2\\.0${NBSP}MB · onefile\\.example · Saved Nov 20, 2026`),
        ) as string,
      ]);
      expect(within(region()).getByRole('treegrid', { name: 'Saved links 2' })).toBeVisible();
    });

    it('are read when the page opens and Settings closes, not at every turn of the magnets', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const read = saved(archive);
      const { region, settingsClosed } = page();
      await rows(region());

      await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS * 3));
      expect(read).toHaveBeenCalledOnce();
      settingsClosed();
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(read).toHaveBeenCalledTimes(2);
    });

    it('are asked for again a minute after no answer, which is said', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const read = saved(archive);
      read.mockRejectedValueOnce(unavailable());
      const { region } = page();
      expect(await within(region()).findByText(/did not say which links are saved/)).toBeVisible();

      await act(() => vi.advanceTimersByTimeAsync(RETRY_MS - ACCOUNT_POLL_MS));
      expect(read).toHaveBeenCalledOnce();
      for (let turns = 0; turns < 3; turns += 1) {
        await act(() => vi.advanceTimersByTimeAsync(ACCOUNT_POLL_MS));
      }

      expect(await rows(region())).toHaveLength(1);
      expect(within(region()).queryByText(/did not say which links/)).not.toBeInTheDocument();
    });

    it('are shown once saved, the newest last so that it is sure to be in sight (#854)', async () => {
      const shown: (string | null)[] = [];
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
        shown.push(this.getAttribute('data-row'));
      });
      const read = saved(archive);
      vi.spyOn(api, 'saveLink').mockResolvedValue();
      const { region } = page();
      await rows(region());
      const field = await openField(region());
      const at = (link: string, savedAt: string) => ({ link, name: null, size: null, savedAt });
      const older = at('https://www.onefile.example/older', '2026-12-30T10:00:00.000Z');
      const newer = at('https://www.onefile.example/newer', '2026-12-30T10:00:01.000Z');
      read.mockResolvedValue([archive, older, newer]);
      shown.length = 0;

      await userEvent.type(field, `${older.link} ${newer.link}{Enter}`);

      expect(await rows(region())).toHaveLength(3);
      await vi.waitFor(() => {
        expect(shown).toHaveLength(2);
      });
      expect(shown[0]).toContain(older.link);
      expect(shown[1]).toContain(newer.link);
    });

    it('are not shown by an answer that comes long after they were saved', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
      const read = saved(archive);
      vi.spyOn(api, 'saveLink').mockResolvedValue();
      const { region } = page();
      await rows(region());
      const field = await openField(region());
      read.mockRejectedValueOnce(unavailable());
      read.mockResolvedValue([archive, video]);

      await userEvent.type(field, `${video.link}{Enter}`);
      await vi.waitFor(() => {
        expect(read).toHaveBeenCalledTimes(2);
      });
      scrolled.mockClear();
      await act(() => vi.advanceTimersByTimeAsync(RETRY_MS + ACCOUNT_POLL_MS));

      expect(await rows(region())).toHaveLength(2);
      expect(scrolled).not.toHaveBeenCalled();
    });

    it('become downloads as if pasted, stay on the page and stay saved', async () => {
      saved(archive);
      const add = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      const { region, linksListed, onShow, onBack } = page();
      const button = await within(region()).findByRole('button', { name: 'Download archive.zip' });

      await userEvent.click(button);

      expect(add).toHaveBeenCalledExactlyOnceWith([archive.link]);
      // It opened into several files, or its row has not come yet: the list is where it is.
      await vi.waitFor(() => {
        expect(button).toHaveAccessibleName('Show archive.zip');
      });
      expect((await rows(region()))[0]).toHaveTextContent('In Scia’s list');
      await userEvent.click(button);
      expect(onBack).toHaveBeenCalledOnce();

      linksListed(new Map([[archive.link, 'download:d1']]));
      await userEvent.click(button);
      expect(onShow).toHaveBeenCalledExactlyOnceWith('download:d1');
    });

    it('are deleted at the second press, also while in Scia’s list, and read again', async () => {
      const read = saved(archive, video);
      const remove = vi.spyOn(api, 'deleteSavedLinks').mockResolvedValue(undefined);
      const { region } = page(nowhere, new Map([[archive.link, 'download:d1']]));
      (await within(region()).findByRole('button', { name: 'Delete archive.zip' })).focus();

      await userEvent.keyboard('{Enter}');
      expect(remove).not.toHaveBeenCalled();
      read.mockResolvedValue([video]);
      await userEvent.keyboard('{Enter}');

      expect(remove).toHaveBeenCalledExactlyOnceWith([archive.link]);
      await vi.waitFor(() => {
        expect(within(region()).queryByText('archive.zip')).not.toBeInTheDocument();
      });
      expect(read).toHaveBeenCalledTimes(2);
      expect(
        within(region()).getByRole('button', { name: 'Delete videos.example/watch?v=1' }),
      ).toHaveFocus();
    });

    it('say why one was not deleted, and keep it while AllDebrid has it', async () => {
      const read = saved(archive);
      vi.spyOn(api, 'deleteSavedLinks').mockRejectedValue(unavailable());
      const { region, tell } = page();
      const button = await within(region()).findByRole('button', { name: 'Delete archive.zip' });
      await userEvent.click(button);
      await userEvent.click(button);

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(
          'AllDebrid could not be asked just now. Try again in a moment.',
        );
      });
      expect(await rows(region())).toHaveLength(1);

      // Deleted there, and only the answer lost.
      read.mockResolvedValue([]);
      const again = within(region()).getByRole('button', { name: 'Delete archive.zip' });
      await userEvent.click(again);
      await userEvent.click(again);

      await vi.waitFor(() => {
        expect(within(region()).queryByText('archive.zip')).not.toBeInTheDocument();
      });
    });

    it('are saved from a field of their own, one a request and none downloaded', async () => {
      const read = saved();
      const save = vi.spyOn(api, 'saveLink').mockResolvedValue(undefined);
      const add = vi.spyOn(api, 'addDownloads');
      const { region, say } = page();
      const field = await openField(region());
      expect(field).toHaveFocus();
      await userEvent.click(field);
      await userEvent.paste('https://a.example/1 https://a.example/2');
      read.mockResolvedValue([archive]);

      await userEvent.click(screen.getByRole('button', { name: 'Save 2 links' }));

      expect(await rows(region())).toHaveLength(1);
      expect(save.mock.calls).toEqual([['https://a.example/1'], ['https://a.example/2']]);
      expect(add).not.toHaveBeenCalled();
      expect(field).not.toBeInTheDocument();
      await vi.waitFor(() => {
        expect(within(region()).getByRole('button', { name: 'Save links' })).toHaveFocus();
      });
      expect(say).toHaveBeenCalledExactlyOnceWith('Saved 2 links on AllDebrid.');
    });

    it('that AllDebrid does not save stay in the field, which says so', async () => {
      saved();
      vi.spyOn(api, 'saveLink').mockImplementation((link) =>
        link.endsWith('2')
          ? Promise.reject(new ApiError(422, ApiErrorCode.LinkRefused, 'no'))
          : Promise.resolve(),
      );
      const { region, say } = page();
      const field = await openField(region());
      await userEvent.click(field);
      await userEvent.paste('https://a.example/1 https://a.example/2 https://a.example/3');
      await userEvent.keyboard('{Enter}');

      expect(await screen.findByText('AllDebrid did not save the link.')).toBeVisible();
      expect(field).toHaveValue('https://a.example/2');
      expect(say).toHaveBeenCalledExactlyOnceWith('Saved 2 links on AllDebrid.');
    });

    it('cut at a space are saved as they were read, and that is said (#727)', async () => {
      saved();
      const save = vi.spyOn(api, 'saveLink').mockResolvedValue(undefined);
      const { region, tell } = page();
      const field = await openField(region());
      await userEvent.click(field);
      await userEvent.paste('https://a.example/annual report.pdf');
      await userEvent.keyboard('{Enter}');

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledWith(
          'A link was read up to its first space. If it goes on, write %20 for each space.',
        );
      });
      expect(save).toHaveBeenCalledExactlyOnceWith('https://a.example/annual');
    });

    it('not asked for once AllDebrid stopped answering stay in the field with the one it did not answer', async () => {
      const read = saved();
      const save = vi.spyOn(api, 'saveLink').mockRejectedValue(unavailable());
      const { region } = page();
      const field = await openField(region());
      await userEvent.click(field);
      await userEvent.paste('https://a.example/1 https://a.example/2 https://a.example/3');
      await userEvent.keyboard('{Enter}');

      expect(
        await screen.findByText(
          '3 links were not saved. AllDebrid could not be asked just now. Try again in a moment.',
        ),
      ).toBeVisible();
      expect(field).toHaveValue('https://a.example/1 https://a.example/2 https://a.example/3');
      expect(save).toHaveBeenCalledOnce();
      // It may be there all the same, its answer lost.
      expect(read).toHaveBeenCalledTimes(2);
    });

    it('leave in the field what was typed while the others were on their way', async () => {
      saved();
      const { promise, resolve } = Promise.withResolvers<undefined>();
      vi.spyOn(api, 'saveLink').mockReturnValue(promise);
      const { region, say } = page();
      const field = await openField(region());
      await userEvent.type(field, 'https://a.example/1{Enter}');
      await userEvent.type(field, ' https://a.example/2');

      resolve(undefined);

      await vi.waitFor(() => {
        expect(say).toHaveBeenCalledExactlyOnceWith('Saved 1 link on AllDebrid.');
      });
      expect(field).toHaveValue('https://a.example/2');
      expect(field).toHaveFocus();
    });

    it('leave alone a field opened again meanwhile', async () => {
      saved();
      const { promise, resolve } = Promise.withResolvers<undefined>();
      vi.spyOn(api, 'saveLink').mockReturnValue(promise);
      const { region, say } = page();
      await userEvent.type(await openField(region()), 'https://a.example/1{Enter}');
      await userEvent.keyboard('{Escape}');
      const field = await openField(region());
      await userEvent.type(field, 'https://a.example/2');

      resolve(undefined);

      await vi.waitFor(() => {
        expect(say).toHaveBeenCalledOnce();
      });
      // The first field closes in the turn after.
      await act(() => new Promise((done) => setTimeout(done, 0)));
      expect(screen.getByRole('textbox')).toHaveValue('https://a.example/2');
    });

    it('not saved once their field is closed are said in a notice', async () => {
      saved();
      const { promise, reject } = Promise.withResolvers<undefined>();
      vi.spyOn(api, 'saveLink').mockReturnValue(promise);
      const { region, tell } = page();
      await userEvent.type(await openField(region()), 'https://a.example/1{Enter}');
      await userEvent.keyboard('{Escape}');

      reject(new ApiError(422, ApiErrorCode.LinkRefused, 'no'));

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith('AllDebrid did not save the link.');
      });
    });

    it('not saved once their field holds something else are said in a notice (#827)', async () => {
      saved();
      const { promise, reject } = Promise.withResolvers<undefined>();
      vi.spyOn(api, 'saveLink').mockReturnValue(promise);
      const { region, tell } = page();
      const field = await openField(region());
      await userEvent.type(field, 'https://a.example/1{Enter}');
      await userEvent.type(field, ' https://a.example/2');

      reject(new ApiError(422, ApiErrorCode.LinkRefused, 'no'));

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith('AllDebrid did not save the link.');
      });
      expect(field).toHaveValue('https://a.example/1 https://a.example/2');
      expect(field).not.toHaveAttribute('aria-invalid', 'true');
    });

    it('have a field that Escape closes alone, the page still there', async () => {
      saved();
      const { region, onBack } = page();
      await openField(region());

      await userEvent.keyboard('{Escape}');

      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(onBack).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(within(region()).getByRole('button', { name: 'Save links' })).toHaveFocus();
      });
      await userEvent.keyboard('{Escape}');
      expect(onBack).toHaveBeenCalledOnce();
    });

    it('are asked for under a title that says where they go', async () => {
      saved();
      const { region } = page();
      await openField(region());

      const window = screen.getByRole('dialog', { name: 'Save links' });
      expect(window).toHaveAccessibleDescription('They are kept on AllDebrid, and not downloaded.');
    });

    it('are still in the field after a press beside it closed it, and not after Escape', async () => {
      saved(archive);
      const { region } = page();
      await rows(region());
      await userEvent.type(await openField(region()), 'https://a.example/1');
      await userEvent.click(within(region()).getByRole('heading', { level: 1 }));
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

      expect(await openField(region())).toHaveValue('https://a.example/1');
      await userEvent.keyboard('{Escape}');

      expect(await openField(region())).toHaveValue('');
    });

    it('are not offered again while they are on their way', async () => {
      saved();
      vi.spyOn(api, 'saveLink').mockReturnValue(new Promise(() => undefined));
      const { region } = page();
      await userEvent.type(await openField(region()), 'https://a.example/1{Enter}');
      await userEvent.click(within(region()).getByRole('heading', { level: 1 }));

      expect(await openField(region())).toHaveValue('');
    });

    it('are not offered again either when an earlier answer comes while they are on their way', async () => {
      saved();
      const [first, second] = [
        Promise.withResolvers<undefined>(),
        Promise.withResolvers<undefined>(),
      ];
      vi.spyOn(api, 'saveLink')
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      const { region, say } = page();
      await userEvent.type(await openField(region()), 'https://a.example/1{Enter}');
      await userEvent.keyboard('{Escape}');
      await userEvent.type(await openField(region()), 'https://a.example/2{Enter}');

      first.resolve(undefined);
      await vi.waitFor(() => {
        expect(say).toHaveBeenCalled();
      });
      await userEvent.click(within(region()).getByRole('heading', { level: 1 }));

      expect(await openField(region())).toHaveValue('');
    });

    it('keep in the field what was typed after them, once a press beside it closed it', async () => {
      saved();
      vi.spyOn(api, 'saveLink').mockReturnValue(new Promise(() => undefined));
      const { region } = page();
      const field = await openField(region());
      await userEvent.type(field, 'https://a.example/1{Enter}');
      await userEvent.type(field, ' https://a.example/2');
      await userEvent.click(within(region()).getByRole('heading', { level: 1 }));

      expect(await openField(region())).toHaveValue('https://a.example/2');
    });

    it('are in the field again when the service refused them once it was closed', async () => {
      saved();
      const { promise, reject } = Promise.withResolvers<undefined>();
      vi.spyOn(api, 'saveLink').mockReturnValue(promise);
      const { region, tell } = page();
      await userEvent.type(await openField(region()), 'https://a.example/1{Enter}');
      await userEvent.click(within(region()).getByRole('heading', { level: 1 }));
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

      reject(new ApiError(422, ApiErrorCode.LinkRefused, 'no'));
      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith('AllDebrid did not save the link.');
      });

      expect(await openField(region())).toHaveValue('https://a.example/1');
    });

    it('refused late are kept beside those of a field opened since, which they do not touch', async () => {
      saved();
      const { promise, reject } = Promise.withResolvers<undefined>();
      vi.spyOn(api, 'saveLink').mockReturnValueOnce(promise);
      const { region, tell } = page();
      await userEvent.type(await openField(region()), 'https://a.example/1{Enter}');
      await userEvent.click(within(region()).getByRole('heading', { level: 1 }));
      const field = await openField(region());
      await userEvent.type(field, 'https://a.example/2');

      reject(new ApiError(422, ApiErrorCode.LinkRefused, 'no'));
      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledOnce();
      });
      expect(field).toHaveValue('https://a.example/2');
      await userEvent.click(within(region()).getByRole('heading', { level: 1 }));

      expect(await openField(region())).toHaveValue('https://a.example/1 https://a.example/2');
    });

    it('are still there after a press on a row, whose bar takes the place of their button', async () => {
      saved(archive);
      const { region } = page();
      await rows(region());
      await userEvent.type(await openField(region()), 'https://a.example/1');

      await userEvent.click(within(region()).getByText('archive.zip'));
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      await userEvent.click(within(region()).getByRole('button', { name: 'Select none' }));

      expect(await openField(region())).toHaveValue('https://a.example/1');
    });

    it('left in the field are not saved by an Enter held on its button', async () => {
      saved();
      const { region } = page();
      await userEvent.type(await openField(region()), 'https://a.example/1');
      await userEvent.click(within(region()).getByRole('heading', { level: 1 }));

      within(region()).getByRole('button', { name: 'Save links' }).focus();
      await userEvent.keyboard('{Enter>}');
      await vi.waitFor(() => {
        expect(screen.getByRole('textbox')).toHaveFocus();
      });

      expect(screen.getByRole('textbox')).toHaveValue('https://a.example/1');
      expect(fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', repeat: true })).toBe(
        false,
      );
    });

    it('leave a magnet in the field, which says where it goes', async () => {
      saved();
      vi.spyOn(api, 'saveLink').mockResolvedValue(undefined);
      const { region } = page();
      const field = await openField(region());
      const magnet = `magnet:?xt=urn:btih:${'a'.repeat(40)}`;
      await userEvent.click(field);
      await userEvent.paste(`https://a.example/1 ${magnet}`);
      await userEvent.keyboard('{Enter}');

      expect(await screen.findByText(/^Magnets are not saved/)).toBeVisible();
      expect(field).toHaveValue(magnet);

      await userEvent.clear(field);
      await userEvent.paste(magnet);
      expect(screen.queryByText(/^Magnets are not saved/)).not.toBeInTheDocument();
      await userEvent.keyboard('{Enter}');

      expect(await screen.findByText(/^Magnets are not saved/)).toBeVisible();
    });
  });

  describe('the .torrent files chosen on the page (#597)', () => {
    const film = new File(['d'], 'film.torrent');
    // The system's window is the browser's: it is answered as the person would answer it.
    function answering(answer: (input: HTMLInputElement) => void) {
      return vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
        this: HTMLInputElement,
      ) {
        answer(this);
      });
    }

    it('go to the list, any number of them, asked for by their ending', async () => {
      vi.spyOn(api, 'accountMagnets').mockResolvedValue([]);
      const { region, onAddTorrents } = page();
      let asked = {};
      answering((input) => {
        asked = { type: input.type, accept: input.accept, multiple: input.multiple };
        Object.defineProperty(input, 'files', { value: [film, film] });
        input.dispatchEvent(new Event('change'));
      });

      await userEvent.click(within(region()).getByRole('button', { name: 'Add .torrent files' }));

      expect(asked).toEqual({ type: 'file', accept: '.torrent', multiple: true });
      expect(onAddTorrents).toHaveBeenCalledExactlyOnceWith([film, film]);
    });

    it('open one window at a double click, and at Enter held down', async () => {
      vi.spyOn(api, 'accountMagnets').mockResolvedValue([]);
      const { region } = page();
      const opened = answering(() => undefined);
      const button = within(region()).getByRole('button', { name: 'Add .torrent files' });

      await userEvent.dblClick(button);

      expect(opened).toHaveBeenCalledOnce();
      expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
    });

    it('are waited for, and no window opens meanwhile', async () => {
      vi.spyOn(api, 'accountMagnets').mockResolvedValue([]);
      const { region, onAddTorrents } = page();
      let sent: () => void = () => undefined;
      onAddTorrents.mockReturnValue(
        new Promise<void>((resolve) => {
          sent = resolve;
        }),
      );
      const opened = answering((input) => {
        Object.defineProperty(input, 'files', { value: [film] });
        input.dispatchEvent(new Event('change'));
      });
      const button = within(region()).getByRole('button', { name: 'Add .torrent files' });

      await userEvent.click(button);
      await vi.waitFor(() => {
        expect(button).toHaveAttribute('aria-busy', 'true');
      });
      await userEvent.click(button);
      expect(opened).toHaveBeenCalledOnce();

      sent();
      await vi.waitFor(() => {
        expect(button).not.toHaveAttribute('aria-busy');
      });
    });

    it('are none when the window is closed without one', async () => {
      vi.spyOn(api, 'accountMagnets').mockResolvedValue([]);
      const { region, onAddTorrents } = page();
      const opened = answering((input) => {
        input.dispatchEvent(new Event('cancel'));
      });

      await userEvent.click(within(region()).getByRole('button', { name: 'Add .torrent files' }));

      expect(opened).toHaveBeenCalledOnce();
      expect(onAddTorrents).not.toHaveBeenCalled();
    });
  });

  describe('several rows at once (#596)', () => {
    const lost: AccountMagnet = { ...holiday, id: 10, name: 'Lost', stage: 'failed' };
    const course: AccountMagnet = { ...holiday, id: 9, name: 'Course', addedAt: null };
    const archive: SavedLink = {
      link: 'https://www.onefile.example/archive',
      name: 'archive.zip',
      size: 2 * MIB,
      savedAt: '2026-11-20T12:00:00.000Z',
    };
    // As drawn: Holiday films and Course ready, Concert fetched, Lost failed, then the link.
    const all = [holiday, course, concert, lost];
    let onAccount: AccountMagnet[] = [];
    const open = async (magnets = all, inList = nowhere) => {
      onAccount = [...magnets];
      vi.spyOn(api, 'accountMagnets').mockImplementation(() => Promise.resolve(onAccount));
      vi.spyOn(api, 'savedLinks').mockResolvedValue([archive]);
      const drawn = page(inList);
      await within(drawn.region()).findByText('archive.zip');
      return drawn;
    };
    const row = (name: string) => screen.getByRole('row', { name: new RegExp(`^${name}`) });
    const selected = () =>
      screen
        .getAllByRole('row')
        .filter((each) => each.getAttribute('aria-selected') === 'true')
        .map((each) => /^(Holiday films|Course|Concert|Lost|archive)/.exec(each.textContent)?.[0]);
    const bar = () => screen.queryByRole('toolbar', { name: 'Selected on AllDebrid' });
    const press = (name: string) =>
      userEvent.click(within(bar() ?? document.body).getByRole('button', { name }));

    it('are selected as in the list by the pointer, across the groups', async () => {
      const { onGesture } = await open();
      const user = userEvent.setup();

      await user.click(within(row('Course')).getByText('Course'));
      expect(selected()).toEqual(['Course']);
      await user.keyboard('{Shift>}');
      await user.click(within(row('Lost')).getByText('Lost'));
      await user.keyboard('{/Shift}');
      expect(selected()).toEqual(['Course', 'Concert', 'Lost']);
      await user.keyboard('{Control>}');
      await user.click(within(row('Concert')).getByText('Concert'));
      await user.keyboard('{/Control}');
      expect(selected()).toEqual(['Course', 'Lost']);

      expect(onGesture.mock.calls).toEqual([[1], [3], [2]]);
      expect(within(bar() ?? document.body).getByText('2 selected')).toBeVisible();
    });

    it('are one Tab stop, walked and selected with the keys from a group to the next', async () => {
      const { onBack, region } = await open();
      expect(screen.getAllByRole('row').filter((each) => each.tabIndex === 0)).toEqual([
        row('Holiday films'),
      ]);
      row('Holiday films').focus();

      await userEvent.keyboard('{ArrowDown}{ArrowDown}');
      expect(row('Concert')).toHaveFocus();
      await userEvent.keyboard(' ');
      expect(selected()).toEqual(['Concert']);
      await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
      expect(selected()).toEqual(['Concert', 'Lost']);
      await userEvent.keyboard('{Control>}a{/Control}');
      expect(selected()).toEqual(['Holiday films', 'Course', 'Concert', 'Lost', 'archive']);
      await userEvent.keyboard('{Escape}');
      expect(selected()).toEqual([]);
      expect(onBack).not.toHaveBeenCalled();
      expect(row('Lost')).toHaveFocus();
      await userEvent.keyboard('{Escape}');
      expect(onBack).toHaveBeenCalledOnce();
      expect(region()).toBeVisible();
    });

    it('have their bar in the place of the page’s heading, which a screen reader still finds', async () => {
      const { region } = await open();
      await userEvent.click(within(row('Lost')).getByText('Lost'));

      expect(bar()).toBeVisible();
      expect(within(region()).getByRole('heading', { level: 1, name: 'AllDebrid' })).toBeVisible();
      expect(within(region()).queryByRole('button', { name: 'Save links' })).toBeNull();
      await press('Select none');

      expect(bar()).toBeNull();
      expect(within(region()).getByRole('heading', { level: 1 })).toHaveFocus();
    });

    it('are let go by a press on the empty area', async () => {
      await open();
      await userEvent.click(within(row('Lost')).getByText('Lost'));

      fireEvent.pointerDown(screen.getByRole('heading', { name: 'Failed magnets 1' }), {
        button: 0,
      });

      expect(selected()).toEqual([]);
    });

    it('are deleted in one request for each kind, but for those in Scia’s list, which the question says', async () => {
      const { say, tell } = await open(all, new Map([[7, 'magnet:m1']]));
      const remove = vi.spyOn(api, 'deleteAccountMagnets').mockImplementation((ids) => {
        onAccount = onAccount.filter(({ id }) => !ids.includes(id));
        return Promise.resolve(ids.map((id) => ({ id, refusal: null })));
      });
      const removeLinks = vi.spyOn(api, 'deleteSavedLinks').mockImplementation(() => {
        vi.spyOn(api, 'savedLinks').mockResolvedValue([]);
        return Promise.resolve();
      });
      row('Holiday films').focus();
      await userEvent.keyboard('{Control>}a{/Control}{Delete}');

      const question = within(bar() ?? document.body).getByRole('button', {
        name: 'Delete 4, not the 1 in Scia’s list',
      });
      expect(question).toHaveFocus();
      expect(remove).not.toHaveBeenCalled();
      await userEvent.keyboard('{Enter}');

      await vi.waitFor(() => {
        expect(say).toHaveBeenCalledExactlyOnceWith('Deleted 4 from AllDebrid.');
      });
      expect(remove).toHaveBeenCalledExactlyOnceWith([9, 8, 10]);
      expect(removeLinks).toHaveBeenCalledExactlyOnceWith([archive.link]);
      await vi.waitFor(() => {
        expect(screen.getAllByRole('row')).toEqual([row('Holiday films')]);
      });
      expect(selected()).toEqual(['Holiday films']);
      expect(tell).not.toHaveBeenCalled();
    });

    it('that AllDebrid did not delete stay selected, counted in a notice', async () => {
      const { say, tell } = await open();
      vi.spyOn(api, 'deleteAccountMagnets').mockImplementation((ids) => {
        onAccount = onAccount.filter(({ id }) => id === 10);
        return Promise.resolve(ids.map((id) => ({ id, refusal: id === 10 ? 'NOT_DONE' : null })));
      });
      vi.spyOn(api, 'deleteSavedLinks').mockRejectedValue(unavailable());
      row('Lost').focus();
      await userEvent.keyboard('{Control>}a{/Control}');
      await press('Delete');
      await press('Delete 5 from AllDebrid');

      await vi.waitFor(() => {
        expect(tell).toHaveBeenCalledExactlyOnceWith(
          '2 of 5 were not deleted from AllDebrid. AllDebrid could not be asked just now. Try again in a moment.',
        );
      });
      expect(say).toHaveBeenCalledExactlyOnceWith('Deleted 3 from AllDebrid.');
      await vi.waitFor(() => {
        expect(screen.getAllByRole('row')).toHaveLength(2);
      });
      expect(selected()).toEqual(['Lost', 'archive']);
    });

    it('are downloaded and started again, each action on those it can act on', async () => {
      const { say } = await open();
      const take = vi
        .spyOn(api, 'takeAccountMagnets')
        .mockImplementation((ids) => Promise.resolve(ids.map((id) => ({ id, refusal: null }))));
      const add = vi.spyOn(api, 'addDownloads').mockResolvedValue([]);
      const restart = vi
        .spyOn(api, 'restartAccountMagnets')
        .mockResolvedValue([{ id: 10, refusal: null }]);
      row('Lost').focus();
      await userEvent.keyboard('{Control>}a{/Control}');

      await press('Start again 1');
      await vi.waitFor(() => {
        expect(say).toHaveBeenCalledWith('Started 1 again on AllDebrid.');
      });
      await press('Download 3');
      await vi.waitFor(() => {
        expect(say).toHaveBeenCalledWith('Added 3 to Scia’s list.');
      });

      expect(restart).toHaveBeenCalledExactlyOnceWith([10]);
      expect(take).toHaveBeenCalledExactlyOnceWith([7, 9]);
      expect(add).toHaveBeenCalledExactlyOnceWith([archive.link]);
    });

    it('are asked for once, however often the bar is pressed while they are on their way', async () => {
      await open([lost]);
      const restart = vi
        .spyOn(api, 'restartAccountMagnets')
        .mockReturnValue(new Promise(() => undefined));
      await userEvent.click(within(row('Lost')).getByText('Lost'));

      await press('Start again');
      await press('Start again');

      expect(restart).toHaveBeenCalledOnce();
      const pressed = within(bar() ?? document.body).getByRole('button', { name: 'Start again' });
      await vi.waitFor(() => {
        expect(pressed).toHaveAttribute('aria-busy', 'true');
      });
      expect(
        within(bar() ?? document.body).getByRole('button', { name: 'Delete' }),
      ).not.toHaveAttribute('aria-busy');
      // To a screen reader too, each of them.
      for (const name of ['Start again', 'Delete']) {
        expect(within(bar() ?? document.body).getByRole('button', { name })).toHaveAttribute(
          'aria-disabled',
          'true',
        );
      }
    });

    it('are left out of the bar while what was asked of them is not seen done', async () => {
      const { say } = await open([lost, { ...lost, id: 11, name: 'Lost too' }]);
      // The page asks again at once, and AllDebrid is slow to answer it.
      vi.spyOn(api, 'accountMagnets').mockReturnValue(new Promise(() => undefined));
      vi.spyOn(api, 'restartAccountMagnets').mockResolvedValue([{ id: 10, refusal: null }]);
      const remove = vi
        .spyOn(api, 'deleteAccountMagnets')
        .mockReturnValue(new Promise(() => undefined));
      await userEvent.click(screen.getByRole('button', { name: 'Start again Lost' }));
      row('archive').focus();
      await userEvent.keyboard('{Control>}a{/Control}');
      await press('Delete 2');
      await press('Delete 2 from AllDebrid');

      expect(remove).toHaveBeenCalledExactlyOnceWith([11]);
      expect(say).not.toHaveBeenCalled();
    });

    it('leave the way back to the rows to Tab, from what is beside them', async () => {
      const { region } = await open(
        Array.from({ length: 30 }, (_, n) => ({
          ...holiday,
          id: n + 100,
          name: `Film ${String(n)}`,
        })),
      );
      const button = within(region()).getByRole('button', { name: 'Download Film 3' });
      act(() => {
        button.focus();
      });

      act(() => {
        within(region()).getByRole('button', { name: 'Show all 30' }).focus();
      });

      expect(screen.getAllByRole('row').filter((each) => each.tabIndex === 0)).toEqual([
        button.closest('[role="row"]'),
      ]);
    });

    it('that leave together hand the focus to the nearest one still there', async () => {
      const magnets = Array.from({ length: 10 }, (_, n) => ({
        ...holiday,
        id: n + 100,
        name: `Film ${String(n)}`,
      }));
      await open(magnets);
      vi.spyOn(api, 'deleteAccountMagnets').mockImplementation((ids) => {
        onAccount = onAccount.filter(({ id }) => !ids.includes(id));
        row('Film 3').focus();
        return Promise.resolve(ids.map((id) => ({ id, refusal: null })));
      });
      const user = userEvent.setup();
      await user.click(within(row('Film 0')).getByText('Film 0'));
      await user.keyboard('{Shift>}');
      await user.click(within(row('Film 5')).getByText('Film 5'));
      await user.keyboard('{/Shift}');
      await press('Delete');
      await press('Delete 6 from AllDebrid');

      await vi.waitFor(() => {
        expect(screen.queryByRole('row', { name: /^Film 3/ })).toBeNull();
      });
      expect(row('Film 6')).toHaveFocus();
    });

    it('that are all in Scia’s list are not deleted, and the Delete key says why', async () => {
      const { tell } = await open(
        [holiday, course],
        new Map([
          [7, 'magnet:m1'],
          [9, 'magnet:m2'],
        ]),
      );
      row('Holiday films').focus();
      await userEvent.keyboard(' {Delete}');
      expect(tell).toHaveBeenLastCalledWith(
        'This magnet is in Scia’s list. Remove it there first.',
      );
      await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}{Delete}');

      expect(tell).toHaveBeenLastCalledWith(
        'These magnets are in Scia’s list. Remove them there first.',
      );
    });

    it('are a hundred in as many presses as two, and never one that is not drawn', async () => {
      const many = Array.from({ length: 100 }, (_, index) => ({
        ...holiday,
        id: index + 100,
        name: `Magnet ${String(index)}`,
      }));
      const { region } = await open(many);
      const remove = vi
        .spyOn(api, 'deleteAccountMagnets')
        .mockImplementation((ids) => Promise.resolve(ids.map((id) => ({ id, refusal: null }))));
      row('Magnet 0').focus();
      await userEvent.keyboard('{Control>}a{/Control}');
      expect(within(bar() ?? document.body).getByText('21 selected')).toBeVisible();

      await userEvent.click(within(region()).getByRole('button', { name: 'Show all 100' }));
      expect(row('Magnet 20')).toHaveFocus();
      await userEvent.keyboard('{Control>}a{/Control}{Delete}{Enter}');

      await vi.waitFor(() => {
        expect(remove).toHaveBeenCalledExactlyOnceWith(many.map(({ id }) => id));
      });
    });

    it('are copied by their names, one a line', async () => {
      const { onCopied } = await open();
      row('Lost').focus();
      await userEvent.keyboard('{Control>}a{/Control}');
      const setData = vi.fn();

      fireEvent.copy(row('Lost'), { clipboardData: { setData } });

      expect(setData).toHaveBeenCalledExactlyOnceWith(
        'text/plain',
        'Holiday films\nCourse\nConcert\nLost\narchive.zip',
      );
      expect(onCopied).toHaveBeenCalledExactlyOnceWith(5);
    });
  });
});
