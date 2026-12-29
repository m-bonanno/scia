import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { choose } from '@/test/choose.ts';
import { SettingSelect } from './setting-select.tsx';

it('is a menu named by its label, inside the sheet it is on, which says what was chosen', async () => {
  const onChange = vi.fn();
  render(
    <div role="dialog">
      <SettingSelect
        label="Theme"
        hint="A hint."
        value="black-tie"
        options={[
          { value: 'black-tie', label: 'Black Tie' },
          { value: 'ice', label: 'Ice' },
        ]}
        onChange={onChange}
      />
      <div className="menus">
        <div />
      </div>
    </div>,
  );
  const menu = screen.getByRole('combobox', { name: 'Theme' });
  expect(menu).toHaveTextContent('Black Tie');
  menu.click();
  expect(screen.getByRole('dialog')).toContainElement(await screen.findByRole('listbox'));

  await choose(menu, 'Ice');

  expect(onChange).toHaveBeenCalledExactlyOnceWith('ice');
});
