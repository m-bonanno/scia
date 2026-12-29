import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { until, useRun } from './scia.ts';
import { noticesIn } from './under-notices.ts';

describe('the real app names its version', () => {
  const run = useRun();

  it('beside the name, and offers no update in a build that does not update itself', async () => {
    const profile = await run.profile();
    const scia = await run.launch(profile);
    const { page } = scia;
    const version = await scia.app.evaluate(({ app }) => app.getVersion());

    const bar = page.getByRole('banner');
    await bar.getByText(version, { exact: true }).waitFor();
    // Smaller than the name, and on its line of writing (#771).
    const lineOf = (text: string) =>
      bar.getByText(text, { exact: true }).evaluate((element) => {
        const mark = document.createElement('span');
        mark.style.display = 'inline-block';
        element.append(mark);
        const { bottom } = mark.getBoundingClientRect();
        mark.remove();
        return bottom;
      });
    expect(Math.abs((await lineOf(version)) - (await lineOf('Scia')))).toBeLessThan(1);
    // Main is asked as the page asks it: what a quit would install, and a restart for it.
    const answers = await page.evaluate(async () => {
      const shell = (
        window as unknown as {
          scia: {
            updateOffered(): Promise<unknown>;
            restartToUpdate(): Promise<unknown>;
            showUpdateFile(): Promise<unknown>;
          };
        }
      ).scia;
      return {
        offered: await shell.updateOffered(),
        restart: await shell.restartToUpdate(),
        shown: await shell.showUpdateFile(),
      };
    });

    expect(answers).toEqual({
      offered: { offered: null, notInstalled: null },
      restart: 'nothing',
      shown: false,
    });
    expect(await page.getByRole('button', { name: /^Update to/ }).count()).toBe(0);
  });

  // A quit whose install failed keeps it (#455): the next start of the same version says so, once.
  it('says at the start that a quit before could not install an update, and only then', async () => {
    const profile = await run.profile();
    const record = join(profile.path, 'update-not-installed.json');
    // A build that does not update itself is 0.0.0 (apps/desktop/package.json).
    await writeFile(record, JSON.stringify({ version: '1.0.0-beta.70', from: '0.0.0' }));
    const scia = await run.launch(profile);

    const notice = noticesIn(scia.page).filter({
      hasText: /^Scia could not install 1\.0\.0-.?beta\.70\. Download it from/,
    });
    await notice.waitFor();
    const answer = await scia.page.evaluate(() =>
      (window as unknown as { scia: { updateOffered(): Promise<unknown> } }).scia.updateOffered(),
    );
    expect(answer).toEqual({ offered: null, notInstalled: '1.0.0-beta.70' });
    // Cleared once read, without the start waiting for it: the start after says nothing of it.
    // Main's log says so; the file is not read meanwhile, which a rename onto it would meet (#346).
    await until(async () => (await profile.log()).includes('update_record_cleared'));
    await scia.quit();

    const again = await run.launch(profile);
    await again.page.getByRole('banner').waitFor();
    expect(
      await again.page.evaluate(() =>
        (window as unknown as { scia: { updateOffered(): Promise<unknown> } }).scia.updateOffered(),
      ),
    ).toEqual({ offered: null, notInstalled: null });
  });
});
