import { API_PREFIX } from '@scia/contracts/endpoint';
import { isFont } from '@scia/contracts/font';
import { isTheme } from '@scia/contracts/theme';
import { authorized, origin, type Pairing } from './scia-client.ts';

// Kept by the names the page wears them under, and read again before the first paint, which the
// page's script holds back (`blocking="render"`): `chrome.storage` answers later.
const WORN = { theme: isTheme, font: isFont } as const;
const NAMES = ['theme', 'font'] as const;

function wear(chosen: Readonly<Partial<Record<keyof typeof WORN, unknown>>>): void {
  for (const name of NAMES) {
    const value = chosen[name];
    if (!WORN[name](value)) continue;
    document.documentElement.dataset[name] = value;
    localStorage.setItem(name, value);
  }
}

export function wearLastTheme(): void {
  wear({ theme: localStorage.getItem('theme'), font: localStorage.getItem('font') });
}

// The theme and the font chosen in Scia (#747, #723). A Scia closed, or older than the question,
// leaves the last ones.
export async function wearThemeOfScia(pairing: Pairing): Promise<void> {
  try {
    const response = await fetch(`${origin(pairing.port)}${API_PREFIX}/extension/theme`, {
      headers: await authorized(pairing),
    });
    if (!response.ok) return;
    const { data } = (await response.json()) as {
      data?: { theme?: unknown; font?: unknown };
    };
    wear(data ?? {});
  } catch {
    // How it looks is no reason to say anything.
  }
}
