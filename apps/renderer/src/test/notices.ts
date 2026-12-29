import { screen, waitFor, within } from '@testing-library/react';

type Place = Pick<typeof screen, 'queryByRole'>;

// ViraUI's region of the notices: in the page while empty too. Each notice in it is hidden from a
// screen reader until one has the focus: what is heard is an alert ViraUI keeps beside the region.
export function noticesShown(place: Place = screen): HTMLElement[] {
  const region = place.queryByRole('region', { name: 'Notifications', hidden: true });
  return region === null ? [] : within(region).queryAllByRole('alertdialog', { hidden: true });
}

// The region, once a notice is in it.
export async function theNotices(place: Place = screen): Promise<HTMLElement> {
  return waitFor(() => {
    const region = noticesShown(place)[0]?.parentElement ?? null;
    if (region === null) throw new Error('No notice is shown.');
    return region;
  });
}

export async function noNotices(place: Place = screen): Promise<void> {
  await waitFor(() => {
    if (noticesShown(place).length > 0) throw new Error('A notice is still shown.');
  });
}

// By its word: what is hidden from a screen reader has no name.
export function dismissals(notices: HTMLElement): HTMLElement[] {
  return within(notices)
    .queryAllByText('Dismiss')
    .map((word) => word.closest('button'))
    .filter((button) => button !== null);
}

export function theDismiss(notices: HTMLElement): HTMLElement {
  const [first] = dismissals(notices);
  if (first === undefined) throw new Error('No notice can be dismissed.');
  return first;
}
