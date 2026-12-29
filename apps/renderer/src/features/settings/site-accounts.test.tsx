import { ApiErrorCode, SiteId } from '@scia/contracts';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api.ts';
import { SiteAccountsSection } from './site-accounts.tsx';
import { useKeptServices } from './use-kept-services.ts';

const ignore = () => undefined;

// As Settings holds it: what outlives a visit, always; the section, while it is open.
function Section({
  open = true,
  ...props
}: Omit<ComponentProps<typeof SiteAccountsSection>, 'services'> & { readonly open?: boolean }) {
  const services = useKeptServices();
  return open ? <SiteAccountsSection {...props} services={services} /> : null;
}

describe('SiteAccountsSection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const holding = (...sites: SiteId[]) =>
    vi
      .spyOn(api, 'siteSessions')
      .mockResolvedValue(sites.map((site) => ({ site, notRead: false })));
  const rowOf = (name: string) =>
    within(screen.getAllByRole('listitem').find((row) => within(row).queryByText(name) !== null)!);

  it('draws nothing while no site is held', async () => {
    const read = holding();
    const { container } = render(<Section onError={ignore} takeFocus={ignore} />);

    await waitFor(() => {
      expect(read).toHaveBeenCalled();
    });
    expect(container).toBeEmptyDOMElement();
  });

  it('names each site held, and forgets one at a second press', async () => {
    holding(SiteId.Instagram, SiteId.X);
    const forget = vi.spyOn(api, 'forgetSiteSession').mockResolvedValue(undefined);
    const takeFocus = vi.fn();
    render(<Section onError={ignore} takeFocus={takeFocus} />);
    await screen.findByRole('region', { name: 'Your accounts' });

    const button = rowOf('Instagram').getByRole('button', { name: 'Forget Instagram' });
    await userEvent.click(button);
    expect(forget).not.toHaveBeenCalled();
    await userEvent.click(button);

    await waitFor(() => {
      expect(screen.queryByText('Instagram')).toBeNull();
    });
    expect(forget).toHaveBeenCalledExactlyOnceWith(SiteId.Instagram);
    expect(screen.getByText('X')).toBeInTheDocument();
    expect(takeFocus).toHaveBeenCalledOnce();
  });

  it('draws at once, at the next visit, the sites it drew last', async () => {
    const read = holding(SiteId.X);
    const { rerender } = render(<Section onError={ignore} takeFocus={ignore} />);
    await screen.findByText('X');
    rerender(<Section open={false} onError={ignore} takeFocus={ignore} />);
    read.mockReturnValue(new Promise(ignore));

    rerender(<Section onError={ignore} takeFocus={ignore} />);

    expect(screen.getByText('X')).toBeInTheDocument();
  });

  it('says a session it could not read back, which is forgotten as any other', async () => {
    vi.spyOn(api, 'siteSessions').mockResolvedValue([{ site: SiteId.X, notRead: true }]);
    render(<Section onError={ignore} takeFocus={ignore} />);

    expect(await screen.findByText(/could not read back/)).toBeInTheDocument();
    const forget = screen.getByRole('button', { name: 'Forget X' });
    expect(forget).toBeEnabled();
    expect(forget).toHaveAccessibleDescription(/could not read back/);
  });

  it('leaves the page with the last site', async () => {
    holding(SiteId.TikTok);
    vi.spyOn(api, 'forgetSiteSession').mockResolvedValue(undefined);
    render(<Section onError={ignore} takeFocus={ignore} />);

    const button = await screen.findByRole('button', { name: 'Forget TikTok' });
    await userEvent.click(button);
    await userEvent.click(button);

    await waitFor(() => {
      expect(screen.queryByRole('region')).toBeNull();
    });
  });

  it('keeps a site it could not forget, and says so', async () => {
    holding(SiteId.Facebook);
    vi.spyOn(api, 'forgetSiteSession').mockRejectedValue(
      new ApiError(500, ApiErrorCode.InternalError, 'The engine failed on this request.'),
    );
    render(<Section onError={ignore} takeFocus={ignore} />);

    const button = await screen.findByRole('button', { name: 'Forget Facebook' });
    expect(button).not.toHaveAttribute('aria-describedby');
    await userEvent.click(button);
    await userEvent.click(button);

    const why = await screen.findByRole('alert');
    expect(why).not.toBeEmptyDOMElement();
    expect(button).toHaveAccessibleDescription(why.textContent);
    expect(screen.getByText('Facebook')).toBeInTheDocument();
  });

  it('tells that the sites could not be read', async () => {
    const failure = new Error('gone');
    vi.spyOn(api, 'siteSessions').mockRejectedValue(failure);
    const onError = vi.fn();
    render(<Section onError={onError} takeFocus={ignore} />);

    await waitFor(() => {
      expect(onError).toHaveBeenCalledWith(failure);
    });
  });
});
