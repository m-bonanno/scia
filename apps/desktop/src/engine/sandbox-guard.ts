import { isAbsolute, relative } from 'node:path';

export interface SandboxRun {
  readonly packaged: boolean;
  readonly noSandbox: boolean;
  readonly appImage: boolean;
}

export const RefusalCause = {
  // The system refuses the AppImage the user namespaces its sandbox needs: AppRun added the switch.
  System: 'system',
  // The switch was given by whoever started Scia.
  Switch: 'switch',
} as const;
export type RefusalCause = (typeof RefusalCause)[keyof typeof RefusalCause];

export interface SandboxRefusal {
  readonly cause: RefusalCause;
  readonly title: string;
  readonly body: string;
}

const TITLE = 'Scia cannot start without its sandbox';

const BODY_OF_CAUSE: Record<RefusalCause, string> = {
  [RefusalCause.System]:
    "This system does not let the AppImage use Chromium's sandbox, which keeps the pages Scia shows apart from your files. On Debian or Ubuntu, install Scia's .deb package instead.",
  [RefusalCause.Switch]:
    "Scia was started with --no-sandbox, which turns off Chromium's sandbox. Start Scia without that option.",
};

// electron-builder's AppRun adds --no-sandbox by itself when `unshare -Ur true` fails, and only
// then (app-builder-lib 26.18.0, out/targets/appimage/appImageUtil.js:205-225); no option turns that
// off. The owner refused a Scia that runs without its sandbox ("(a) Rifiuta e spiega", #415): a
// packaged Scia given the switch does not start. Which of the two gave it is asked of the system,
// the probe AppRun runs, only for an AppImage: a sentence names a cause only for that cause.
export async function sandboxRefusal(
  run: SandboxRun,
  namespacesRefused: () => Promise<boolean>,
): Promise<SandboxRefusal | undefined> {
  if (!run.packaged || !run.noSandbox) return undefined;
  const cause =
    run.appImage && (await namespacesRefused()) ? RefusalCause.System : RefusalCause.Switch;
  return { cause, title: TITLE, body: BODY_OF_CAUSE[cause] };
}

// The AppImage's runtime sets APPDIR to where it mounted itself, and every process started under it
// inherits it: Scia is an AppImage only when its own executable runs from inside that folder.
export function isAppImage({
  appDir,
  execPath,
}: {
  appDir: string | undefined;
  execPath: string;
}): boolean {
  if (appDir === undefined) return false;
  const inside = relative(appDir, execPath);
  // On Windows a folder on another drive is no relative path at all: `relative` answers it whole.
  return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside);
}
