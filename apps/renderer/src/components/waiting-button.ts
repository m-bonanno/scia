// Whether a point is on a button that waits for an answer. ViraUI lets a press through one, to the
// row under it: the second click of a double click would select it (#638).
export function onWaitingButton(
  within: Element,
  { clientX, clientY }: { readonly clientX: number; readonly clientY: number },
): boolean {
  return [...within.querySelectorAll('button[aria-busy="true"]')].some((button) => {
    const { left, right, top, bottom } = button.getBoundingClientRect();
    return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
  });
}
