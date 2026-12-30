export interface PageLoadsDeps {
  // The page that says Scia is starting, main's own.
  readonly showStarting: () => void;
  readonly loadPage: () => void;
  readonly now: () => number;
  // Runs `run` after `ms`, and answers what takes that back.
  readonly wait: (run: () => void, ms: number) => () => void;
}

const FIRST_WAIT_MS = 1_000;
const LONGEST_WAIT_MS = 30_000;
// A page that stood this long was good: what takes it away starts a new count.
const STOOD_MS = 60_000;

// What becomes of a window that lost its page, not loaded or its process ended (#813): it says that
// Scia is starting, and the engine's page is asked for again after a wait that grows, for a page
// that ends each time it loads would start a process a second for good. An engine that is gone is
// the supervisor's to say.
export class PageLoads {
  readonly #deps: PageLoadsDeps;
  #losses = 0;
  #loadedAt: number | undefined;
  #takeBack: (() => void) | undefined;

  constructor(deps: PageLoadsDeps) {
    this.#deps = deps;
  }

  // The engine is ready, or came back.
  follow(): void {
    this.#losses = 0;
    this.#load();
  }

  lost(): void {
    // Already on its way back: this is the starting page's end, or a second word on one loss.
    if (this.#takeBack !== undefined) return;
    // No engine yet: its page comes once there is one.
    if (this.#loadedAt === undefined) return;
    const stood = this.#deps.now() - this.#loadedAt >= STOOD_MS;
    this.#losses = stood ? 1 : this.#losses + 1;
    const waitMs = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** (this.#losses - 1));
    this.#takeBack = this.#deps.wait(() => {
      this.#load();
    }, waitMs);
    this.#deps.showStarting();
  }

  stop(): void {
    this.#takeBack?.();
    this.#takeBack = undefined;
    this.#loadedAt = undefined;
  }

  #load(): void {
    this.stop();
    this.#loadedAt = this.#deps.now();
    this.#deps.loadPage();
  }
}
