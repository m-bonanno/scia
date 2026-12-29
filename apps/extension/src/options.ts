import { DEFAULT_API_PORT } from '@scia/contracts/endpoint';
import { sitesOf } from './kept-sites.ts';
import { checkPairing, OUTCOME_TEXT, type Pairing, SendOutcome } from './scia-client.ts';
import { loadSettings, saveSettings } from './storage.ts';
import { wearLastTheme, wearThemeOfScia } from './theme.ts';

wearLastTheme();

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`options.html is missing #${id}`);
  return found;
}

const form = element('form', HTMLFormElement);
const token = element('token', HTMLInputElement);
const port = element('port', HTMLInputElement);
const intercept = element('intercept', HTMLInputElement);
const which = element('which', HTMLDivElement);
const size = element('size', HTMLSelectElement);
const sites = element('sites', HTMLTextAreaElement);
const searchOver = element('search-over', HTMLSelectElement);
const count = element('count', HTMLInputElement);
const result = element('result', HTMLParagraphElement);
const offer = element('offer', HTMLDivElement);
const take = element('take', HTMLButtonElement);

const NEVER = 'never';

async function show(): Promise<void> {
  const settings = await loadSettings();
  token.value = settings.token;
  port.value = String(settings.port);
  intercept.checked = settings.interceptDownloads;
  which.hidden = !intercept.checked;
  size.value = String(settings.takeFromBytes);
  sites.value = settings.keptSites.join('\n');
  searchOver.value = settings.searchOver === null ? NEVER : String(settings.searchOver);
  count.checked = settings.countOnIcon;
  // A wrong code opens this page: it says so at once.
  if (settings.token !== '') await check(settings);
}

let latest: Pairing | undefined;

async function check(pairing: Pairing): Promise<void> {
  latest = pairing;
  const outcome = await checkPairing(pairing);
  // A slower answer about a code replaced meanwhile.
  if (latest !== pairing) return;
  result.textContent =
    outcome === SendOutcome.Sent
      ? 'Paired: Scia answers and recognizes the code.'
      : OUTCOME_TEXT[outcome];
  result.className = outcome === SendOutcome.Sent ? 'muted' : 'problem';
  offer.hidden = outcome !== SendOutcome.Sent || intercept.checked;
  if (outcome === SendOutcome.Sent) void wearThemeOfScia(pairing);
}

async function save(): Promise<void> {
  const typedPort = Number(port.value);
  const pairing = {
    token: token.value.trim(),
    port:
      Number.isInteger(typedPort) && typedPort > 0 && typedPort <= 65_535
        ? typedPort
        : DEFAULT_API_PORT,
  };
  await saveSettings(pairing);
  port.value = String(pairing.port);
  await check(pairing);
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void save();
});

// All but the pairing is kept as it is changed (#743).
function keepIntercept(): void {
  which.hidden = !intercept.checked;
  if (intercept.checked) offer.hidden = true;
  void saveSettings({ interceptDownloads: intercept.checked });
}
intercept.addEventListener('change', keepIntercept);
take.addEventListener('click', () => {
  intercept.checked = true;
  keepIntercept();
  // The button that had the focus is gone.
  intercept.focus();
});
size.addEventListener('change', () => {
  void saveSettings({ takeFromBytes: Number(size.value) });
});
// At each key: the page may be closed with the field still in use.
sites.addEventListener('input', () => {
  void saveSettings({ keptSites: sitesOf(sites.value) });
});
sites.addEventListener('change', () => {
  sites.value = sitesOf(sites.value).join('\n');
});
searchOver.addEventListener('change', () => {
  void saveSettings({
    searchOver: searchOver.value === NEVER ? null : Number(searchOver.value),
  });
});
count.addEventListener('change', () => {
  void saveSettings({ countOnIcon: count.checked });
});

void show();
