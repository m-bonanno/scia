import { afterEach, describe, expect, it, vi } from 'vitest';
import { aPageFrom } from './a-page.ts';

// Items of these heights, 10 px apart, in an area that shows `shown` px of itself.
function itemsIn(shown: number, heights: readonly number[], padding = ''): HTMLElement[] {
  const area = document.createElement('div');
  area.style.overflowY = 'scroll';
  area.style.setProperty('--notices-height', padding);
  Object.defineProperty(area, 'clientHeight', { value: shown });
  document.body.append(area);
  let top = 0;
  return heights.map((height) => {
    const item = document.createElement('div');
    vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 100, height));
    top += height + 10;
    area.append(item);
    return item;
  });
}

const down = (items: readonly HTMLElement[], at: number) =>
  items.indexOf(aPageFrom(items[at]!, items.slice(at + 1))!);
const up = (items: readonly HTMLElement[], at: number) =>
  items.indexOf(aPageFrom(items[at]!, items.slice(0, at).reverse())!);

afterEach(() => {
  document.body.replaceChildren();
});

describe('aPageFrom', () => {
  it('goes to the farthest item in sight with the one it leaves, whatever their heights', () => {
    const items = itemsIn(200, [50, 50, 80, 50, 50, 50]);

    // 50 + 10 + 50 + 10 + 80 = 200: the third fits, the fourth does not.
    expect(down(items, 0)).toBe(2);
    expect(up(items, 5)).toBe(3);
  });

  it('goes to the next item when that alone is taller than a page', () => {
    const items = itemsIn(100, [50, 300, 50]);

    expect(down(items, 0)).toBe(1);
    expect(up(items, 2)).toBe(1);
  });

  it('stops at the last item and at the first, and goes nowhere past them', () => {
    const items = itemsIn(1000, [50, 50, 50]);

    expect(down(items, 0)).toBe(2);
    expect(up(items, 2)).toBe(0);
    expect(down(items, 2)).toBe(-1);
    expect(up(items, 0)).toBe(-1);
  });

  it('counts no item the notices cover', () => {
    expect(down(itemsIn(200, [50, 50, 50, 50], '80px'), 0)).toBe(1);
  });
});
