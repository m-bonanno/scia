import { UpdateCheck, UpdateStage, type UpdateState } from '@scia/contracts/bridge';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { updateState } from '@/test/update-state.ts';
import { type CheckedUpdate, UpdateRow } from './update-row.tsx';

const CHECKING = 'Checking for updates…';
const UP_TO_DATE = 'Scia is up to date.';
const NOT_CHECKED = 'Scia could not check for updates. It tries again later by itself.';
const FOUND = 'Scia found 1.3.0. It downloads it once your downloads end.';
const DOWNLOADING = 'Scia is downloading 1.3.0.';
const READY =
  '1.3.0 is ready. It installs when you quit Scia. To restart sooner, use the button in the title bar.';
const NOT_INSTALLED = 'Scia could not install 1.3.0. The title bar shows its file.';
const NOT_DOWNLOADED = 'Scia could not download 1.3.0. It tries again later by itself.';

const at = (stage: UpdateStage, version = '1.3.0') => updateState({ coming: { version, stage } });
const waiting = at(UpdateStage.Waiting);
const downloading = at(UpdateStage.Downloading);
const failed = at(UpdateStage.Failed);
const ready = updateState({ offered: '1.3.0' });

const said = () => screen.getByRole('status');
const button = () => screen.getByRole('button', { name: 'Check for updates' });

// The row, and main's answers as the spec gives them.
function aRow(update: UpdateState = updateState(), betaUpdates = false) {
  const answers: ((checked: CheckedUpdate) => void)[] = [];
  const check = vi.fn(
    () =>
      new Promise<CheckedUpdate>((resolve) => {
        answers.push(resolve);
      }),
  );
  const row = (state: UpdateState, betas: boolean) => (
    <UpdateRow update={state} betaUpdates={betas} check={check} />
  );
  const { rerender, unmount } = render(row(update, betaUpdates));
  return {
    check,
    unmount,
    // What main tells of the update, with no press.
    told: (state: UpdateState, betas = betaUpdates) => {
      rerender(row(state, betas));
    },
    // The answer to the last press, the state read after it being the page's by then.
    answer: async (answer: UpdateCheck, state: UpdateState = update, betas = betaUpdates) => {
      await act(async () => {
        rerender(row(state, betas));
        answers.at(-1)?.({ answer, update: state });
      });
    },
  };
}

