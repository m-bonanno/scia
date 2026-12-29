import { API_PREFIX } from '@scia/contracts/endpoint';
import { isTheme } from '@scia/contracts/theme';
import { authorized, origin, type Pairing } from './scia-client.ts';

const LAST = 'theme';

function wear(theme: unknown): void {
  if (!isTheme(theme)) return;
  document.documentElement.dataset.theme = theme;
  // Read again before the first paint, which the page's script holds back (`blocking="render"`):
  // `chrome.storage` answers later.
  localStorage.setItem(LAST, theme);
}

export function wearLastTheme(): void {
  wear(localStorage.getItem(LAST));
}

// The theme chosen in Scia (#747). A Scia closed, or older than the question, leaves the last one.
export async function wearThemeOfScia(pairing: Pairing): Promise<void> {
  try {
    const response = await fetch(`${origin(pairing.port)}${API_PREFIX}/extension/theme`, {
      headers: await authorized(pairing),
    });
    if (!response.ok) return;
    const { data } = (await response.json()) as { data?: { theme?: unknown } };
    wear(data?.theme);
  } catch {
    // Its colours are no reason to say anything.
  }
}
