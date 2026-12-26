import { describe, expect, it, vi } from 'vitest';
import { orderedAsks } from './ordered-asks.ts';

function heldBack() {
  let answer: (value: number) => void = () => undefined;
  let fail: (error: unknown) => void = () => undefined;
  const ask = new Promise<number>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return { ask, answer, fail };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('orderedAsks', () => {
  it('keeps a lone answer', async () => {
    const keep = vi.fn();
    const learn = orderedAsks<number>(keep);

    await learn(Promise.resolve(1));

    expect(keep.mock.calls).toEqual([[1]]);
  });

  it('does not keep an older answer that arrives after a newer one was kept', async () => {
    const keep = vi.fn();
    const learn = orderedAsks<number>(keep);
    const first = heldBack();
    const firstLearned = learn(first.ask);

    await learn(Promise.resolve(2));
    first.answer(1);
    await firstLearned;

    expect(keep.mock.calls).toEqual([[2]]);
  });

  it('holds an older answer while a newer ask is on its way, and keeps the newer one', async () => {
    const keep = vi.fn();
    const learn = orderedAsks<number>(keep);
    const first = heldBack();
    const second = heldBack();
    const learned = [learn(first.ask), learn(second.ask)];

    first.answer(1);
    await settled();
    expect(keep).not.toHaveBeenCalled();
    second.answer(2);
    await Promise.all(learned);

    expect(keep.mock.calls).toEqual([[2]]);
  });

  it('keeps an older answer once the newer ask fails', async () => {
    const keep = vi.fn();
    const learn = orderedAsks<number>(keep);
    const first = heldBack();
    const second = heldBack();
    const firstLearned = learn(first.ask);
    const secondLearned = learn(second.ask).catch(() => undefined);

    first.answer(1);
    await firstLearned;
    second.fail(new Error('lost'));
    await secondLearned;

    expect(keep.mock.calls).toEqual([[1]]);
  });

  it('keeps an answer at once over an older ask still on its way, and never that older answer', async () => {
    const keep = vi.fn();
    const learn = orderedAsks<number>(keep);
    await learn(Promise.resolve(1));
    const second = heldBack();
    const secondLearned = learn(second.ask);

    await learn(Promise.resolve(3));
    expect(keep.mock.calls).toEqual([[1], [3]]);
    second.answer(2);
    await secondLearned;

    expect(keep.mock.calls).toEqual([[1], [3]]);
  });

  it('rejects a failure to its caller and keeps nothing by it', async () => {
    const keep = vi.fn();
    const learn = orderedAsks<number>(keep);
    const lost = new Error('lost');

    await expect(learn(Promise.reject(lost))).rejects.toBe(lost);

    expect(keep).not.toHaveBeenCalled();
  });

  it('answers each caller its own answer, kept or not', async () => {
    const keep = vi.fn();
    const learn = orderedAsks<number>(keep);
    const first = heldBack();
    const firstLearned = learn(first.ask);

    await learn(Promise.resolve(2));
    first.answer(1);

    await expect(firstLearned).resolves.toBe(1);
  });
});
