import { DEFAULT_API_PORT } from '@scia/contracts/endpoint';
import { checkPairing, OUTCOME_TEXT, type Pairing, SendOutcome } from './scia-client.ts';
import { loadSettings, saveSettings } from './storage.ts';

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`options.html is missing #${id}`);
  return found;
}

const form = element('form', HTMLFormElement);
const token = element('token', HTMLInputElement);
const port = element('port', HTMLInputElement);
const intercept = element('intercept', HTMLInputElement);
const result = element('result', HTMLParagraphElement);
const offer = element('offer', HTMLDivElement);
const take = element('take', HTMLButtonElement);

async function show(): Promise<void> {
  const settings = await loadSettings();
  token.value = settings.token;
  port.value = String(settings.port);
  intercept.checked = settings.interceptDownloads;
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
}

async function save(): Promise<void> {
  const typedPort = Number(port.value);
  const settings = {
    token: token.value.trim(),
    port:
      Number.isInteger(typedPort) && typedPort > 0 && typedPort <= 65_535
        ? typedPort
        : DEFAULT_API_PORT,
    interceptDownloads: intercept.checked,
  };
  await saveSettings(settings);
  port.value = String(settings.port);
  await check(settings);
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void save();
});

take.addEventListener('click', () => {
  intercept.checked = true;
  offer.hidden = true;
  void save();
});

void show();
