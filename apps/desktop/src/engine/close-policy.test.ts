import { WindowClose } from '@scia/contracts/bridge';
import { describe, expect, it, vi } from 'vitest';
import { CloseOutcome, WindowCloser } from './close-policy.ts';
import type { AskedActivity, DownloadActivity } from './download-activity.ts';

describe('WindowCloser', () => {
  function closing(
    overrides: {
      tray?: () => Promise<boolean>;
      activity?: () => Promise<DownloadActivity>;
      quitting?: () => boolean;
      visible?: () => boolean;
      awaitsResume?: boolean;
      chosen?: WindowClose | (() => WindowClose | undefined);
      ask?: () => Promise<boolean>;
    } = {},
  ) {
    const calls: string[] = [];
    const closer = new WindowCloser({
      chosen: () =>
        typeof overrides.chosen === 'function' ? overrides.chosen() : overrides.chosen,
      ask: () => {
        calls.push('question');
        return (overrides.ask ?? (async () => true))();
      },
      minimize: () => {
        calls.push('minimize');
      },
      trayAvailable: () => {
        calls.push('tray');
        return (overrides.tray ?? (async () => true))();
      },
      quitting: overrides.quitting ?? (() => false),
      visible: overrides.visible ?? (() => false),
      hide: () => {
        calls.push('hide');
      },
      quit: () => {
        calls.push('quit');
      },
      activity: async () => {
        calls.push('ask');
        const activity = await (
          overrides.activity ?? (async () => ({ downloading: 0, queued: 0 }))
        )();
        return { ...activity, awaitsResume: overrides.awaitsResume ?? false };
      },
    });
    return { calls, closer };
  }

  it('hides the window before it asks the engine anything', async () => {
    const { calls, closer } = closing({ activity: async () => ({ downloading: 1, queued: 2 }) });

    const result = await closer.close();

    expect(calls).toEqual(['hide', 'tray', 'ask']);
    expect(result).toEqual({
      outcome: CloseOutcome.Hidden,
      activity: { downloading: 1, queued: 2, awaitsResume: false },
    });
  });

  it('stays hidden for a download that only waits its turn', async () => {
    const { closer } = closing({ activity: async () => ({ downloading: 0, queued: 1 }) });

    expect((await closer.close()).outcome).toBe(CloseOutcome.Hidden);
  });

  it('quits, once hidden, when nothing is left to download', async () => {
    const { calls, closer } = closing();

    expect(await closer.close()).toEqual({ outcome: CloseOutcome.Quit });
    expect(calls).toEqual(['hide', 'tray', 'ask', 'quit']);
  });

  // "Resume all" is in the tray's menu: out of reach once Scia has quit (the owner, #654).
  it('stays hidden, with nothing to download, while everything is paused', async () => {
    const { calls, closer } = closing({ awaitsResume: true });

    expect(await closer.close()).toEqual({
      outcome: CloseOutcome.Hidden,
      activity: { downloading: 0, queued: 0, awaitsResume: true },
    });
    expect(calls).toEqual(['hide', 'tray', 'ask']);
  });

  it('quits while everything is paused where there is no tray, or the engine does not answer', async () => {
    const noTray = closing({ awaitsResume: true, tray: async () => false });
    expect(await noTray.closer.close()).toEqual({ outcome: CloseOutcome.Quit });

    const silent = closing({
      awaitsResume: true,
      activity: async () => {
        throw new Error('no answer in time');
      },
    });
    expect(await silent.closer.close()).toEqual({ outcome: CloseOutcome.Quit });
  });

  it('quits when the engine does not answer', async () => {
    const { calls, closer } = closing({
      activity: async () => {
        throw new Error('no answer in time');
      },
    });

    expect(await closer.close()).toEqual({ outcome: CloseOutcome.Quit });
    expect(calls).toEqual(['hide', 'tray', 'ask', 'quit']);
  });

  it('quits without asking the engine where there is no tray to come back from', async () => {
    const { calls, closer } = closing({
      tray: async () => false,
      activity: async () => ({ downloading: 5, queued: 0 }),
    });

    expect(await closer.close()).toEqual({ outcome: CloseOutcome.Quit });
    expect(calls).toEqual(['hide', 'tray', 'quit']);
  });

  // Cannot tell is no tray (the owner, #417): a hidden window nobody can bring back is worse.
  it('quits when whether a tray is shown cannot be told', async () => {
    const { calls, closer } = closing({
      tray: async () => {
        throw new Error('no session bus');
      },
      activity: async () => ({ downloading: 5, queued: 0 }),
    });

    expect(await closer.close()).toEqual({ outcome: CloseOutcome.Quit });
    expect(calls).toEqual(['hide', 'tray', 'quit']);
  });

  // The tray is asked at each close, after the hide: a panel started after Scia is read anew.
  it('asks whether a tray is shown at every close, after the window hid', async () => {
    let shown = false;
    const { calls, closer } = closing({
      tray: async () => shown,
      activity: async () => ({ downloading: 1, queued: 0 }),
    });

    expect((await closer.close()).outcome).toBe(CloseOutcome.Quit);
    shown = true;
    expect((await closer.close()).outcome).toBe(CloseOutcome.Hidden);
    expect(calls).toEqual(['hide', 'tray', 'quit', 'hide', 'tray', 'ask']);
  });

  it('lets a quit, or a window brought back, while the tray was asked have the last word', async () => {
    let quitting = false;
    const quitMeanwhile = closing({
      quitting: () => quitting,
      tray: async () => {
        quitting = true;
        return false;
      },
    });
    expect(await quitMeanwhile.closer.close()).toEqual({ outcome: CloseOutcome.Ignored });
    expect(quitMeanwhile.calls).toEqual(['hide', 'tray']);

    let visible = false;
    const broughtBack = closing({
      visible: () => visible,
      tray: async () => {
        visible = true;
        return false;
      },
    });
    // No tray: it would have quit, in front of an open window.
    expect(await broughtBack.closer.close()).toEqual({ outcome: CloseOutcome.Ignored });
    expect(broughtBack.calls).toEqual(['hide', 'tray']);
  });

  it('does nothing when the app is already quitting', async () => {
    const { calls, closer } = closing({ quitting: () => true });

    expect(await closer.close()).toEqual({ outcome: CloseOutcome.Ignored });
    expect(calls).toEqual([]);
  });

  it('lets a quit that began while the engine was asked have the last word', async () => {
    let quitting = false;
    const { calls, closer } = closing({
      quitting: () => quitting,
      activity: async () => {
        quitting = true;
        return { downloading: 3, queued: 0 };
      },
    });

    expect(await closer.close()).toEqual({ outcome: CloseOutcome.Ignored });
    expect(calls).toEqual(['hide', 'tray', 'ask']);
  });

  it('leaves alone a window the person brought back while the engine was asked', async () => {
    let visible = false;
    const broughtBack = async (activity: DownloadActivity) => {
      visible = true;
      return activity;
    };
    const idle = closing({
      visible: () => visible,
      activity: () => broughtBack({ downloading: 0, queued: 0 }),
    });

    // Nothing left to download: it would have quit, in front of an open window.
    expect(await idle.closer.close()).toEqual({ outcome: CloseOutcome.Ignored });
    expect(idle.calls).toEqual(['hide', 'tray', 'ask']);

    visible = false;
    const busy = closing({
      visible: () => visible,
      activity: () => broughtBack({ downloading: 2, queued: 0 }),
    });

    // Still downloading: it would have said "still downloading" to someone looking at it.
    expect(await busy.closer.close()).toEqual({ outcome: CloseOutcome.Ignored });
  });

  it('takes one decision at a time: a second close while the first waits changes nothing', async () => {
    let answer: (activity: DownloadActivity) => void = () => undefined;
    const { calls, closer } = closing({
      activity: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });

    const first = closer.close();
    const second = await closer.close();
    // The engine is asked once the tray has answered.
    await vi.waitFor(() => {
      expect(calls).toContain('ask');
    });
    answer({ downloading: 1, queued: 0 });

    expect(second).toEqual({ outcome: CloseOutcome.Ignored });
    expect(await first).toEqual({
      outcome: CloseOutcome.Hidden,
      activity: { downloading: 1, queued: 0, awaitsResume: false },
    });
    // The second close, while the tray is asked, hides too — an X always does something — and asks
    // nothing again: one tray, one engine.
    expect(calls).toEqual(['hide', 'tray', 'hide', 'ask']);
  });

  it('hides again a window brought back and closed again while the engine was asked', async () => {
    let visible = false;
    let asked = false;
    let answer: (activity: AskedActivity) => void = () => undefined;
    const closer = new WindowCloser({
      chosen: () => undefined,
      ask: async () => false,
      minimize: () => undefined,
      trayAvailable: async () => true,
      quitting: () => false,
      visible: () => visible,
      hide: () => {
        visible = false;
      },
      quit: () => undefined,
      activity: () =>
        new Promise((resolve) => {
          asked = true;
          answer = resolve;
        }),
    });

    const first = closer.close();
    await vi.waitFor(() => {
      expect(asked).toBe(true);
    });
    visible = true;
    await closer.close();
    answer({ downloading: 1, queued: 0, awaitsResume: false });

    // The window is hidden again, so the first decision stands: Scia stays in the tray.
    expect(visible).toBe(false);
    expect((await first).outcome).toBe(CloseOutcome.Hidden);
  });

  it('decides again at the next close', async () => {
    const { calls, closer } = closing({ activity: async () => ({ downloading: 1, queued: 0 }) });

    await closer.close();
    await closer.close();

    expect(calls).toEqual(['hide', 'tray', 'ask', 'hide', 'tray', 'ask']);
  });

  // Closed while Scia starts, before the engine said what was chosen (#13): it is known by the time
  // the engine says what it is doing.
  describe('with a choice first heard while the engine was asked', () => {
    const closed = async (
      choice: WindowClose,
      { activity = { downloading: 1, queued: 0 }, tray = true } = {},
    ) => {
      let heard: WindowClose | undefined;
      const { calls, closer } = closing({
        chosen: () => heard,
        tray: async () => tray,
        activity: async () => {
          heard = choice;
          return activity;
        },
      });
      return { calls, result: await closer.close() };
    };

    it('quits, also with downloads waiting, where that is the choice', async () => {
      const { calls, result } = await closed(WindowClose.Quit);

      expect(result).toEqual({ outcome: CloseOutcome.Quit });
      expect(calls).toEqual(['hide', 'tray', 'ask', 'quit']);
    });

    it('stays in the tray with nothing to download, where that is the choice', async () => {
      const { result } = await closed(WindowClose.Tray, {
        activity: { downloading: 0, queued: 0 },
      });

      expect(result.outcome).toBe(CloseOutcome.Hidden);
    });

    it('minimizes the window, where that is the choice', async () => {
      const { calls, result } = await closed(WindowClose.Minimize);

      expect(result).toEqual({ outcome: CloseOutcome.Minimized });
      expect(calls).toEqual(['hide', 'tray', 'ask', 'minimize']);
    });

    it('quits where no tray is shown, waiting for no engine: a hidden window would have no way back', async () => {
      const { calls, result } = await closed(WindowClose.Minimize, { tray: false });

      expect(result).toEqual({ outcome: CloseOutcome.Quit });
      expect(calls).toEqual(['hide', 'tray', 'quit']);
    });

    it('decides by what is downloading where the choice is to ask: the window has gone', async () => {
      const waiting = await closed(WindowClose.Ask);
      const idle = await closed(WindowClose.Ask, { activity: { downloading: 0, queued: 0 } });

      expect(waiting.result.outcome).toBe(CloseOutcome.Hidden);
      expect(idle.result.outcome).toBe(CloseOutcome.Quit);
      expect(waiting.calls).not.toContain('question');
    });
  });

  describe('with what the person chose (#740)', () => {
    it('asks, and leaves the window where it is', async () => {
      const { calls, closer } = closing({ chosen: WindowClose.Ask });

      expect(await closer.close()).toEqual({ outcome: CloseOutcome.Asked });
      expect(calls).toEqual(['question']);
    });

    it('decides by itself when the question cannot be asked', async () => {
      const { calls, closer } = closing({ chosen: WindowClose.Ask, ask: async () => false });

      expect(await closer.close()).toEqual({ outcome: CloseOutcome.Quit });
      expect(calls).toEqual(['question', 'hide', 'tray', 'ask', 'quit']);
    });

    it('asks once while the page has not taken the question', async () => {
      let taken: (is: boolean) => void = () => undefined;
      const { calls, closer } = closing({
        chosen: WindowClose.Ask,
        ask: () =>
          new Promise((resolve) => {
            taken = resolve;
          }),
      });

      const first = closer.close();
      expect(await closer.close()).toEqual({ outcome: CloseOutcome.Ignored });
      taken(true);

      expect(await first).toEqual({ outcome: CloseOutcome.Asked });
      expect(calls).toEqual(['question']);
    });

    it('minimizes the window, and asks nobody anything', async () => {
      const { calls, closer } = closing({ chosen: WindowClose.Minimize });

      expect(await closer.close()).toEqual({ outcome: CloseOutcome.Minimized });
      expect(calls).toEqual(['minimize']);
    });

    it('quits, also with downloads running', async () => {
      const { calls, closer } = closing({
        chosen: WindowClose.Quit,
        activity: async () => ({ downloading: 5, queued: 0 }),
      });

      expect(await closer.close()).toEqual({ outcome: CloseOutcome.Quit });
      expect(calls).toEqual(['hide', 'quit']);
    });

    it('stays in the tray with nothing to download, or an engine that does not answer', async () => {
      const idle = closing({ chosen: WindowClose.Tray });
      const silent = closing({
        chosen: WindowClose.Tray,
        activity: async () => {
          throw new Error('no answer in time');
        },
      });

      for (const { calls, closer } of [idle, silent]) {
        expect(await closer.close()).toEqual({
          outcome: CloseOutcome.Hidden,
          activity: { downloading: 0, queued: 0, awaitsResume: false },
        });
        expect(calls).toEqual(['tray', 'hide', 'tray', 'ask']);
      }
    });

    it('asks where the tray chosen is not shown, rather than quit with no word', async () => {
      const { calls, closer } = closing({ chosen: WindowClose.Tray, tray: async () => false });

      expect(await closer.close()).toEqual({ outcome: CloseOutcome.Asked });
      expect(calls).toEqual(['tray', 'question']);
    });

    it('does as the answer says, but once a quit has begun', async () => {
      const { calls, closer } = closing({ chosen: WindowClose.Ask });
      expect(await closer.closeAs(WindowClose.Minimize)).toEqual({
        outcome: CloseOutcome.Minimized,
      });
      expect(calls).toEqual(['minimize']);

      const quitting = closing({ quitting: () => true });
      expect(await quitting.closer.closeAs(WindowClose.Quit)).toEqual({
        outcome: CloseOutcome.Ignored,
      });
      expect(quitting.calls).toEqual([]);
    });
  });
});
