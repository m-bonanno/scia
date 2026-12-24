import type { Download } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { aDownload } from '@/test/a-download.ts';
import { GroupBar } from './group-bar.tsx';

let next = 0;
const aFile = (overrides: Partial<Download>): Download => {
  next += 1;
  return aDownload({ id: `f${String(next)}`, group: 'g1', segments: [], ...overrides });
};

const completed = (totalBytes: number) =>
  aFile({ status: DownloadStatus.Completed, totalBytes, downloadedBytes: totalBytes });

function stretchesOf(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>('[role="progressbar"] > div')].map((node) => ({
    left: Number.parseFloat(node.style.left),
    width: Number.parseFloat(node.style.width),
  }));
}

describe('GroupBar', () => {
  it('gives each file a stretch as wide as its size, where it stands in the group', () => {
    const { container } = render(
      <GroupBar files={[completed(100), completed(200), completed(100)]} />,
    );

    expect(stretchesOf(container)).toEqual([
      { left: 0, width: 25 },
      { left: 25, width: 50 },
      { left: 75, width: 25 },
    ]);
    expect(screen.getByRole('progressbar', { name: 'Progress' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
  });

  it('fills each file from its start as far as its bytes', () => {
    const { container } = render(
      <GroupBar
        files={[
          completed(100),
          aFile({ status: DownloadStatus.Downloading, totalBytes: 200, downloadedBytes: 100 }),
          aFile({ status: DownloadStatus.Queued, totalBytes: 100, downloadedBytes: 0 }),
        ]}
      />,
    );

    expect(stretchesOf(container)).toEqual([
      { left: 0, width: 25 },
      { left: 25, width: 25 },
      { left: 75, width: 0 },
    ]);
    expect(screen.getByRole('progressbar', { name: 'Progress' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    );
  });

  it('gives a file of unknown size the mean of the sizes known, and says no value', () => {
    const { container } = render(
      <GroupBar
        files={[
          completed(100),
          completed(300),
          aFile({
            status: DownloadStatus.Downloading,
            totalBytes: null,
            downloadedBytes: 50,
            timeline: { totalMs: 1000, segments: [{ start: 0, end: 1000, downloaded: 500 }] },
          }),
        ]}
      />,
    );

    // 100, 300 and the mean, 200, of 600: the stream half done.
    const rounded = stretchesOf(container).map(({ left, width }) => [
      Math.round(left * 100) / 100,
      Math.round(width * 100) / 100,
    ]);
    expect(rounded).toEqual([
      [0, 16.67],
      [16.67, 50],
      [66.67, 16.67],
    ]);
    expect(screen.getByRole('progressbar', { name: 'Progress' })).not.toHaveAttribute(
      'aria-valuenow',
    );
  });

  it.each([
    [DownloadStatus.Downloading, 'bg-accent'],
    [DownloadStatus.Completed, 'bg-accent'],
    [DownloadStatus.Paused, 'bg-paused'],
    [DownloadStatus.Failed, 'bg-destructive'],
    [DownloadStatus.Queued, 'bg-muted-foreground'],
  ])('fills the bytes of a %s file in its own tone', (status, tone) => {
    const { container } = render(
      <GroupBar
        files={[completed(100), aFile({ status, totalBytes: 100, downloadedBytes: 40 })]}
      />,
    );

    const [, stretch] = container.querySelectorAll('[role="progressbar"] > div');
    expect(stretch).toHaveClass(tone);
  });

  it('moves without a measure while a file of a group of no known size runs', () => {
    const { container } = render(
      <GroupBar
        files={[
          aFile({ status: DownloadStatus.Downloading, totalBytes: null, downloadedBytes: 10 }),
          aFile({ status: DownloadStatus.Queued, totalBytes: null, downloadedBytes: 0 }),
        ]}
      />,
    );

    // Standing still under reduced motion, a quarter would read as 25 % done (#537).
    expect(container.querySelector('.animate-indeterminate')).toHaveClass(
      'motion-reduce:w-full',
      'motion-reduce:animate-none',
    );
    expect(screen.getByRole('progressbar', { name: 'Progress' })).not.toHaveAttribute(
      'aria-valuenow',
    );
  });

  it('draws an empty track while nothing of a group of no known size runs', () => {
    const { container } = render(
      <GroupBar
        files={[aFile({ status: DownloadStatus.Queued, totalBytes: null, downloadedBytes: 0 })]}
      />,
    );

    expect(screen.getByRole('progressbar', { name: 'Progress' })).toBeEmptyDOMElement();
    expect(container.querySelector('.animate-indeterminate')).toBeNull();
  });

  // A stretch moves to its new width over 300 ms only while every stretch stays where it is: a
  // size that arrives or a file that leaves moves them all, and the bar is drawn anew at once, so
  // that it never goes back while its bytes stay (#316).
  it('keeps its stretches while the layout stays, and draws anew when a size arrives', () => {
    const first = completed(100);
    const second = aFile({
      status: DownloadStatus.Downloading,
      totalBytes: null,
      downloadedBytes: 10,
    });
    const { rerender } = render(<GroupBar files={[first, second]} />);
    const before = screen.getByRole('progressbar');

    rerender(<GroupBar files={[first, { ...second, downloadedBytes: 20 }]} />);
    expect(screen.getByRole('progressbar')).toBe(before);

    rerender(<GroupBar files={[first, { ...second, totalBytes: 100, downloadedBytes: 20 }]} />);
    expect(screen.getByRole('progressbar')).not.toBe(before);
  });

  it('draws anew when a file leaves', () => {
    const files = [completed(100), completed(100)];
    const { rerender } = render(<GroupBar files={files} />);
    const before = screen.getByRole('progressbar');

    rerender(<GroupBar files={files.slice(1)} />);

    expect(screen.getByRole('progressbar')).not.toBe(before);
  });
});
