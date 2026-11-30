export interface SandboxRun {
  readonly packaged: boolean;
  readonly noSandbox: boolean;
  readonly appImage: boolean;
}

const TITLE = 'Scia cannot start without its sandbox';

// electron-builder's AppRun adds --no-sandbox by itself when `unshare -Ur true` fails
// (app-builder-lib 26.18.0, out/targets/appimage/appImageUtil.js:205-225), and no option turns
// that off. The owner refused a Scia that runs without its sandbox ("(a) Rifiuta e spiega", #415):
// a packaged Scia given the switch, by AppRun or by hand, does not start.
export function sandboxRefusal(run: SandboxRun): { title: string; body: string } | undefined {
  if (!run.packaged || !run.noSandbox) return undefined;
  if (run.appImage) {
    return {
      title: TITLE,
      body: "This system does not let the AppImage use Chromium's sandbox, which keeps the pages Scia shows apart from your files. Scia does not run without it. Install Scia's .deb package instead: it works on this system.",
    };
  }
  return {
    title: TITLE,
    body: "Scia was started with --no-sandbox, which turns off Chromium's sandbox. Scia does not run without it. Start Scia without that option.",
  };
}
