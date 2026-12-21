import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Select } from './select.tsx';

const OPTIONS = [
  { value: 'one', label: 'One' },
  { value: 'two', label: 'Two' },
];

describe('Select', () => {
  it('offers its options in order, shows its value, and says what was chosen', async () => {
    const onChange = vi.fn();
    render(<Select aria-label="Number" value="two" options={OPTIONS} onChange={onChange} />);
    const select = screen.getByRole('combobox', { name: 'Number' });

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'One',
      'Two',
    ]);
    expect(select).toHaveValue('two');
    await userEvent.selectOptions(select, 'one');
    expect(onChange).toHaveBeenCalledWith('one');
  });

  it('draws lucide’s chevron, hidden from a screen reader, over the system’s arrow', () => {
    const { container } = render(
      <Select aria-label="Number" value="one" options={OPTIONS} onChange={vi.fn()} />,
    );
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('combobox')).toHaveClass('appearance-none');
  });
});
