import { describe, expect, it } from 'vitest';
import { AllCommand, allCommand } from './all-command.ts';
import { DownloadStatus } from './download.ts';
import { MagnetStatus } from './magnet.ts';

const { Completed, Downloading, Failed, Paused, Queued, Ready } = DownloadStatus;

describe('allCommand (#648)', () => {
  const commandOf = (
    paused: boolean,
    downloads: readonly DownloadStatus[],
    magnets: readonly MagnetStatus[] = [],
  ) =>
    allCommand({
      paused,
      downloads: downloads.map((status) => ({ status })),
      magnets: magnets.map((status) => ({ status })),
    });

  it('is Pause while something runs, waits its turn, or is a magnet still being fetched', () => {
    expect(commandOf(false, [Completed, Downloading])).toBe(AllCommand.Pause);
    expect(commandOf(false, [Paused, Queued])).toBe(AllCommand.Pause);
    expect(commandOf(false, [], [MagnetStatus.Fetching])).toBe(AllCommand.Pause);
  });

  it('is Resume once nothing does and something is paused, by whatever press', () => {
    expect(commandOf(false, [Paused, Completed, Failed])).toBe(AllCommand.Resume);
  });

  it('is Resume as long as Scia is paused: with nothing in the list, or one resumed by hand', () => {
    expect(commandOf(true, [])).toBe(AllCommand.Resume);
    expect(commandOf(true, [Downloading, Paused])).toBe(AllCommand.Resume);
  });

  it('is none with nothing to pause or resume', () => {
    expect(commandOf(false, [])).toBeUndefined();
    expect(commandOf(false, [Ready, Completed, Failed], [MagnetStatus.Failed])).toBeUndefined();
  });
});
