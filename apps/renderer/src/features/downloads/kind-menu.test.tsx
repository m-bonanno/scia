import { FileKind } from '@scia/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, type ReactNode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { chooseKind, kindMenu } from '@/test/choose.ts';
import { KindMenu, type KindMenuHandle } from './kind-menu.tsx';

function Kept({ onChange }: { readonly onChange?: (kind: FileKind | null) => void }): ReactNode {
  const [kind, setKind] = useState<FileKind | null>(null);
  return (
    <KindMenu
      kind={kind}
      onChange={(chosen) => {
        setKind(chosen);
        onChange?.(chosen);
      }}
    />
  );
}

describe('KindMenu (#489)', () => {
  it('offers every kind after "All kinds", in order, the one in force marked', async () => {
    render(<KindMenu kind={FileKind.Audio} onChange={vi.fn()} />);
    await userEvent.click(kindMenu());
    const kinds = await screen.findAllByRole('menuitemradio');
    expect(kinds.map((kind) => kind.textContent)).toEqual([
      'All kinds',
      'Video',
      'Audio',
      'Archive',
      'Program',
      'Document',
      'Image',
      'Other',
    ]);
    expect(screen.getByRole('menuitemradio', { checked: true })).toHaveTextContent('Audio');
  });

  it('says the kind chosen, and null for "All kinds"', async () => {
    const onChange = vi.fn();
    render(<Kept onChange={onChange} />);
    await chooseKind('Audio');
    expect(onChange).toHaveBeenLastCalledWith(FileKind.Audio);
    await chooseKind('All kinds');
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('is an icon named by its tooltip at rest, and says the kind once one is chosen (#534)', async () => {
    render(<Kept />);
    expect(kindMenu()).toHaveAccessibleName('Kind: All kinds');
    expect(kindMenu()).toHaveTextContent('');
    expect(kindMenu()).toHaveAttribute('data-tip', 'All kinds');

    await chooseKind('Video');
    expect(kindMenu()).toHaveAccessibleName('Kind: Video');
    expect(kindMenu()).toHaveTextContent('Video');
    expect(kindMenu()).not.toHaveAttribute('data-tip');
  });

  it('closes at a choice and has the focus back, as the icon and as the word', async () => {
    render(<Kept />);
    for (const kind of ['Video', 'All kinds']) {
      await chooseKind(kind);
      await waitFor(() => {
        expect(screen.queryByRole('menu')).toBeNull();
      });
      await waitFor(() => {
        expect(kindMenu()).toHaveFocus();
      });
    }
  });

  it('opens at a held Enter and chooses nothing', async () => {
    const onChange = vi.fn();
    render(<Kept onChange={onChange} />);
    kindMenu().focus();
    await userEvent.keyboard('{Enter>5}');
    expect(await screen.findByRole('menu')).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.keyboard('{/Enter}');
  });

  it('takes the focus when asked', () => {
    const handle = createRef<KindMenuHandle>();
    render(<KindMenu ref={handle} kind={null} onChange={vi.fn()} />);
    handle.current?.focus();
    expect(kindMenu()).toHaveFocus();
  });
});
