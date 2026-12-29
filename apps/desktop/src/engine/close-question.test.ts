import { describe, expect, it, vi } from 'vitest';
import { CloseQuestions } from './close-question.ts';

describe('CloseQuestions (#740)', () => {
  function asking({ page = true, tray = async () => true } = {}) {
    let late: () => void = () => undefined;
    const calledOff = vi.fn();
    const questions = new CloseQuestions({
      tell: () => page,
      trayShown: tray,
      wait: (run) => {
        late = run;
        return calledOff;
      },
    });
    return {
      questions,
      calledOff,
      late: () => {
        late();
      },
    };
  }

  it('is asked once the page took it, which is told whether there is a tray', async () => {
    const { questions, calledOff } = asking();
    const asked = questions.ask();

    expect(await questions.take()).toEqual({ tray: true });
    expect(await asked).toBe(true);
    expect(calledOff).toHaveBeenCalledOnce();
  });

  it('offers no tray where whether one is shown cannot be told', async () => {
    const { questions } = asking({
      tray: async () => {
        throw new Error('no session bus');
      },
    });
    void questions.ask();

    expect(await questions.take()).toEqual({ tray: false });
  });

  it('is not asked with no page to tell, or one that does not take it in time', async () => {
    expect(await asking({ page: false }).questions.ask()).toBe(false);

    const { questions, late } = asking();
    const asked = questions.ask();
    late();

    expect(await asked).toBe(false);
    // Too late: main has decided, and the page shows nothing.
    expect(await questions.take()).toBeNull();
  });
});
