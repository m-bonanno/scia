// Asks of the engine answer in the order they like (#59). The newest answered ask is kept once no
// newer ask is still on its way: an older answer never undoes a newer one, and an answer whose
// newer asks all failed is still what the engine said last. Each caller gets its own answer.
export function orderedAsks<T>(keep: (answer: T) => void): (ask: Promise<T>) => Promise<T> {
  let asked = 0;
  let kept = 0;
  let newest: { readonly at: number; readonly answer: T } | undefined;
  const pending = new Set<number>();
  const settle = () => {
    if (newest === undefined || newest.at <= kept) return;
    const { at, answer } = newest;
    if ([...pending].some((other) => other > at)) return;
    kept = at;
    keep(answer);
  };
  return (ask) => {
    asked += 1;
    const at = asked;
    pending.add(at);
    return ask.then(
      (answer) => {
        pending.delete(at);
        if (newest === undefined || at > newest.at) newest = { at, answer };
        settle();
        return answer;
      },
      (error: unknown) => {
        pending.delete(at);
        settle();
        throw error;
      },
    );
  };
}
