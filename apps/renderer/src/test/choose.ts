import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Chooses in a menu of ViraUI's, whose options are on the page while it is open.
export async function choose(menu: HTMLElement, option: string): Promise<void> {
  if (menu.getAttribute('aria-expanded') !== 'true') await userEvent.click(menu);
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

export const kindMenu = (): HTMLElement => screen.getByRole('button', { name: /^Kind: / });

export async function chooseKind(kind: string): Promise<void> {
  await userEvent.click(kindMenu());
  await userEvent.click(await screen.findByRole('menuitemradio', { name: kind }));
}
