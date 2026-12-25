// Of the items beyond `item`, the nearest first, the one about a page away: the farthest that fits
// in sight with it, whatever their heights, else the next.
export function aPageFrom(
  item: HTMLElement,
  beyond: readonly HTMLElement[],
): HTMLElement | undefined {
  // The least that any area they scroll in shows of itself, without what the notices cover.
  let page = Infinity;
  for (let area = beyond[0]?.parentElement; area; area = area.parentElement) {
    const { overflowY, scrollPaddingBottom } = getComputedStyle(area);
    if (overflowY !== 'auto' && overflowY !== 'scroll') continue;
    page = Math.min(page, area.clientHeight - (Number.parseFloat(scrollPaddingBottom) || 0));
  }
  const from = item.getBoundingClientRect();
  const past = beyond.findIndex((each) => {
    const to = each.getBoundingClientRect();
    return Math.max(to.bottom - from.top, from.bottom - to.top) > page;
  });
  return past === -1 ? beyond.at(-1) : beyond[Math.max(past - 1, 0)];
}
