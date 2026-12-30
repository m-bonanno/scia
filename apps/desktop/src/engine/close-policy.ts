import { type CloseChoice, WindowClose } from '@scia/contracts/bridge';
import { type AskedActivity, unfinished } from './download-activity.ts';

export const CloseOutcome = {
  Ignored: 'ignored',
  Asked: 'asked',
  Minimized: 'minimized',
  Hidden: 'hidden',
  Quit: 'quit',
} as const;
export type CloseOutcome = (typeof CloseOutcome)[keyof typeof CloseOutcome];

export type CloseResult =
  | { readonly outcome: Exclude<CloseOutcome, typeof CloseOutcome.Hidden> }
  | { readonly outcome: typeof CloseOutcome.Hidden; readonly activity: AskedActivity };

export interface CloseRequest {
  // What the person chose that closing does; undefined until the engine has said it, which it has
  // once it says its activity.
  readonly chosen: () => WindowClose | undefined;
  // Has the page ask the person; false when it cannot.
  readonly ask: () => Promise<boolean>;
  readonly minimize: () => void;
  // Whether a tray icon is shown to bring the window back, asked at the close (engine/tray-host.ts).
  // Rejects when that cannot be told.
  readonly trayAvailable: () => Promise<boolean>;
  // The app is already quitting: a close is part of it, there is nothing to decide.
  readonly quitting: () => boolean;
  // The window is on screen: asked after the engine answered, when the person may have brought
  // it back.
  readonly visible: () => boolean;
  readonly hide: () => void;
  readonly quit: () => void;
  // Waits for an engine still starting; rejects when one that started does not answer in time.
  readonly activity: () => Promise<AskedActivity>;
}

const NOTHING_KNOWN: AskedActivity = { downloading: 0, queued: 0, awaitsResume: false };

// What closing the window means: what the person chose, or the question (#740). Where it cannot be
// asked, main decides: the window goes at once, and then Scia stays, out of sight, only while it
// has work to finish, or everything paused for the tray to resume (the owner, #654). Out of sight
// it always needs a way back: a window hidden with no tray would be an app nobody can reach or quit.
export class WindowCloser {
  readonly #request: CloseRequest;
  #deciding = false;
  #asking = false;

  constructor(request: CloseRequest) {
    this.#request = request;
  }

  async close(): Promise<CloseResult> {
    if (this.#request.quitting() || this.#asking) return { outcome: CloseOutcome.Ignored };
    const chosen = this.#request.chosen();
    if (chosen !== WindowClose.Ask && chosen !== WindowClose.Tray) return this.closeAs(chosen);
    this.#asking = true;
    // Where the question cannot be asked, main decides.
    let choice: CloseChoice | undefined;
    try {
      // The tray chosen where none is shown now would quit with no word: it is asked again.
      if (chosen === WindowClose.Tray && (await this.#trayShown())) choice = chosen;
      else if (await this.#request.ask()) return { outcome: CloseOutcome.Asked };
    } finally {
      this.#asking = false;
    }
    return this.closeAs(choice);
  }

  // A tray that cannot be told is no tray.
  #trayShown(): Promise<boolean> {
    return this.#request.trayAvailable().catch(() => false);
  }

  // Closes as the person chose, or, with no choice, as main decides. The window hides at every
  // close, also one brought back while an earlier close is still being decided. The decision is one
  // at a time: that second close asks nothing again, and tells nobody anything twice.
  async closeAs(choice: CloseChoice | undefined): Promise<CloseResult> {
    if (this.#request.quitting()) return { outcome: CloseOutcome.Ignored };
    if (choice === WindowClose.Minimize) {
      this.#request.minimize();
      return { outcome: CloseOutcome.Minimized };
    }
    this.#request.hide();
    if (choice === WindowClose.Quit) {
      this.#request.quit();
      return { outcome: CloseOutcome.Quit };
    }
    if (this.#deciding) return { outcome: CloseOutcome.Ignored };
    this.#deciding = true;
    try {
      return await this.#decide(choice);
    } finally {
      this.#deciding = false;
    }
  }

  async #decide(asked: typeof WindowClose.Tray | undefined): Promise<CloseResult> {
    const request = this.#request;
    const tray = await this.#trayShown();
    // What happened meanwhile has the last word, after each wait: a quit asked from the tray or by
    // the system, or the person opening the window again — nobody quits, or is told Scia went to
    // the tray, in front of an open window.
    const overtaken = () => request.quitting() || request.visible();
    if (overtaken()) return { outcome: CloseOutcome.Ignored };
    if (!tray) {
      request.quit();
      return { outcome: CloseOutcome.Quit };
    }
    const activity = await request.activity().catch(() => undefined);
    if (overtaken()) return { outcome: CloseOutcome.Ignored };
    // Closed while Scia started, before what the person chose was heard (#13): it holds now. "Ask"
    // does not: the window has gone.
    const choice = asked ?? request.chosen();
    if (choice === WindowClose.Minimize) {
      request.minimize();
      return { outcome: CloseOutcome.Minimized };
    }
    if (choice === WindowClose.Quit) {
      request.quit();
      return { outcome: CloseOutcome.Quit };
    }
    if (choice === WindowClose.Tray)
      return { outcome: CloseOutcome.Hidden, activity: activity ?? NOTHING_KNOWN };
    // An engine that did not say what it is doing is not worth staying for.
    if (activity === undefined || (unfinished(activity) === 0 && !activity.awaitsResume)) {
      request.quit();
      return { outcome: CloseOutcome.Quit };
    }
    return { outcome: CloseOutcome.Hidden, activity };
  }
}