describe('UpdateRow (#916)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('what it says', () => {
    it('says nothing before a press, in a region that is there already', () => {
      aRow();

      expect(said()).toBeEmptyDOMElement();
      expect(screen.getByText('Updates')).toBeVisible();
    });

    it('says that Scia is looking, then that it is up to date', async () => {
      const { answer } = aRow();
      const region = said();
      await userEvent.click(button());
      expect(region).toHaveTextContent(CHECKING);
      expect(region).toHaveAttribute('data-text-tone', 'muted');

      await answer(UpdateCheck.UpToDate);

      expect(region).toHaveTextContent(UP_TO_DATE);
      expect(said()).toBe(region);
    });

    it.each([
      ['waits', waiting, FOUND, 'muted'],
      ['is being downloaded', downloading, DOWNLOADING, 'muted'],
      ['is ready', ready, READY, 'muted'],
      [
        'is ready and a quit could not install',
        updateState({ offered: '1.3.0', notInstalled: '1.3.0' }),
        NOT_INSTALLED,
        'danger',
      ],
    ])('says with no press a version that %s', (_what, state, sentence, tone) => {
      aRow(state);

      expect(said()).toHaveTextContent(sentence);
      expect(said()).toHaveAttribute('data-text-tone', tone);
    });

    it('says that a check failed, as a failure', async () => {
      const { answer } = aRow();
      await userEvent.click(button());

      await answer(UpdateCheck.Failed);

      expect(said()).toHaveTextContent(NOT_CHECKED);
      expect(said()).toHaveAttribute('data-text-tone', 'danger');
    });

    it('says a newer version that waits rather than the one that is ready', () => {
      aRow({ ...waiting, offered: '1.2.0' });

      expect(said()).toHaveTextContent(FOUND);
    });

    it('says a newer version as ready, whatever a quit could not install before it', () => {
      aRow(updateState({ offered: '1.3.0', notInstalled: '1.2.0' }));

      expect(said()).toHaveTextContent(READY);
    });

    it('says the version found, not that one was', async () => {
      const { answer } = aRow();
      await userEvent.click(button());

      await answer(UpdateCheck.Found, downloading);

      expect(said()).toHaveTextContent(DOWNLOADING);
    });

    it.each([UpdateCheck.Found, UpdateCheck.Nothing])(
      'says nothing for "%s" with no version to name, and can be pressed again',
      async (nothingToSay) => {
        const { answer, check } = aRow();
        await userEvent.click(button());

        await answer(nothingToSay);
        expect(said()).toBeEmptyDOMElement();
        await userEvent.click(button());

        expect(check).toHaveBeenCalledTimes(2);
      },
    );
  });

  describe('how long it says it', () => {
    it('follows a version with no press', () => {
      const { told } = aRow(waiting);

      told(downloading);
      expect(said()).toHaveTextContent(DOWNLOADING);
      told(waiting);
      expect(said()).toHaveTextContent(FOUND);
      told(downloading);
      told(ready);
      expect(said()).toHaveTextContent(READY);
    });

    it('says a download that fails under it, and not one that had failed before', () => {
      const { told, unmount } = aRow(downloading);
      told(failed);
      expect(said()).toHaveTextContent(NOT_DOWNLOADED);
      expect(said()).toHaveAttribute('data-text-tone', 'danger');
      unmount();

      const again = aRow(failed);
      expect(said()).toBeEmptyDOMElement();
      again.told(downloading);
      again.told(failed);
      expect(said()).toHaveTextContent(NOT_DOWNLOADED);
    });

    it('says a download that failed again before the answer to the press that found it', async () => {
      const { answer } = aRow(failed);
      await userEvent.click(button());

      await answer(UpdateCheck.Found, failed);

      expect(said()).toHaveTextContent(NOT_DOWNLOADED);
    });

    it('says that the check failed over a download that had failed before', async () => {
      const { answer } = aRow(failed);
      await userEvent.click(button());

      await answer(UpdateCheck.Failed, failed);

      expect(said()).toHaveTextContent(NOT_CHECKED);
    });

    it('says that the check failed until the version changes, and not when it comes back', async () => {
      const { answer, told } = aRow(downloading);
      await userEvent.click(button());
      await answer(UpdateCheck.Failed);
      expect(said()).toHaveTextContent(NOT_CHECKED);

      told({ ...downloading });
      expect(said()).toHaveTextContent(NOT_CHECKED);
      told(waiting);
      expect(said()).toHaveTextContent(FOUND);
      told(downloading);
      expect(said()).toHaveTextContent(DOWNLOADING);
    });

    it('gives way to a version that becomes ready', async () => {
      const { answer, told } = aRow(downloading);
      await userEvent.click(button());
      await answer(UpdateCheck.Failed);

      told(ready);

      expect(said()).toHaveTextContent(READY);
    });

    it('keeps an answer that lands with a new state', async () => {
      const { answer } = aRow(downloading);
      await userEvent.click(button());

      await answer(UpdateCheck.Failed, waiting);

      expect(said()).toHaveTextContent(NOT_CHECKED);
    });

    it('says "up to date" until the betas are turned on or off, and checks nothing by itself', async () => {
      const { answer, told, check } = aRow();
      await userEvent.click(button());
      await answer(UpdateCheck.UpToDate);

      told(updateState(), true);
      expect(said()).toBeEmptyDOMElement();
      told(updateState(), false);

      expect(said()).toBeEmptyDOMElement();
      expect(check).toHaveBeenCalledOnce();
    });

    // The press gets the answer of the check under way (the owner, #916).
    it('says "up to date" for a check during which the betas were turned on', async () => {
      const { answer, told } = aRow();
      await userEvent.click(button());
      told(updateState(), true);

      await answer(UpdateCheck.UpToDate, updateState(), true);

      expect(said()).toHaveTextContent(UP_TO_DATE);
    });

    it('goes on saying that the check failed when the betas are turned on', async () => {
      const { answer, told } = aRow();
      await userEvent.click(button());
      await answer(UpdateCheck.Failed);

      told(updateState(), true);

      expect(said()).toHaveTextContent(NOT_CHECKED);
    });

    it('says nothing of a visit before', async () => {
      const { answer, unmount } = aRow();
      await userEvent.click(button());
      await answer(UpdateCheck.UpToDate);
      unmount();

      aRow();

      expect(said()).toBeEmptyDOMElement();
    });
  });

  describe('its button', () => {
    it('shows a wait after 200 ms, keeps its name and the focus, and asks once', async () => {
      vi.useFakeTimers();
      const { check, answer } = aRow();
      button().focus();
      fireEvent.click(button(), { detail: 1 });
      expect(button()).not.toHaveAttribute('aria-busy', 'true');

      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(button()).toHaveAttribute('aria-busy', 'true');
      expect(button()).toHaveFocus();
      fireEvent.click(button(), { detail: 1 });
      expect(check).toHaveBeenCalledOnce();

      await answer(UpdateCheck.UpToDate);
      expect(button()).not.toHaveAttribute('aria-busy', 'true');
      expect(button()).toHaveFocus();
    });

    it('is one press at a double click, and with Enter held', async () => {
      const { check, answer } = aRow();
      fireEvent.click(button(), { detail: 1 });
      await answer(UpdateCheck.UpToDate);

      fireEvent.click(button(), { detail: 2 });

      expect(check).toHaveBeenCalledOnce();
      expect(fireEvent.keyDown(button(), { key: 'Enter', repeat: true })).toBe(false);
    });
  });
});
