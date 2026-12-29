import type { CloseQuestion } from '@scia/contracts/bridge';

export interface CloseQuestionDeps {
  // Tells the page that the window was asked to close; false where there is no page to tell.
  readonly tell: () => boolean;
  readonly trayShown: () => Promise<boolean>;
  // Runs once the wait is over; what it returns calls it off.
  readonly wait: (run: () => void) => () => void;
}

// The question the page asks the person when the window is closed (#740). A page that does not take
// it in time — a window hung, a page still loading — leaves the close to main: an X always does
// something.
export class CloseQuestions {
  readonly #deps: CloseQuestionDeps;
  #taken: (() => void) | undefined;

  constructor(deps: CloseQuestionDeps) {
    this.#deps = deps;
  }

  // Whether the page took the question.
  ask(): Promise<boolean> {
    return new Promise((resolve) => {
      const settle = (taken: boolean) => {
        this.#taken = undefined;
        callOff();
        resolve(taken);
      };
      const callOff = this.#deps.wait(() => {
        settle(false);
      });
      this.#taken = () => {
        settle(true);
      };
      if (!this.#deps.tell()) settle(false);
    });
  }

  // Null when no close waits for an answer: it was asked too late.
  async take(): Promise<CloseQuestion | null> {
    if (this.#taken === undefined) return null;
    this.#taken();
    return { tray: await this.#deps.trayShown().catch(() => false) };
  }
}
