import { BundleStatus, DownloadStatus, MagnetStatus } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { actionLabel, barActions, type LiveRows } from './bar-actions.ts';

const live: LiveRows = {
  downloads: new Map([
    ['ready', { status: DownloadStatus.Ready }],
    ['queued', { status: DownloadStatus.Queued }],
    ['running', { status: DownloadStatus.Downloading }],
    ['paused', { status: DownloadStatus.Paused }],
    ['failed', { status: DownloadStatus.Failed }],
    ['done', { status: DownloadStatus.Completed }],
  ]),
  magnets: new Map([
    ['m-failed', { status: MagnetStatus.Failed }],
    ['m-fetching', { status: MagnetStatus.Fetching }],
  ]),
  bundles: new Map([
    ['b-failed', { status: BundleStatus.Failed }],
    ['b-choosing', { status: BundleStatus.Choosing }],
  ]),
};

const everything = new Set([
  'download:ready',
  'download:queued',
  'download:running',
  'download:paused',
  'download:failed',
  'download:done',
  'magnet:m-failed',
  'magnet:m-fetching',
  'bundle:b-failed',
]);

describe('barActions', () => {
  it('gives each action the selected rows it applies to, from the list as the engine last said it', () => {
    expect(barActions(everything, live)).toEqual({
      total: 9,
      start: ['ready'],
      pause: ['queued', 'running'],
      resume: ['paused'],
      retry: { downloads: ['failed'], magnets: ['m-failed'], bundles: ['b-failed'] },
      remove: {
        downloads: ['ready', 'queued', 'running', 'paused', 'failed', 'done'],
        magnets: ['m-failed', 'm-fetching'],
        bundles: ['b-failed'],
      },
      // Neither completed nor ready: what a removal throws the bytes of away.
      unfinished: 4,
      // Finished downloads: the files a trash sends to the system's trash.
      trash: ['done'],
      trashing: ['ready', 'queued', 'running', 'paused', 'failed', 'done'],
    });
  });

  it('gives an action nothing when no selected row is one it applies to', () => {
    const actions = barActions(new Set(['download:done', 'bundle:b-choosing']), live);

    expect(actions).toMatchObject({
      total: 2,
      start: [],
      pause: [],
      resume: [],
      retry: { downloads: [], magnets: [], bundles: [] },
      remove: { downloads: ['done'], magnets: [], bundles: ['b-choosing'] },
      unfinished: 0,
      trash: ['done'],
      trashing: ['done'],
    });
  });
});

describe('actionLabel', () => {
  it('is the word alone when the action applies to every selected row', () => {
    expect(actionLabel('Pause', 5, 5)).toBe('Pause');
  });

  it('says how many of the selected rows it applies to when it leaves some out', () => {
    expect(actionLabel('Pause', 3, 5)).toBe('Pause 3 of 5');
    expect(actionLabel('Retry', 1000, 2000)).toBe('Retry 1,000 of 2,000');
  });
});
