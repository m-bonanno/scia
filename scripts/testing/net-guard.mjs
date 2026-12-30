import net from 'node:net';

// The network guard of the specs and of a mutation run (.claude/gotchas.md, "Specs"): a spec that
// forgot its local host (#847), or a mutant that points a run at a real one, meets this (#228). Every connection to a host that is not this computer is
// refused before a name is looked up, in each Node process that loads it — the workers of
// Vitest and what a spec starts, through `NODE_OPTIONS`. Two roads, each refused
// on its own (#259): Node's own `fetch`, before it opens anything, and the socket, under `http`,
// `https`, `tls` and `net` alike. A program that is not Node is refused by that config's
// environment.

// This computer is `localhost` and its loopback addresses, never a name that only reads like one:
// `127.example.invalid` and `scia.localhost` are looked up, and answered by whoever owns them.
function isLocal(host) {
  // A socket given no host connects to this computer.
  if (host === undefined || host === null || host === '') return true;
  const name = String(host)
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (net.isIPv4(name)) return name.startsWith('127.');
  if (net.isIPv6(name)) return name === '::1' || /^::ffff:127\./.test(name);
  return name === 'localhost';
}

function refusal(host) {
  return Object.assign(new Error(`net-guard refused ${String(host)}`), { code: 'NET_GUARD' });
}

// What fetch reads its input as: a Request's address, or the text of anything else.
function hostOfUrl(input) {
  try {
    return new URL(input instanceof Request ? input.url : String(input)).hostname;
  } catch {
    // Not an address at all: fetch refuses it itself.
    return undefined;
  }
}

// `connect(options)`, `connect(port, host)`, `connect(path)` — and, from `net.connect`, the same
// arguments normalised into an array (#286). A pipe's path is a string: `http` hands its socket
// `path: null` with a host.
function hostOfConnect(args) {
  let [first, second] = args;
  if (Array.isArray(first)) [first, second] = first;
  if (first !== null && typeof first === 'object') {
    return typeof first.path === 'string' ? '' : first.host;
  }
  if (typeof first === 'string' && !/^\d+$/.test(first)) return '';
  return typeof second === 'string' ? second : undefined;
}

const realFetch = globalThis.fetch;
globalThis.fetch = function guardedFetch(input, init) {
  const host = hostOfUrl(input);
  if (!isLocal(host)) return Promise.reject(refusal(host));
  return realFetch.call(this, input, init);
};

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
  const host = hostOfConnect(args);
  if (isLocal(host)) return realConnect.apply(this, args);
  // As a connection that failed: the error comes after the caller has its socket.
  process.nextTick(() => this.destroy(refusal(host)));
  return this;
};
