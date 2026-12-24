import { FileKind } from '@scia/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { KindMenu, type KindMenuHandle } from './kind-menu.tsx';

describe('KindMenu (#489)', () => {
  it('is named "Kind", and offers every kind after "All kinds", in order', () => {
    render(<KindMenu kind={null} onChange={vi.fn()} />);
    expect(screen.getByRole('combobox', { name: 'Kind' })).toHaveValue('all');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'All kinds',
      'Video',
      'Audio',
      'Archive',
      'Program',
      'Document',
      'Image',
      'Other',
    ]);
  });

  it('says the kind chosen, and null for "All kinds"', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<KindMenu kind={null} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByRole('combobox'), 'Audio');
    expect(onChange).toHaveBeenLastCalledWith(FileKind.Audio);

    rerender(<KindMenu kind={FileKind.Audio} onChange={onChange} />);
    expect(screen.getByRole('combobox')).toHaveValue('audio');
    await userEvent.selectOptions(screen.getByRole('combobox'), 'All kinds');
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('wears the tab in use’s look while a kind is chosen, an unpressed tab’s at rest', () => {
    const { rerender } = render(<KindMenu kind={null} onChange={vi.fn()} />);
    expect(screen.getByRole('combobox')).toHaveClass('text-muted-foreground');
    expect(screen.getByRole('combobox')).not.toHaveClass('bg-tonal');
    rerender(<KindMenu kind={FileKind.Video} onChange={vi.fn()} />);
    expect(screen.getByRole('combobox')).toHaveClass('bg-tonal', 'text-foreground');
  });

  it('is an icon named by its tooltip at rest, and says the kind once one is chosen (#534)', () => {
    const { rerender } = render(<KindMenu kind={null} onChange={vi.fn()} />);
    const menu = screen.getByRole('combobox', { name: 'Kind' });
    expect(menu).toHaveClass('w-8');
    expect(menu).toHaveAttribute('title', 'All kinds');

    rerender(<KindMenu kind={FileKind.Video} onChange={vi.fn()} />);
    expect(menu).toBeInTheDocument();
    expect(menu).not.toHaveClass('w-8');
    expect(menu).not.toHaveAttribute('title');
  });

  it('takes the focus when asked', () => {
    const handle = createRef<KindMenuHandle>();
    render(<KindMenu ref={handle} kind={null} onChange={vi.fn()} />);
    handle.current?.focus();
    expect(screen.getByRole('combobox')).toHaveFocus();
  });
});
