import { statSync } from 'node:fs';
import { chmod, link, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdaterKind } from './engine/updater-kind.ts';
import { inside, madeUpdater, withInstaller } from './testing/updater.ts';

// electron-updater keeps the download in ~/.cache, often on another filesystem than the AppImage:
// a folder of the spec's own on /dev/shm, a tmpfs, stands for it beside the system's temporary one.
const ELSEWHERE = '/dev/shm';

// An AppImage on a real disk, replaced by a real rename: Linux, where an AppImage runs.
describe.runIf(process.platform === 'linux')('the AppImage updater (Linux)', () => {
  let folder: string;
  let cache: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'scia-appimage-'));
    cache = await mkdtemp(join(ELSEWHERE, 'scia-updater-'));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await chmod(folder, 0o755).catch(() => undefined);
    await rm(folder, { recursive: true, force: true });
    await rm(cache, { recursive: true, force: true });
  });

  const appImageIn = async () => {
    const old = join(folder, 'Scia.AppImage');
    const downloaded = join(cache, 'update.AppImage');
    await writeFile(old, 'old', { mode: 0o755 });
    await writeFile(downloaded, 'new', { mode: 0o644 });
    vi.stubEnv('APPIMAGE', old);
    const made = madeUpdater(UpdaterKind.AppImage, join(folder, 'profile'));
    const updater = inside(made.updater);
    withInstaller(updater, downloaded);
    return { ...made, doInstall: updater.doInstall.bind(updater), old, downloaded };
  };
  const logged = (lines: { event: string }[]) => lines.map(({ event }) => event);

  it('keeps the download on another filesystem than the AppImage, as a person has it', () => {
    expect(statSync(ELSEWHERE).dev).not.toBe(statSync(tmpdir()).dev);
  });

  // Its file and the launchers that point at it start the new version.
  it('replaces the AppImage in place, executable, under its own name, and starts Scia when asked', async () => {
    const { doInstall, old, relaunched } = await appImageIn();

    expect(doInstall({ isSilent: true, isForceRunAfter: true })).toBe(true);
    expect(await readFile(old, 'utf8')).toBe('new');
    expect((await stat(old)).mode & 0o111).not.toBe(0);
    expect((await readdir(folder)).sort()).toEqual(['Scia.AppImage']);
    expect(relaunched).toEqual(['scia']);
  });

  // A rename puts the new file in place at once: the old one's other names keep the old file, and
  // nothing is ever missing under the AppImage's own name.
  it('puts the new file in place in one step, leaving the old file to its other names', async () => {
    const { doInstall, old } = await appImageIn();
    const otherName = join(folder, 'Scia-old.AppImage');
    await link(old, otherName);

    expect(doInstall({ isSilent: true, isForceRunAfter: false })).toBe(true);
    expect(await readFile(otherName, 'utf8')).toBe('old');
    expect(await readFile(old, 'utf8')).toBe('new');
  });

  // Across two filesystems `mv` removes the old file, then copies: a copy that fails leaves
  // nothing. Here the copy is made first, beside the old file, which is left as it was.
  it('leaves the old AppImage as it was, and says so, when the download cannot be copied', async () => {
    const { doInstall, old, downloaded, relaunched, lines } = await appImageIn();
    await chmod(downloaded, 0o000);

    expect(doInstall({ isSilent: true, isForceRunAfter: true })).toBe(false);
    expect(await readFile(old, 'utf8')).toBe('old');
    expect(await readdir(folder)).toEqual(['Scia.AppImage']);
    expect(relaunched).toEqual([]);
    expect(logged(lines)).toContain('updater_error');
  });

  it('starts nothing after an install at the quit', async () => {
    const { doInstall, relaunched } = await appImageIn();

    expect(doInstall({ isSilent: true, isForceRunAfter: false })).toBe(true);
    expect(relaunched).toEqual([]);
  });

  // Nothing is touched before Scia knows it can put the new file in its place.
  it('leaves the old AppImage as it was, and says so, where its folder cannot be written', async () => {
    const { doInstall, old, relaunched, lines } = await appImageIn();
    await chmod(folder, 0o555);

    expect(doInstall({ isSilent: true, isForceRunAfter: true })).toBe(false);
    expect(await readFile(old, 'utf8')).toBe('old');
    expect(relaunched).toEqual([]);
    expect(logged(lines)).toContain('updater_error');
  });

  // A relative path is read from wherever Scia was started: the file it names is not trusted.
  it('installs nothing, and says so, for an APPIMAGE that is not an absolute path, even one that names it', async () => {
    const { doInstall, old, relaunched, lines } = await appImageIn();
    vi.stubEnv('APPIMAGE', relative(process.cwd(), old));

    expect(doInstall({ isSilent: true, isForceRunAfter: true })).toBe(false);
    expect(await readFile(old, 'utf8')).toBe('old');
    expect(relaunched).toEqual([]);
    expect(logged(lines)).toContain('updater_error');
  });
});
