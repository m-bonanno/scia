// A local rule rather than a selector of `no-restricted-syntax`: the sleep of `timers/promises` is
// imported under any name (`setTimeout as sleep`), and a promise's sleep is told from a bounded wait
// by what its timer calls, which only the variables' references can follow.
//
// What it does not follow, left to the review (#400): a sleep taken apart from its namespace
// (`const { setTimeout: s } = timers`), a `resolve` handed on before its timer (`const done =
// resolve`, `resolve.bind(null)`), and a sleep in a helper a spec calls, whose polling interval is a
// wait by design. A `resolve` called in a function nested in a timer's callback is read as the
// timer's, even when that function waits for a state of its own; and any call `resolve` is handed
// to outside a timer, `console.log(resolve)` too, is read as another road to it.

const TIMERS = new Set(['timers/promises', 'node:timers/promises']);

// No delay, or a delay of 0, is a turn of the event loop, not a sleep: Node gives both 1 ms.
const isTurn = (delay) => delay === undefined || (delay.type === 'Literal' && delay.value === 0);

const isCallOf = (node, callee) => node.type === 'CallExpression' && node.callee === callee;

const nameOf = (property) => (property.type === 'Literal' ? property.value : property.name);

// `object.name` or `object['name']`, when `node` is that object; undefined otherwise.
function memberOf(node, name) {
  const parent = node?.parent;
  return parent?.type === 'MemberExpression' &&
    parent.object === node &&
    nameOf(parent.property) === name
    ? parent
    : undefined;
}

// The sleep a reference to an import of `timers/promises` stands for: `setTimeout` itself,
// `scheduler.wait`, or either of them on a namespace or a default import. Any other name imported
// has neither member.
function sleepOf(identifier, imported) {
  if (imported === 'setTimeout') return identifier;
  if (imported === 'scheduler') return memberOf(identifier, 'wait');
  return memberOf(identifier, 'setTimeout') ?? memberOf(memberOf(identifier, 'scheduler'), 'wait');
}

// `setTimeout`, `globalThis.setTimeout`, `timers['setTimeout']`.
const isSetTimeout = (callee) =>
  callee.type === 'Identifier'
    ? callee.name === 'setTimeout'
    : callee.type === 'MemberExpression' && nameOf(callee.property) === 'setTimeout';

const isTimer = (node) => node?.type === 'CallExpression' && isSetTimeout(node.callee);
const isTimerOf = (node, callback) => isTimer(node) && node.arguments[0] === callback;

function functionAround(node) {
  let around = node.parent;
  while (around !== null && !around.type.includes('Function')) around = around.parent;
  return around;
}

// `setTimeout((done) => done(), 50, resolve)`: the callback calls the parameter `resolve` lands in.
function calledByCallback(timer, index) {
  const [callback] = timer.arguments;
  const param = callback?.params?.[index - 2];
  return param?.type === 'Identifier' &&
    /Function/.test(callback.type) &&
    callback.body.type !== 'BlockStatement'
    ? callback.body.type === 'CallExpression' && callback.body.callee.name === param.name
    : false;
}

// The timer a reference to a promise's `resolve` is handed to, or is called in the callback of,
// directly or in a function nested in it; undefined for a reference outside every timer.
function timerResolvedBy(identifier, executor) {
  const { parent } = identifier;
  if (isTimerOf(parent, identifier)) return parent;
  if (isTimer(parent)) {
    const index = parent.arguments.indexOf(identifier);
    return index >= 2 && calledByCallback(parent, index) ? parent : undefined;
  }
  if (!isCallOf(parent, identifier)) return undefined;
  for (
    let fn = functionAround(identifier);
    fn !== null && fn !== executor;
    fn = functionAround(fn)
  ) {
    if (isTimerOf(fn.parent, fn)) return fn.parent;
  }
  return undefined;
}

// A road to `resolve` outside every timer: called, or handed to a call, such as `read.then(…)`.
const isRoad = (identifier) =>
  isCallOf(identifier.parent, identifier) ||
  (identifier.parent.type === 'CallExpression' && identifier.parent.arguments.includes(identifier));

// `Promise.race([x, new Promise(…)])`, `Promise.race([x, sleep(1000, -1)])`: the timer's half of a
// race bounds the other half. A race of sleeps alone passes with it, left to the review.
const inRace = (node) =>
  node.parent.type === 'ArrayExpression' &&
  node.parent.parent.type === 'CallExpression' &&
  node.parent.parent.callee.type === 'MemberExpression' &&
  node.parent.parent.callee.object.name === 'Promise' &&
  nameOf(node.parent.parent.callee.property) === 'race';

export default {
  meta: {
    type: 'problem',
    docs: { description: 'A spec waits for a state, not for a fixed time.' },
    schema: [],
    messages: {
      fixed:
        'A fixed sleep: wait for a state (`until`, `vi.waitFor`), or inject the delay. A wait that is the case itself says so where it stands: `// eslint-disable-next-line scia/no-fixed-sleep -- <why>` (docs/development/testing.md, "Writing a spec").',
    },
  },
  create(context) {
    const report = (node) => context.report({ node, messageId: 'fixed' });

    return {
      ImportDeclaration(declaration) {
        if (!TIMERS.has(declaration.source.value)) return;
        for (const variable of context.sourceCode.getDeclaredVariables(declaration)) {
          // A namespace or a default import names nothing it imports.
          const { imported } = variable.defs[0].node;
          const importedName = imported && nameOf(imported);
          // Every use of the sleep, a call or an alias handed on (`.map(sleep)`), but a turn.
          for (const { identifier } of variable.references) {
            const sleep = sleepOf(identifier, importedName);
            if (sleep === undefined) continue;
            const call = isCallOf(sleep.parent, sleep) ? sleep.parent : undefined;
            if (call !== undefined && (isTurn(call.arguments[0]) || inRace(call))) continue;
            report(call ?? sleep);
          }
        }
      },
      // A promise that a timer resolves: one that only bounds a wait — rejects, ends what it
      // waits for, resolves beside another road, or is the timer's half of a race — is a deadline,
      // not a sleep.
      'NewExpression[callee.name="Promise"]'(promise) {
        const [executor] = promise.arguments;
        if (!executor?.type.endsWith('FunctionExpression') || inRace(promise)) return;
        const [first] = executor.params;
        const resolve = context.sourceCode
          .getDeclaredVariables(executor)
          .find(({ identifiers }) => identifiers[0] === first);
        const roads = (resolve?.references ?? []).map(({ identifier }) => ({
          identifier,
          timer: timerResolvedBy(identifier, executor),
        }));
        const byTimer = roads.some(
          ({ timer }) => timer !== undefined && !isTurn(timer.arguments[1]),
        );
        const byOther = roads.some(
          ({ identifier, timer }) => timer === undefined && isRoad(identifier),
        );
        if (byTimer && !byOther) report(promise);
      },
      // `promisify(setTimeout)`, `util.promisify(setTimeout)`: Node's own sleep, made by hand.
      'CallExpression:matches([callee.name="promisify"], [callee.property.name="promisify"])'(
        call,
      ) {
        const [made] = call.arguments;
        if (made && isSetTimeout(made)) report(call);
      },
      'CallExpression[callee.property.name="waitForTimeout"]'(call) {
        if (!isTurn(call.arguments[0])) report(call);
      },
    };
  },
};
