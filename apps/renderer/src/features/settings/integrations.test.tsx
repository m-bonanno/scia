import { ApiErrorCode, type Integration, type IntegrationCode } from '@scia/contracts';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api.ts';
import type { SciaBridge } from '@/lib/bridge.ts';
import { CODE_READ_MS, IntegrationsSection } from './integrations.tsx';
import { useKeptServices } from './use-kept-services.ts';

// Made up: no account anywhere has this key.
const KEY = 'spec-key-0000000000000000';
const notConnected: Integration = {
  id: 'alldebrid',
  connected: false,
  account: null,
  failure: null,
  keyNotRead: false,
};
const connected: Integration = {
  id: 'alldebrid',
  connected: true,
  // The specs run in UTC (vitest.config.ts): the day is the one written here.
  account: { name: 'ada', premium: true, premiumUntil: '2027-06-30T12:00:00.000Z' },
  failure: null,
  keyNotRead: false,
};

const ignore = () => undefined;

// As Settings holds it: the section is on the page while it is open, what outlives a visit always.
function Section({ open = false, onError }: { open?: boolean; onError: (error: unknown) => void }) {
  const services = useKeptServices();
  return open ? <IntegrationsSection services={services} onError={onError} /> : null;
}

function listing(...lists: Integration[][]) {
  const read = vi.spyOn(api, 'integrations');
  for (const list of lists.slice(0, -1)) read.mockResolvedValueOnce(list);
  return read.mockResolvedValue(lists.at(-1) ?? []);
}

async function theService() {
  return within(await screen.findByRole('listitem'));
}

async function typeAKey(key = KEY) {
  const service = await theService();
  await userEvent.click(service.getByRole('button', { name: 'Use an API key' }));
  await userEvent.type(service.getByLabelText('AllDebrid API key'), key);
  return service;
}

describe('IntegrationsSection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists the services Scia knows, and says which are not connected', async () => {
    listing([notConnected]);
    render(<Section open onError={ignore} />);

    const section = await screen.findByRole('region', { name: 'Integrations' });
    expect(within(section).getByRole('heading', { level: 3 })).toHaveTextContent('Integrations');
    const service = await theService();
    expect(service.getByText('AllDebrid')).toBeInTheDocument();
    expect(service.getByText('Not connected')).toBeInTheDocument();
    expect(service.getByRole('button', { name: 'Use an API key' })).toBeInTheDocument();
    expect(service.queryByLabelText('AllDebrid API key')).not.toBeInTheDocument();
  });

  it('asks for the key when "Use an API key" is pressed, in a field that hides it and takes the focus', async () => {
    listing([notConnected]);
    render(<Section open onError={ignore} />);
    const service = await theService();

    await userEvent.click(service.getByRole('button', { name: 'Use an API key' }));

    const field = service.getByLabelText('AllDebrid API key');
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveAttribute('autocomplete', 'off');
  });

  // Its boundary is held to no ratio: at rest and empty, the placeholder is what draws the field,
  // at 4.5:1, which the contrast spec holds (#66).
  it("says what goes in the key's field while it is empty", async () => {
    listing([notConnected]);
    render(<Section open onError={ignore} />);
    const service = await theService();

    await userEvent.click(service.getByRole('button', { name: 'Use an API key' }));

    const field = service.getByLabelText('AllDebrid API key');
    expect(field).toHaveAttribute('placeholder', 'Paste your API key');
  });

  it('brings the whole of the key’s form into sight, its buttons and a refusal too (#564)', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    listing([notConnected]);
    vi.spyOn(api, 'connectIntegration').mockRejectedValue(
      new ApiError(422, ApiErrorCode.KeyRefused, 'refused'),
    );
    render(<Section open onError={ignore} />);
    const service = await typeAKey();
    const form = service.getByLabelText('AllDebrid API key').closest('form');
    expect(scrolled.mock.instances).toEqual([form]);

    await userEvent.click(service.getByRole('button', { name: 'Connect' }));
    await service.findByRole('alert');
    expect(scrolled.mock.instances).toEqual([form, form]);
  });

  it('connects with the key that was typed, and says whose account it is, and no more: the rest is the account’s page’s (#593)', async () => {
    listing([notConnected]);
    const connect = vi.spyOn(api, 'connectIntegration').mockResolvedValue(connected);
    render(<Section open onError={ignore} />);
    const service = await typeAKey();

    await userEvent.keyboard('{Enter}');

    expect(connect).toHaveBeenCalledExactlyOnceWith('alldebrid', KEY);
    expect(await service.findByRole('status')).toHaveTextContent(/^Connected as ada$/);
    expect(service.queryByLabelText('AllDebrid API key')).not.toBeInTheDocument();
    expect(service.queryByRole('button', { name: 'Use an API key' })).not.toBeInTheDocument();
    // What the focus was on has left the page: it goes to what can be done next.
    expect(service.getByRole('button', { name: 'Disconnect' })).toHaveFocus();
  });

  it('says only that it is connected while the service has not said whose account it is', async () => {
    listing([{ ...connected, account: null }]);
    render(<Section open onError={ignore} />);

    expect(await screen.findByRole('status')).toHaveTextContent(/^Connected$/);
  });

  it.each([
    [
      ApiErrorCode.KeyRefused,
      422,
      'AllDebrid does not know this key. Copy it again from your AllDebrid account.',
    ],
    [
      ApiErrorCode.KeyBlocked,
      422,
      'AllDebrid is blocking this key from here. If AllDebrid emailed you about a new sign-in, confirm it; otherwise check your network, then try again.',
    ],
    [ApiErrorCode.AccountBanned, 422, 'AllDebrid says this account is banned.'],
    [
      ApiErrorCode.NetworkRefused,
      422,
      'AllDebrid does not serve this network: it refuses servers and some VPNs. Connect from another network, then try again.',
    ],
    [
      ApiErrorCode.Unavailable,
      502,
      'Scia could not check this key with AllDebrid. Try again in a moment.',
    ],
    [
      ApiErrorCode.KeyNotKept,
      500,
      'Scia could not keep the key safely on this computer. Nothing was connected.',
    ],
    [
      ApiErrorCode.InvalidRequest,
      400,
      'This is not a key. Copy it again from your AllDebrid account.',
    ],
  ])(
    'says what happened to the key, by its field, when the answer is %s',
    async (code, status, text) => {
      listing([notConnected]);
      vi.spyOn(api, 'connectIntegration').mockRejectedValue(new ApiError(status, code, 'no'));
      const onError = vi.fn();
      render(<Section open onError={onError} />);
      const service = await typeAKey();

      await userEvent.click(service.getByRole('button', { name: 'Connect' }));

      expect(await service.findByRole('alert')).toHaveTextContent(text);
      // A failed attempt never clears what was typed, and the field says what is wrong with it.
      const field = service.getByLabelText('AllDebrid API key');
      expect(field).toHaveValue(KEY);
      expect(field).toBeInvalid();
      expect(field).toHaveAccessibleDescription(expect.stringContaining(text));
      expect(service.getByText('Not connected')).toBeInTheDocument();
      expect(onError).not.toHaveBeenCalled();
    },
  );

  it('describes the field by its hint alone until something is wrong with the key', async () => {
    listing([notConnected]);
    render(<Section open onError={ignore} />);

    const field = (await typeAKey()).getByLabelText('AllDebrid API key');

    expect(field).toBeValid();
    expect(field).toHaveAccessibleDescription(
      'Create one in your AllDebrid account, under API keys. Scia keeps it where this computer protects it.',
    );
  });

  it('blames no key when the engine could not be reached', async () => {
    listing([notConnected]);
    vi.spyOn(api, 'connectIntegration').mockRejectedValue(new TypeError('Failed to fetch'));
    render(<Section open onError={ignore} />);
    const service = await typeAKey();

    await userEvent.click(service.getByRole('button', { name: 'Connect' }));

    expect(await service.findByRole('alert')).toHaveTextContent(
      'Scia’s engine is not responding. Trying again…',
    );
  });

  it('forgets a refusal when the key is tried again', async () => {
    listing([notConnected]);
    vi.spyOn(api, 'connectIntegration')
      .mockRejectedValueOnce(new ApiError(422, ApiErrorCode.KeyRefused, 'no'))
      .mockResolvedValueOnce(connected);
    render(<Section open onError={ignore} />);
    const service = await typeAKey();

    await userEvent.click(service.getByRole('button', { name: 'Connect' }));
    expect(await service.findByRole('alert')).toBeInTheDocument();
    await userEvent.click(service.getByRole('button', { name: 'Connect' }));

    expect(await service.findByRole('status')).toHaveTextContent(/^Connected as ada/);
    expect(service.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('forgets the key once it is taken: it is not there when the field is opened again', async () => {
    listing([notConnected]);
    vi.spyOn(api, 'connectIntegration').mockResolvedValue(connected);
    vi.spyOn(api, 'disconnectIntegration').mockResolvedValue();
    render(<Section open onError={ignore} />);
    const service = await typeAKey();
    await userEvent.keyboard('{Enter}');

    await userEvent.click(await service.findByRole('button', { name: 'Disconnect' }));
    await userEvent.click(service.getByRole('button', { name: 'Disconnect now' }));
    await userEvent.click(await service.findByRole('button', { name: 'Use an API key' }));

    expect(service.getByLabelText('AllDebrid API key')).toHaveValue('');
  });

  it('sends the key as it was typed: what surrounds it is the engine’s to take away', async () => {
    listing([notConnected]);
    const connect = vi.spyOn(api, 'connectIntegration').mockResolvedValue(connected);
    render(<Section open onError={ignore} />);
    await typeAKey(` ${KEY} `);

    await userEvent.keyboard('{Enter}');

    expect(connect).toHaveBeenCalledExactlyOnceWith('alldebrid', ` ${KEY} `);
  });

  it('sends nothing while there is no key to send', async () => {
    listing([notConnected]);
    const connect = vi.spyOn(api, 'connectIntegration');
    render(<Section open onError={ignore} />);
    const service = await typeAKey('   ');

    expect(service.getByRole('button', { name: 'Connect' })).toBeDisabled();
    expect(service.getByRole('button', { name: 'Connect' })).toHaveAttribute(
      'data-variant',
      'primary',
    );
    await userEvent.keyboard('{Enter}');

    expect(connect).not.toHaveBeenCalled();
  });

  it('says it is checking, and asks the service once however often it is pressed', async () => {
    listing([notConnected]);
    let answer: (integration: Integration) => void = ignore;
    const connect = vi.spyOn(api, 'connectIntegration').mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    render(<Section open onError={ignore} />);
    const service = await typeAKey();

    await userEvent.keyboard('{Enter}{Enter}');

    // It does nothing, and is not taken out of the order: the focus a press gave it stays.
    // The key being checked is not changed meanwhile: a refusal will be about what is there.
    expect(service.getByLabelText('AllDebrid API key')).toHaveAttribute('readonly');
    const checking = service.getByRole('button', { name: 'Connect' });
    expect(checking).toHaveAttribute('aria-disabled', 'true');
    await vi.waitFor(() => {
      expect(checking).toHaveAttribute('aria-busy', 'true');
    });
    expect(checking).toBeEnabled();
    await userEvent.click(checking);
    expect(connect).toHaveBeenCalledTimes(1);
    // The check cannot be taken back: while it lasts Cancel does nothing, and says so to
    // who cannot see it dimmed — and whoever does not see the button is told of the check.
    const cancel = service.getByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(cancel);
    expect(service.getByLabelText('AllDebrid API key')).toHaveValue(KEY);
    expect(
      service
        .getAllByRole('status')
        .some((status) => status.textContent === 'Checking the key with AllDebrid…'),
    ).toBe(true);
    answer(connected);
    expect(await service.findByRole('status')).toHaveTextContent(/^Connected as ada/);
  });

  it('tells a refusal by the field, with the key still in it, when Cancel was pressed during the check', async () => {
    listing([notConnected]);
    let refuse: (error: unknown) => void = ignore;
    vi.spyOn(api, 'connectIntegration').mockReturnValue(
      new Promise((_resolve, reject) => {
        refuse = reject;
      }),
    );
    render(<Section open onError={ignore} />);
    const service = await typeAKey();
    await userEvent.keyboard('{Enter}');

    await userEvent.click(service.getByRole('button', { name: 'Cancel' }));
    refuse(new ApiError(422, ApiErrorCode.KeyRefused, 'no'));

    expect(await service.findByRole('alert')).toHaveTextContent(
      'AllDebrid does not know this key.',
    );
    const field = service.getByLabelText('AllDebrid API key');
    expect(field).toHaveValue(KEY);
    expect(field).toBeInvalid();
    expect(service.getByRole('button', { name: 'Cancel' })).toHaveAttribute(
      'aria-disabled',
      'false',
    );
  });

  it('leaves the focus where it went while the service was being disconnected', async () => {
    listing([connected]);
    let done: () => void = ignore;
    vi.spyOn(api, 'disconnectIntegration').mockReturnValue(
      new Promise((resolve) => {
        done = resolve;
      }),
    );
    render(
      <>
        <Section open onError={ignore} />
        <button type="button">Elsewhere</button>
      </>,
    );
    const service = await theService();
    await userEvent.click(service.getByRole('button', { name: 'Disconnect' }));
    await userEvent.click(service.getByRole('button', { name: 'Disconnect now' }));
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();

    done();

    expect(await service.findByText('Not connected')).toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
  });

  it('leaves the focus where it went while the key was checked', async () => {
    listing([notConnected]);
    let answer: (integration: Integration) => void = ignore;
    vi.spyOn(api, 'connectIntegration').mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    render(
      <>
        <Section open onError={ignore} />
        <button type="button">Elsewhere</button>
      </>,
    );
    const service = await typeAKey();
    await userEvent.keyboard('{Enter}');
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();

    answer(connected);

    expect(await service.findByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
  });

  it('closes the field at Cancel, forgets what was typed and what was said of it, and gives the focus back to "Use an API key"', async () => {
    listing([notConnected]);
    vi.spyOn(api, 'connectIntegration').mockRejectedValue(
      new ApiError(422, ApiErrorCode.KeyRefused, 'no'),
    );
    render(<Section open onError={ignore} />);
    const service = await typeAKey();
    await userEvent.keyboard('{Enter}');
    expect(await service.findByRole('alert')).toBeInTheDocument();

    await userEvent.click(service.getByRole('button', { name: 'Cancel' }));

    expect(service.queryByRole('alert')).not.toBeInTheDocument();
    expect(service.queryByLabelText('AllDebrid API key')).not.toBeInTheDocument();
    expect(service.getByRole('button', { name: 'Use an API key' })).toHaveFocus();
    await userEvent.click(service.getByRole('button', { name: 'Use an API key' }));
    expect(service.getByLabelText('AllDebrid API key')).toHaveValue('');
  });

  it('disconnects at the second press only, and then says it is not connected', async () => {
    listing([connected]);
    const disconnect = vi.spyOn(api, 'disconnectIntegration').mockResolvedValue();
    render(<Section open onError={ignore} />);
    const service = await theService();

    // A word, which needs no tooltip, and another while it asks, which a screen reader hears.
    const button = service.getByRole('button', { name: 'Disconnect' });
    expect(within(button).getByText('Disconnect')).toBeInTheDocument();
    expect(button).not.toHaveAttribute('data-tip');
    await userEvent.click(button);
    expect(disconnect).not.toHaveBeenCalled();
    await userEvent.click(service.getByRole('button', { name: 'Disconnect now' }));

    expect(disconnect).toHaveBeenCalledExactlyOnceWith('alldebrid');
    expect(await service.findByText('Not connected')).toBeInTheDocument();
    expect(service.getByRole('button', { name: 'Connect with a code' })).toHaveFocus();
  });

  describe('a key kept that could not be read back (#69)', () => {
    const NOT_READ = 'Scia could not read back the key it kept for AllDebrid. Connect it again.';

    it('says so, beside the ways to connect again', async () => {
      listing([{ ...notConnected, keyNotRead: true }]);
      render(<Section open onError={ignore} />);
      const service = await theService();

      expect(service.getByRole('status')).toHaveTextContent(/^Not connected$/);
      expect(service.getByText(NOT_READ)).toBeInTheDocument();
      // Who tabs to either hears why the service is to be connected again.
      for (const name of ['Connect with a code', 'Use an API key'])
        expect(service.getByRole('button', { name })).toHaveAccessibleDescription(NOT_READ);
    });

    it('says so across the row, under its name and its buttons, not beside them', async () => {
      listing([{ ...notConnected, keyNotRead: true }]);
      render(<Section open onError={ignore} />);
      const service = await theService();

      const sentence = service.getByText(NOT_READ);
      const lastButton = service.getByRole('button', { name: 'Connect with a code' });
      // After the row's head in the page's order: drawn under it, not in the name's column.
      expect(
        lastButton.compareDocumentPosition(sentence) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(lastButton.parentElement?.parentElement?.contains(sentence)).toBe(false);
    });

    it('offers to disconnect, which forgets the key and the sentence, at the second press', async () => {
      listing([{ ...notConnected, keyNotRead: true }]);
      const disconnect = vi.spyOn(api, 'disconnectIntegration').mockResolvedValue();
      render(<Section open onError={ignore} />);
      const service = await theService();

      await userEvent.click(service.getByRole('button', { name: 'Disconnect' }));
      expect(disconnect).not.toHaveBeenCalled();
      await userEvent.click(service.getByRole('button', { name: 'Disconnect now' }));

      expect(disconnect).toHaveBeenCalledExactlyOnceWith('alldebrid');
      await vi.waitFor(() => {
        expect(service.queryByText(NOT_READ)).not.toBeInTheDocument();
      });
      expect(service.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
      expect(service.getByRole('status')).toHaveTextContent(/^Not connected$/);
      expect(service.getByRole('button', { name: 'Connect with a code' })).toHaveFocus();
    });

    it('says on Disconnect why it failed, and not on the ways to connect', async () => {
      listing([{ ...notConnected, keyNotRead: true }]);
      vi.spyOn(api, 'disconnectIntegration').mockRejectedValue(
        new ApiError(500, ApiErrorCode.InternalError, 'no'),
      );
      render(<Section open onError={ignore} />);
      const service = await theService();
      await userEvent.click(service.getByRole('button', { name: 'Disconnect' }));
      await userEvent.click(service.getByRole('button', { name: 'Disconnect now' }));

      const why = (await service.findByRole('alert')).textContent;
      expect(service.getByRole('button', { name: 'Disconnect' })).toHaveAccessibleDescription(
        `${NOT_READ} ${why}`,
      );
      expect(
        service.getByRole('button', { name: 'Connect with a code' }),
      ).toHaveAccessibleDescription(NOT_READ);
    });

    it('no longer says so once the new key is not kept either: the engine keeps none', async () => {
      listing([{ ...notConnected, keyNotRead: true }], [notConnected]);
      vi.spyOn(api, 'connectIntegration').mockRejectedValue(
        new ApiError(500, ApiErrorCode.KeyNotKept, 'no'),
      );
      render(<Section open onError={ignore} />);
      const service = await typeAKey();

      await userEvent.keyboard('{Enter}');

      expect(await service.findByRole('alert')).toHaveTextContent(
        'Scia could not keep the key safely on this computer. Nothing was connected.',
      );
      expect(service.queryByText(NOT_READ)).not.toBeInTheDocument();
      expect(service.getByLabelText('AllDebrid API key')).toHaveValue(KEY);
    });

    it('says why the new key was not kept also when the services cannot be read again', async () => {
      vi.spyOn(api, 'integrations')
        .mockResolvedValueOnce([{ ...notConnected, keyNotRead: true }])
        .mockRejectedValue(new TypeError('Failed to fetch'));
      vi.spyOn(api, 'connectIntegration').mockRejectedValue(
        new ApiError(500, ApiErrorCode.KeyNotKept, 'no'),
      );
      render(<Section open onError={ignore} />);
      const service = await typeAKey();

      await userEvent.keyboard('{Enter}');

      expect(await service.findByRole('alert')).toBeInTheDocument();
      expect(service.getByText(NOT_READ)).toBeInTheDocument();
    });

    it('offers no Disconnect while the key form is open, and keeps saying the key was not read', async () => {
      listing([{ ...notConnected, keyNotRead: true }]);
      render(<Section open onError={ignore} />);
      const service = await typeAKey();

      // Its failure would be the field's alert, and its success would leave the focus on nothing.
      expect(service.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
      expect(service.getByText(NOT_READ)).toBeInTheDocument();
      expect(service.getByLabelText('AllDebrid API key')).not.toHaveAttribute(
        'aria-invalid',
        'true',
      );
    });

    describe('while its Disconnect is on its way, nothing opens a way to connect', () => {
      // A refusal that comes back later is said by the row, never by a form opened meanwhile.
      async function disconnectHeld() {
        listing([{ ...notConnected, keyNotRead: true }]);
        let refuse: (error: unknown) => void = () => undefined;
        vi.spyOn(api, 'disconnectIntegration').mockReturnValue(
          new Promise<void>((_resolve, reject) => {
            refuse = reject;
          }),
        );
        render(<Section open onError={ignore} />);
        const service = await theService();
        await userEvent.click(service.getByRole('button', { name: 'Disconnect' }));
        await userEvent.click(service.getByRole('button', { name: 'Disconnect now' }));
        return {
          service,
          refuse: async () => {
            await act(async () => {
              refuse(new ApiError(500, ApiErrorCode.InternalError, 'no'));
              await Promise.resolve();
            });
          },
        };
      }

      it('opens no key form, says so, and says the refusal by the row', async () => {
        const { service, refuse } = await disconnectHeld();
        const useKey = service.getByRole('button', { name: 'Use an API key' });

        expect(useKey).toHaveAttribute('aria-disabled', 'true');
        await userEvent.click(useKey);
        await refuse();

        expect(service.queryByLabelText('AllDebrid API key')).not.toBeInTheDocument();
        expect(await service.findByRole('alert')).toHaveTextContent(
          'Scia could not complete the operation. Try again.',
        );
        expect(service.getByRole('button', { name: 'Use an API key' })).not.toHaveAttribute(
          'aria-disabled',
          'true',
        );
      });

      it('asks for no code, and says so', async () => {
        const start = vi.spyOn(api, 'startIntegrationCode');
        const { service, refuse } = await disconnectHeld();
        const withCode = service.getByRole('button', { name: 'Connect with a code' });

        expect(withCode).toHaveAttribute('aria-disabled', 'true');
        await userEvent.click(withCode);
        await refuse();

        expect(start).not.toHaveBeenCalled();
        expect(service.queryByText('ABCD', { selector: 'p' })).not.toBeInTheDocument();
      });
    });

    it('offers no Disconnect while a code is being asked for', async () => {
      listing([{ ...notConnected, keyNotRead: true }]);
      vi.spyOn(api, 'startIntegrationCode').mockReturnValue(new Promise(() => undefined));
      render(<Section open onError={ignore} />);
      const service = await theService();

      await userEvent.click(service.getByRole('button', { name: 'Connect with a code' }));

      await vi.waitFor(() => {
        expect(service.getByRole('button', { name: 'Connect with a code' })).toHaveAttribute(
          'aria-busy',
          'true',
        );
      });
      expect(service.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
    });

    it('says nothing of it after a connected service is disconnected', async () => {
      listing([connected]);
      vi.spyOn(api, 'disconnectIntegration').mockResolvedValue();
      render(<Section open onError={ignore} />);
      const service = await theService();

      await userEvent.click(service.getByRole('button', { name: 'Disconnect' }));
      await userEvent.click(service.getByRole('button', { name: 'Disconnect now' }));

      expect(await service.findByText('Not connected')).toBeInTheDocument();
      expect(service.queryByText(NOT_READ)).not.toBeInTheDocument();
    });

    it('says nothing of it for a service that was never connected', async () => {
      listing([notConnected]);
      render(<Section open onError={ignore} />);
      const service = await theService();

      expect(service.queryByText(NOT_READ)).not.toBeInTheDocument();
    });

    it('no longer says so once a key is connected again', async () => {
      listing([{ ...notConnected, keyNotRead: true }]);
      vi.spyOn(api, 'connectIntegration').mockResolvedValue(connected);
      render(<Section open onError={ignore} />);
      const service = await typeAKey();

      await userEvent.keyboard('{Enter}');

      expect(await service.findByRole('status')).toHaveTextContent(/^Connected as ada/);
      expect(service.queryByText(NOT_READ)).not.toBeInTheDocument();
    });
  });

  it('stays connected, and says so by the service, when it could not be disconnected', async () => {
    listing([connected]);
    vi.spyOn(api, 'disconnectIntegration').mockRejectedValue(
      new ApiError(500, ApiErrorCode.InternalError, 'no'),
    );
    render(<Section open onError={ignore} />);
    const service = await theService();

    await userEvent.click(service.getByRole('button', { name: 'Disconnect' }));
    await userEvent.click(service.getByRole('button', { name: 'Disconnect now' }));

    expect(await service.findByRole('alert')).toHaveTextContent(
      'Scia could not complete the operation. Try again.',
    );
    expect(service.getByRole('button', { name: 'Disconnect' })).toHaveAccessibleDescription(
      'Scia could not complete the operation. Try again.',
    );
    expect(service.getByRole('status')).toHaveTextContent(/^Connected as ada/);
  });

  it.each([
    [
      ApiErrorCode.KeyRefused,
      'AllDebrid no longer accepts the key. Disconnect, then connect with a new one.',
    ],
    [
      ApiErrorCode.KeyBlocked,
      'AllDebrid is blocking the key from here. If AllDebrid emailed you about a new sign-in, confirm it; otherwise check your network.',
    ],
    [ApiErrorCode.AccountBanned, 'AllDebrid says this account is banned.'],
    [
      ApiErrorCode.NetworkRefused,
      'AllDebrid does not serve this network: it refuses servers and some VPNs. Use it from another network.',
    ],
    [ApiErrorCode.Unavailable, 'Scia could not ask AllDebrid about this account just now.'],
  ] as const)(
    'says what is wrong with a connected service that answered %s',
    async (failure, text) => {
      listing([{ ...connected, account: null, failure }]);
      render(<Section open onError={ignore} />);
      const service = await theService();

      expect(service.getByText(text)).toBeInTheDocument();
      expect(service.getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
    },
  );

  it('reads the services again each time Settings opens, and shows what the engine says now', async () => {
    const read = listing([notConnected], [connected]);
    const { rerender } = render(<Section open onError={ignore} />);
    expect(await screen.findByText('Not connected')).toBeInTheDocument();

    rerender(<Section open={false} onError={ignore} />);
    rerender(<Section open onError={ignore} />);

    expect(await screen.findByRole('status')).toHaveTextContent(/^Connected as ada/);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps neither a refusal nor a typed key from one visit of Settings to the next', async () => {
    listing([notConnected]);
    vi.spyOn(api, 'connectIntegration').mockRejectedValue(
      new ApiError(422, ApiErrorCode.KeyRefused, 'no'),
    );
    const { rerender } = render(<Section open onError={ignore} />);
    const service = await typeAKey();
    await userEvent.click(service.getByRole('button', { name: 'Connect' }));
    expect(await service.findByRole('alert')).toBeInTheDocument();

    rerender(<Section open={false} onError={ignore} />);
    rerender(<Section open onError={ignore} />);

    const again = await theService();
    expect(again.queryByRole('alert')).not.toBeInTheDocument();
    expect(again.queryByLabelText('AllDebrid API key')).not.toBeInTheDocument();
    await userEvent.click(again.getByRole('button', { name: 'Use an API key' }));
    expect(again.getByLabelText('AllDebrid API key')).toHaveValue('');
  });

  it('reports a list it could not read, and shows no services rather than wrong ones', async () => {
    const failure = new Error('offline');
    vi.spyOn(api, 'integrations').mockRejectedValue(failure);
    const onError = vi.fn();
    render(<Section open onError={onError} />);

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    });
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });
  describe("a code confirmed on the service's site", () => {
    // Every spec here starts at this moment, whenever it runs: a code's time read from the machine's
    // clock lost a minute when a loaded run reached a spec 30 s after collecting the file (#292).
    const NOW = Date.parse('2026-11-23T12:00:00.000Z');
    const given: IntegrationCode = {
      code: 'ABCD',
      url: 'https://alldebrid.com/pin/?pin=ABCD',
      expiresAt: new Date(NOW + 600_000).toISOString(),
      status: 'waiting',
      failure: null,
    };
    let openCodePage: ReturnType<typeof vi.fn<SciaBridge['openCodePage']>>;

    function withMain() {
      openCodePage = vi.fn<SciaBridge['openCodePage']>(async () => undefined);
      window.scia = {
        apiToken: 'token',
        version: '0.0.0',
        platform: 'win32',
        revealDownload: vi.fn(async (): Promise<unknown> => 'opened'),
        openDownload: vi.fn(async (): Promise<unknown> => 'opened'),
        openGroupFolder: vi.fn(async (): Promise<unknown> => 'opened'),
        trashDownloads: vi.fn(async () => ({ removed: 0, refused: 0 })),
        chooseDownloadFolder: vi.fn(async () => undefined),
        chooseFolderOf: vi.fn(async () => undefined),
        chooseFolderForLinks: vi.fn(async (): Promise<unknown> => undefined),
        themeChanged: vi.fn(async () => undefined),
        openCodePage,
        openSupportPage: vi.fn(async () => undefined),
        reportProblem: vi.fn(async () => 'opened'),
        takeOpened: vi.fn(async () => null),
        onOpened: vi.fn(() => () => undefined),
        onCloseAsked: vi.fn(() => () => undefined),
        takeCloseQuestion: vi.fn(async () => null),
        closeWindow: vi.fn(async () => undefined),
        takeRowAsked: vi.fn(async () => null),
        onRowAsked: vi.fn(() => () => undefined),
        updateOffered: vi.fn(async () => null),
        onUpdateChanged: vi.fn(() => () => undefined),
        checkForUpdates: vi.fn(async (): Promise<unknown> => 'nothing'),
        restartToUpdate: vi.fn(async () => 'nothing'),
        showUpdateFile: vi.fn(async (): Promise<unknown> => false),
      };
    }
    // The engine is asked what became of the code at its pace: the spec moves the clock.
    async function nextReading() {
      await vi.advanceTimersByTimeAsync(CODE_READ_MS);
    }
    function setUp() {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      return userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    }

    // `setUp`'s fake timers start from this time and move on from it; without it the date stands
    // still here, and the timers are real.
    beforeEach(() => {
      vi.setSystemTime(NOW);
    });
    afterEach(() => {
      vi.useRealTimers();
      delete window.scia;
    });

    it('offers a code first, and a key as the other way', async () => {
      listing([notConnected]);
      render(<Section open onError={ignore} />);
      const service = await theService();

      const code = service.getByRole('button', { name: 'Connect with a code' });
      const key = service.getByRole('button', { name: 'Use an API key' });
      expect(code).toBeInTheDocument();
      expect(key).toBeInTheDocument();
    });

    it('offers no Disconnect while a code is shown for a key that was not read (#69)', async () => {
      const user = setUp();
      withMain();
      listing([{ ...notConnected, keyNotRead: true }]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      render(<Section open onError={ignore} />);
      const service = await theService();

      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await service.findByText('ABCD', { selector: 'p' });

      // Its failure would replace what the code says, and its success would leave the code waiting
      // and the focus on nothing.
      expect(service.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
      expect(
        service.getByText(
          'Scia could not read back the key it kept for AllDebrid. Connect it again.',
        ),
      ).toBeInTheDocument();
    });

    it('shows the code, where to enter it and how long it works, and opens the page through main', async () => {
      const user = setUp();
      withMain();
      listing([notConnected]);
      const start = vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      render(<Section open onError={ignore} />);
      const service = await theService();

      await user.click(service.getByRole('button', { name: 'Connect with a code' }));

      expect(start).toHaveBeenCalledExactlyOnceWith('alldebrid');
      expect(await service.findByText('ABCD', { selector: 'p' })).toBeInTheDocument();
      expect(service.getByText('alldebrid.com/pin')).toBeInTheDocument();
      expect(service.getByText(/The code works for 10\smin\.$/)).toBeInTheDocument();
      // Said to who does not see it: by a live region, and by the button the focus lands on.
      expect(
        await service.findByText(
          'Enter the code ABCD on alldebrid.com/pin. Waiting for you to confirm it on AllDebrid…',
        ),
      ).toHaveAttribute('aria-live', 'polite');
      const open = service.getByRole('button', { name: 'Open AllDebrid' });
      expect(open).toHaveAttribute('data-variant', 'primary');
      expect(open).toHaveFocus();
      expect(open).toHaveAccessibleDescription('On alldebrid.com/pin, enter this code: ABCD');
      await user.click(open);
      expect(openCodePage).toHaveBeenCalledExactlyOnceWith('alldebrid');
    });

    it('offers no button to open the page where nobody can open it, and still says where', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      render(<Section open onError={ignore} />);
      const service = await theService();

      await user.click(service.getByRole('button', { name: 'Connect with a code' }));

      expect(await service.findByText('alldebrid.com/pin')).toBeInTheDocument();
      expect(service.queryByRole('button', { name: 'Open AllDebrid' })).not.toBeInTheDocument();
    });

    it('says where to go when main could not open the page', async () => {
      const user = setUp();
      withMain();
      openCodePage.mockRejectedValue(new Error('no browser'));
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));

      await user.click(await service.findByRole('button', { name: 'Open AllDebrid' }));

      expect(await service.findByRole('alert')).toHaveTextContent(
        'Scia could not open the page. Go to alldebrid.com/pin and enter the code.',
      );
      // And to who comes back to the button, after where the code goes.
      expect(service.getByRole('button', { name: 'Open AllDebrid' })).toHaveAccessibleDescription(
        /enter this code: ABCD Scia could not open the page\. Go to alldebrid\.com\/pin/,
      );
    });

    it('says on the button why no code was given', async () => {
      const user = setUp();
      withMain();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockRejectedValue(new Error('offline'));
      render(<Section open onError={ignore} />);
      const service = await theService();
      const connect = service.getByRole('button', { name: 'Connect with a code' });
      expect(connect).not.toHaveAttribute('aria-describedby');

      await user.click(connect);

      const why = (await service.findByRole('alert')).textContent;
      expect(connect).toHaveAccessibleDescription(why);
    });

    // A region that arrives holding its words is not heard (#336).
    it('draws its live line empty before the words of a code left waiting', async () => {
      const user = setUp();
      withMain();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      vi.spyOn(api, 'integrationCode').mockResolvedValue(given);
      const { rerender } = render(<Section open onError={ignore} />);
      await user.click((await theService()).getByRole('button', { name: 'Connect with a code' }));
      await (await theService()).findByText('ABCD', { selector: 'p' });
      rerender(<Section open={false} onError={ignore} />);

      const frames: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((next) => frames.push(next));
      const aFrame = () => {
        act(() => {
          for (const next of frames.splice(0)) next(0);
        });
      };
      rerender(<Section open onError={ignore} />);
      const region = () => document.querySelector('[aria-live="polite"]');
      expect(region()).toBeEmptyDOMElement();
      // As the frame that draws it begins, nothing of it is drawn yet.
      aFrame();
      expect(region()).toBeEmptyDOMElement();
      aFrame();
      expect(region()).toHaveTextContent(/Enter the code ABCD/);
    });

    it('connects once the code is confirmed, says whose account it is, and gives the focus to Disconnect', async () => {
      const user = setUp();
      withMain();
      listing([notConnected], [connected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      const read = vi
        .spyOn(api, 'integrationCode')
        .mockResolvedValueOnce(given)
        .mockResolvedValue({ ...given, status: 'connected' });
      const { rerender } = render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await service.findByText('ABCD', { selector: 'p' });

      await nextReading();
      expect(service.getByText('ABCD', { selector: 'p' })).toBeInTheDocument();
      await nextReading();

      expect(await service.findByText(/^Connected as ada/)).toBeInTheDocument();
      expect(service.queryByText('ABCD', { selector: 'p' })).not.toBeInTheDocument();
      expect(service.getByRole('button', { name: 'Disconnect' })).toHaveFocus();
      const readings = read.mock.calls.length;
      await nextReading();
      expect(read).toHaveBeenCalledTimes(readings);
      const cancel = vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      rerender(<Section open={false} onError={ignore} />);
      expect(cancel).not.toHaveBeenCalled();
    });

    for (const [what, late] of [
      [
        'a failure',
        (answer: (code: IntegrationCode) => void) => {
          answer({ ...given, status: 'failed', failure: 'CODE_EXPIRED' });
        },
      ],
      [
        'an engine that no longer knows it',
        (_answer: unknown, refuse: (error: unknown) => void) => {
          refuse(new ApiError(404, ApiErrorCode.NotFound, 'No code was given.'));
        },
      ],
    ] as const) {
      it(`takes no word of the code before, when a reading of it says ${what} after Cancel`, async () => {
        const user = setUp();
        listing([notConnected]);
        vi.spyOn(api, 'startIntegrationCode')
          .mockResolvedValueOnce(given)
          .mockResolvedValueOnce({ ...given, code: 'EFGH' });
        vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
        let answer: (code: IntegrationCode) => void = () => undefined;
        let refuse: (error: unknown) => void = () => undefined;
        const read = vi.spyOn(api, 'integrationCode').mockImplementation(
          () =>
            new Promise((resolve, reject) => {
              answer = resolve;
              refuse = reject;
            }),
        );
        render(<Section open onError={ignore} />);
        const service = await theService();
        await user.click(service.getByRole('button', { name: 'Connect with a code' }));
        await service.findByText('ABCD', { selector: 'p' });
        await nextReading();
        await vi.waitFor(() => {
          expect(read).toHaveBeenCalled();
        });
        const [answerBefore, refuseBefore] = [answer, refuse];

        await user.click(service.getByRole('button', { name: 'Cancel' }));
        await user.click(service.getByRole('button', { name: 'Connect with a code' }));
        await service.findByText('EFGH', { selector: 'p' });
        await act(async () => {
          late(answerBefore, refuseBefore);
          await vi.advanceTimersByTimeAsync(0);
        });

        expect(service.getByText('EFGH', { selector: 'p' })).toBeInTheDocument();
        expect(service.queryByRole('alert')).not.toBeInTheDocument();
      });
    }

    it('says the code expired, stops asking, and offers a new one, which takes the focus', async () => {
      const user = setUp();
      withMain();
      listing([notConnected]);
      const start = vi
        .spyOn(api, 'startIntegrationCode')
        .mockResolvedValueOnce(given)
        .mockResolvedValueOnce({ ...given, code: 'EFGH' });
      const read = vi
        .spyOn(api, 'integrationCode')
        .mockResolvedValueOnce({ ...given, status: 'failed', failure: 'CODE_EXPIRED' });
      render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await service.findByText('ABCD', { selector: 'p' });

      await nextReading();

      expect(await service.findByRole('alert')).toHaveTextContent(
        'This code is no longer valid. Get a new one.',
      );
      expect(service.getByRole('button', { name: 'Get a new code' })).toHaveFocus();
      await nextReading();
      expect(read).toHaveBeenCalledTimes(1);
      await user.click(service.getByRole('button', { name: 'Get a new code' }));
      expect(await service.findByText('EFGH', { selector: 'p' })).toBeInTheDocument();
      expect(start).toHaveBeenCalledTimes(2);
    });

    it('says the code expired when the engine no longer knows it', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      vi.spyOn(api, 'integrationCode').mockRejectedValue(
        new ApiError(404, ApiErrorCode.NotFound, 'No code was given.'),
      );
      render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await service.findByText('ABCD', { selector: 'p' });

      await nextReading();

      expect(await service.findByRole('alert')).toHaveTextContent(
        'This code is no longer valid. Get a new one.',
      );
    });

    it('waits on while the engine cannot be reached for a moment', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      const read = vi
        .spyOn(api, 'integrationCode')
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        // The reading after it is still on its way: nothing it says can hide what the first did.
        .mockImplementation(() => new Promise(() => undefined));
      render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await service.findByText('ABCD', { selector: 'p' });

      await nextReading();
      await vi.waitFor(() => {
        expect(read).toHaveBeenCalledTimes(1);
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(service.queryByRole('alert')).not.toBeInTheDocument();
      await nextReading();
      await vi.waitFor(() => {
        expect(read).toHaveBeenCalledTimes(2);
      });

      expect(service.queryByRole('alert')).not.toBeInTheDocument();
      expect(service.getByText(/^Scia connects as soon as you confirm it/)).toBeInTheDocument();
    });

    it('says why the service connected nothing for a confirmed code', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      vi.spyOn(api, 'integrationCode').mockResolvedValue({
        ...given,
        status: 'failed',
        failure: 'KEY_NOT_KEPT',
      });
      render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await service.findByText('ABCD', { selector: 'p' });

      await nextReading();

      expect(await service.findByRole('alert')).toHaveTextContent(
        'Scia could not keep the key safely on this computer. Nothing was connected.',
      );
    });

    it.each([
      ['connected', { status: 'connected' }, connected],
      [
        'connected nothing, and nothing is kept',
        { status: 'failed', failure: 'KEY_NOT_KEPT' },
        notConnected,
      ],
    ] as const)(
      'no longer says the kept key was not read once a confirmed code %s (#247)',
      async (_what, became, service) => {
        const user = setUp();
        listing([{ ...notConnected, keyNotRead: true }], [service]);
        vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
        vi.spyOn(api, 'integrationCode').mockResolvedValue({ ...given, ...became });
        render(<Section open onError={ignore} />);
        const row = await theService();
        expect(row.getByText(/^Scia could not read back the key/)).toBeInTheDocument();
        await user.click(row.getByRole('button', { name: 'Connect with a code' }));
        await row.findByText('ABCD', { selector: 'p' });

        await nextReading();

        await vi.waitFor(() => {
          expect(row.queryByText(/^Scia could not read back the key/)).not.toBeInTheDocument();
        });
      },
    );

    it('says why no code was given, and offers the press again', async () => {
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockRejectedValue(
        new ApiError(502, ApiErrorCode.Unavailable, 'no'),
      );
      render(<Section open onError={ignore} />);
      const service = await theService();

      await userEvent.click(service.getByRole('button', { name: 'Connect with a code' }));

      expect(await service.findByRole('alert')).toHaveTextContent(
        'Scia could not get a code from AllDebrid. Try again in a moment.',
      );
      expect(service.getByRole('button', { name: 'Connect with a code' })).toBeInTheDocument();
    });

    it('asks for one code however often it is pressed while it comes', async () => {
      listing([notConnected]);
      let give: (code: IntegrationCode) => void = () => undefined;
      const start = vi.spyOn(api, 'startIntegrationCode').mockImplementation(
        () =>
          new Promise((resolve) => {
            give = resolve;
          }),
      );
      render(<Section open onError={ignore} />);
      const service = await theService();
      const button = service.getByRole('button', { name: 'Connect with a code' });

      await userEvent.click(button);
      await userEvent.click(button);

      expect(start).toHaveBeenCalledTimes(1);
      give(given);
      expect(await service.findByText('ABCD', { selector: 'p' })).toBeInTheDocument();
    });

    it('forgets the code at Cancel, tells the engine, and gives the focus back to "Connect with a code"', async () => {
      const user = setUp();
      withMain();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      const cancel = vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      const read = vi.spyOn(api, 'integrationCode').mockResolvedValue(given);
      render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await service.findByText('ABCD', { selector: 'p' });

      await user.click(service.getByRole('button', { name: 'Cancel' }));

      expect(cancel).toHaveBeenCalledExactlyOnceWith('alldebrid');
      expect(service.queryByText('ABCD', { selector: 'p' })).not.toBeInTheDocument();
      expect(service.getByRole('button', { name: 'Connect with a code' })).toHaveFocus();
      await nextReading();
      expect(read).not.toHaveBeenCalled();
    });

    // The owner, #146: with Settings closed before the code is confirmed, Scia keeps waiting for
    // it, and connects when it is confirmed.
    it('leaves the engine waiting for a code shown when Settings closes, and stops reading it', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      const read = vi.spyOn(api, 'integrationCode').mockResolvedValue(given);
      const cancel = vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      const { rerender } = render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await service.findByText('ABCD', { selector: 'p' });

      rerender(<Section open={false} onError={ignore} />);
      const readings = read.mock.calls.length;
      await nextReading();
      await nextReading();

      expect(cancel).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(readings);
    });

    // A code shown when Settings closed: the next visits draw it at once, with the last list.
    async function leaveACode(code: IntegrationCode = given) {
      const user = setUp();
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(code);
      const read = vi.spyOn(api, 'integrationCode').mockResolvedValue(code);
      const view = render(<Section open onError={ignore} />);
      await user.click((await theService()).getByRole('button', { name: 'Connect with a code' }));
      await screen.findByText(code.code, { selector: 'p' });
      view.rerender(<Section open={false} onError={ignore} />);
      const open = () => {
        view.rerender(<Section open onError={ignore} />);
      };
      const close = () => {
        view.rerender(<Section open={false} onError={ignore} />);
      };
      return { user, read, open, close };
    }
    // The services' list asked at a visit, held open by the spec.
    function listHeld() {
      let answer: (list: Integration[]) => void = () => undefined;
      let refuse: (error: unknown) => void = () => undefined;
      vi.spyOn(api, 'integrations').mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            answer = resolve;
            refuse = reject;
          }),
      );
      return {
        answer: async (list: Integration[]) => {
          await act(async () => {
            answer(list);
            await Promise.resolve();
          });
        },
        refuse: async (error: unknown) => {
          await act(async () => {
            refuse(error);
            await Promise.resolve();
          });
        },
      };
    }

    it('shows again, at once at the next visit, a code it left waiting, and goes on reading it', async () => {
      withMain();
      listing([notConnected]);
      const fourMinutes = { ...given, expiresAt: new Date(Date.now() + 240_000).toISOString() };
      const { read, open } = await leaveACode(fourMinutes);
      const held = listHeld();
      const readings = read.mock.calls.length;

      open();

      // Drawn before the engine answers the list: nothing appears late, nothing moves.
      const again = within(screen.getByRole('listitem'));
      expect(again.getByText('ABCD', { selector: 'p' })).toBeInTheDocument();
      expect(again.getByText(/The code works for 4\smin\.$/)).toBeInTheDocument();
      expect(again.getByRole('button', { name: 'Open AllDebrid' })).toBeInTheDocument();
      expect(again.queryByRole('button', { name: 'Connect with a code' })).not.toBeInTheDocument();
      // Asked at once what became of it, not a pace later.
      await vi.waitFor(() => {
        expect(read.mock.calls.length).toBeGreaterThan(readings);
      });
      await held.answer([notConnected]);
      read.mockResolvedValue({ ...fourMinutes, status: 'connected' });
      listing([connected]);
      await nextReading();
      expect(await again.findByText(/^Connected as ada/)).toBeInTheDocument();
    });

    it('says again, at the next visit, the code it left waiting (#336)', async () => {
      listing([notConnected]);
      const { open } = await leaveACode();
      const said: Node[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) said.push(record.target);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });

      open();

      const line = await vi.waitFor(() => {
        const live = document.querySelector('[aria-live="polite"]');
        expect(live).toHaveTextContent(
          'Enter the code ABCD on alldebrid.com/pin. Waiting for you to confirm it on AllDebrid…',
        );
        return live;
      });
      // The line was drawn first and its words came after: a region that arrives holding them is
      // not heard.
      expect(said).toContain(line);
      observer.disconnect();
    });

    it('keeps the last list at a visit whose list the engine does not answer, with the code it left', async () => {
      listing([notConnected]);
      const { open, close } = await leaveACode();
      const held = listHeld();

      open();
      await held.refuse(new TypeError('Failed to fetch'));

      expect(screen.getByRole('heading', { name: 'Integrations' })).toBeInTheDocument();
      expect(
        within(screen.getByRole('listitem')).getByText('ABCD', { selector: 'p' }),
      ).toBeInTheDocument();
      // Closed and opened again: still there, also when it closes before any answer.
      close();
      listHeld();
      open();
      close();
      open();
      expect(
        within(screen.getByRole('listitem')).getByText('ABCD', { selector: 'p' }),
      ).toBeInTheDocument();
    });

    it('says at once, at the next visit, that a code it left is no longer valid once the engine no longer knows it', async () => {
      listing([notConnected]);
      const { read, open } = await leaveACode();
      read.mockRejectedValue(new ApiError(404, ApiErrorCode.NotFound, 'No code was given.'));

      open();

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This code is no longer valid. Get a new one.',
      );
      expect(screen.getByRole('button', { name: 'Get a new code' })).toBeInTheDocument();
    });

    it('says why, at the next visit, a code it left connected nothing', async () => {
      listing([notConnected]);
      const { read, open } = await leaveACode();
      read.mockResolvedValue({ ...given, status: 'failed', failure: 'KEY_REFUSED' });

      open();

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'AllDebrid did not accept the key it gave for this code. Get a new code.',
      );
    });

    it('shows no code at the next visit whose time ran out while Settings was closed', async () => {
      listing([notConnected]);
      const { read, open } = await leaveACode({
        ...given,
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
      });
      const readings = read.mock.calls.length;
      await vi.advanceTimersByTimeAsync(31_000);

      open();

      expect(
        await within(await screen.findByRole('listitem')).findByRole('button', {
          name: 'Connect with a code',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByText('ABCD', { selector: 'p' })).not.toBeInTheDocument();
      expect(read).toHaveBeenCalledTimes(readings);
    });

    it("keeps a visit's list over the late answer of the visit before", async () => {
      const read = vi.spyOn(api, 'integrations');
      let late: (list: Integration[]) => void = () => undefined;
      read.mockResolvedValueOnce([notConnected]);
      const view = render(<Section open onError={ignore} />);
      await theService();
      view.rerender(<Section open={false} onError={ignore} />);
      read.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            late = resolve;
          }),
      );
      view.rerender(<Section open onError={ignore} />);
      view.rerender(<Section open={false} onError={ignore} />);
      read.mockResolvedValueOnce([connected]);
      view.rerender(<Section open onError={ignore} />);
      expect(await screen.findByText(/^Connected as ada/)).toBeInTheDocument();

      await act(async () => {
        late([notConnected]);
        await Promise.resolve();
      });

      expect(screen.getByText(/^Connected as ada/)).toBeInTheDocument();
    });

    it('forgets at Cancel a code shown again, and asks about it at no later visit', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      const read = vi.spyOn(api, 'integrationCode').mockResolvedValue(given);
      const cancel = vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      const { rerender } = render(<Section open onError={ignore} />);
      await user.click((await theService()).getByRole('button', { name: 'Connect with a code' }));
      await screen.findByText('ABCD', { selector: 'p' });
      rerender(<Section open={false} onError={ignore} />);
      rerender(<Section open onError={ignore} />);
      const again = await theService();
      await again.findByText('ABCD', { selector: 'p' });

      await user.click(again.getByRole('button', { name: 'Cancel' }));

      expect(cancel).toHaveBeenCalledExactlyOnceWith('alldebrid');
      const readings = read.mock.calls.length;
      rerender(<Section open={false} onError={ignore} />);
      rerender(<Section open onError={ignore} />);
      expect(
        await (await theService()).findByRole('button', { name: 'Connect with a code' }),
      ).toBeInTheDocument();
      expect(read).toHaveBeenCalledTimes(readings);
    });

    it('asks the engine about no code at a visit when none was left waiting', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      const cancel = vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      const read = vi.spyOn(api, 'integrationCode').mockResolvedValue(given);
      const { rerender } = render(<Section open onError={ignore} />);
      const reopen = async () => {
        rerender(<Section open={false} onError={ignore} />);
        rerender(<Section open onError={ignore} />);
        return within(await screen.findByRole('listitem'));
      };
      await theService();
      let service = await reopen();
      await service.findByRole('button', { name: 'Connect with a code' });
      expect(read).not.toHaveBeenCalled();

      // A code left at Cancel.
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await user.click(await service.findByRole('button', { name: 'Cancel' }));
      service = await reopen();
      await service.findByRole('button', { name: 'Connect with a code' });
      expect(read).not.toHaveBeenCalled();

      // A code that failed before Settings closed: the engine is told to forget it.
      read.mockResolvedValue({ ...given, status: 'failed', failure: 'CODE_EXPIRED' });
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await nextReading();
      await service.findByRole('button', { name: 'Get a new code' });
      const readings = read.mock.calls.length;
      const cancels = cancel.mock.calls.length;
      service = await reopen();
      await service.findByRole('button', { name: 'Connect with a code' });
      expect(read).toHaveBeenCalledTimes(readings);
      expect(cancel).toHaveBeenCalledTimes(cancels + 1);
    });
    // A code still on its way, held open by the spec.
    function codeComing() {
      let give: (code: IntegrationCode) => void = () => undefined;
      const start = vi.spyOn(api, 'startIntegrationCode').mockImplementation(
        () =>
          new Promise((resolve) => {
            give = resolve;
          }),
      );
      return {
        start,
        give: (code: IntegrationCode) => {
          give(code);
        },
      };
    }

    it('leaves a code still coming for the key: the field stays, and the engine forgets the code', async () => {
      listing([notConnected]);
      const coming = codeComing();
      const cancel = vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      render(<Section open onError={ignore} />);
      const service = await theService();
      await userEvent.click(service.getByRole('button', { name: 'Connect with a code' }));

      await userEvent.click(service.getByRole('button', { name: 'Use an API key' }));
      await userEvent.type(service.getByLabelText('AllDebrid API key'), KEY);
      await act(async () => {
        coming.give(given);
        await Promise.resolve();
      });

      expect(service.getByLabelText('AllDebrid API key')).toHaveFocus();
      expect(service.getByLabelText('AllDebrid API key')).toHaveValue(KEY);
      expect(service.queryByText('ABCD', { selector: 'p' })).not.toBeInTheDocument();
      // Told when it was left, and again once the code was there — that code, by name, so that
      // a newer one is not forgotten with it.
      expect(cancel.mock.calls).toEqual([['alldebrid'], ['alldebrid', 'ABCD']]);
    });

    it('does not bring back a code that came after Cancel', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'integrationCode').mockResolvedValue({
        ...given,
        status: 'failed',
        failure: 'CODE_EXPIRED',
      });
      const cancel = vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      const start = vi.spyOn(api, 'startIntegrationCode').mockResolvedValueOnce(given);
      render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await nextReading();
      await service.findByRole('button', { name: 'Get a new code' });
      let give: (code: IntegrationCode) => void = () => undefined;
      start.mockImplementation(
        () =>
          new Promise((resolve) => {
            give = resolve;
          }),
      );

      await user.click(service.getByRole('button', { name: 'Get a new code' }));
      await user.click(service.getByRole('button', { name: 'Cancel' }));
      await act(async () => {
        give({ ...given, code: 'EFGH' });
        await Promise.resolve();
      });

      expect(service.queryByText('EFGH', { selector: 'p' })).not.toBeInTheDocument();
      expect(service.getByRole('button', { name: 'Connect with a code' })).toHaveFocus();
      expect(service.getByRole('button', { name: 'Connect with a code' })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
      expect(cancel).toHaveBeenCalledTimes(2);
    });

    it('tells the engine to forget a code still coming when Settings closes', async () => {
      listing([notConnected]);
      const coming = codeComing();
      const cancel = vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      const { rerender } = render(<Section open onError={ignore} />);
      const service = await theService();
      await userEvent.click(service.getByRole('button', { name: 'Connect with a code' }));

      rerender(<Section open={false} onError={ignore} />);
      expect(cancel).toHaveBeenCalledTimes(1);
      await act(async () => {
        coming.give(given);
        await Promise.resolve();
      });

      expect(cancel).toHaveBeenCalledTimes(2);
    });

    it('says a new code is being asked for, and asks once however often it is pressed', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'integrationCode').mockResolvedValue({
        ...given,
        status: 'failed',
        failure: 'CODE_EXPIRED',
      });
      const start = vi.spyOn(api, 'startIntegrationCode').mockResolvedValueOnce(given);
      render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await nextReading();
      const again = await service.findByRole('button', { name: 'Get a new code' });
      start.mockImplementation(() => new Promise(() => undefined));

      await user.click(again);
      await user.click(again);

      expect(again).toHaveAttribute('aria-disabled', 'true');
      await vi.waitFor(() => {
        expect(again).toHaveAttribute('aria-busy', 'true');
      });
      expect(service.getByText('Getting a code from AllDebrid…')).toHaveAttribute(
        'aria-live',
        'polite',
      );
      expect(start).toHaveBeenCalledTimes(2);
    });

    it('says only the newer of two failures: a code that expired, then no new code given', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'integrationCode').mockResolvedValue({
        ...given,
        status: 'failed',
        failure: 'CODE_EXPIRED',
      });
      vi.spyOn(api, 'startIntegrationCode')
        .mockResolvedValueOnce(given)
        .mockRejectedValueOnce(new ApiError(502, ApiErrorCode.Unavailable, 'no'));
      render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await nextReading();

      await user.click(await service.findByRole('button', { name: 'Get a new code' }));

      await vi.waitFor(() => {
        expect(service.getByRole('alert')).toHaveTextContent(
          'Scia could not get a code from AllDebrid. Try again in a moment.',
        );
      });
      expect(service.getByRole('button', { name: 'Get a new code' })).toHaveAccessibleDescription(
        'Scia could not get a code from AllDebrid. Try again in a moment.',
      );
    });

    for (const [what, reading] of [
      [
        'it expired',
        () =>
          vi.spyOn(api, 'integrationCode').mockResolvedValue({
            ...given,
            status: 'failed',
            failure: 'CODE_EXPIRED',
          }),
      ],
      [
        'the engine no longer knows it',
        () =>
          vi
            .spyOn(api, 'integrationCode')
            .mockRejectedValue(new ApiError(404, ApiErrorCode.NotFound, 'No code was given.')),
      ],
    ] as const) {
      it(`takes back the sentence of a page not opened once ${what}`, async () => {
        const user = setUp();
        withMain();
        openCodePage.mockRejectedValue(new Error('no code'));
        listing([notConnected]);
        vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
        reading();
        render(<Section open onError={ignore} />);
        const service = await theService();
        await user.click(service.getByRole('button', { name: 'Connect with a code' }));
        await user.click(await service.findByRole('button', { name: 'Open AllDebrid' }));
        expect(await service.findByRole('alert')).toHaveTextContent(
          'Scia could not open the page.',
        );

        await nextReading();

        await vi.waitFor(() => {
          expect(service.getByRole('alert')).toHaveTextContent(
            'This code is no longer valid. Get a new one.',
          );
        });
        expect(service.getByRole('button', { name: 'Get a new code' })).toHaveAccessibleDescription(
          'This code is no longer valid. Get a new one.',
        );
      });
    }

    it('gives the focus to Cancel, which says the code, where nobody can open the page', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      render(<Section open onError={ignore} />);
      const service = await theService();

      await user.click(service.getByRole('button', { name: 'Connect with a code' }));

      const cancel = await service.findByRole('button', { name: 'Cancel' });
      expect(cancel).toHaveFocus();
      expect(cancel).toHaveAccessibleDescription('On alldebrid.com/pin, enter this code: ABCD');
    });

    it('says nothing of an ask the person left that then fails', async () => {
      listing([notConnected]);
      let refuse: (error: unknown) => void = () => undefined;
      vi.spyOn(api, 'startIntegrationCode').mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            refuse = reject;
          }),
      );
      vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      render(<Section open onError={ignore} />);
      const service = await theService();
      await userEvent.click(service.getByRole('button', { name: 'Connect with a code' }));
      await userEvent.click(service.getByRole('button', { name: 'Use an API key' }));

      await act(async () => {
        refuse(new ApiError(409, ApiErrorCode.Conflict, 'The wait for this code was ended.'));
        await Promise.resolve();
      });

      expect(service.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('keeps saying a code is coming when an ask the person left ends after a new one began', async () => {
      listing([notConnected]);
      const answers: ((code: IntegrationCode) => void)[] = [];
      vi.spyOn(api, 'startIntegrationCode').mockImplementation(
        () =>
          new Promise((resolve) => {
            answers.push(resolve);
          }),
      );
      vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      render(<Section open onError={ignore} />);
      const service = await theService();
      await userEvent.click(service.getByRole('button', { name: 'Connect with a code' }));
      await userEvent.click(service.getByRole('button', { name: 'Use an API key' }));
      await userEvent.click(service.getByRole('button', { name: 'Cancel' }));
      await userEvent.click(service.getByRole('button', { name: 'Connect with a code' }));

      await act(async () => {
        answers[0]?.(given);
        await Promise.resolve();
      });

      expect(service.getByRole('button', { name: 'Connect with a code' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    it('says a code works for a minute at least, when it has less left', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue({
        ...given,
        expiresAt: new Date(Date.now() + 20_000).toISOString(),
      });
      render(<Section open onError={ignore} />);
      const service = await theService();

      await user.click(service.getByRole('button', { name: 'Connect with a code' }));

      expect(await service.findByText(/The code works for 1\smin\.$/)).toBeInTheDocument();
    });

    it('says how long each new code works, not the first one', async () => {
      const user = setUp();
      listing([notConnected]);
      vi.spyOn(api, 'integrationCode').mockResolvedValue({
        ...given,
        status: 'failed',
        failure: 'CODE_EXPIRED',
      });
      vi.spyOn(api, 'startIntegrationCode')
        .mockResolvedValueOnce(given)
        .mockResolvedValueOnce({
          ...given,
          code: 'EFGH',
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        });
      render(<Section open onError={ignore} />);
      const service = await theService();
      await user.click(service.getByRole('button', { name: 'Connect with a code' }));
      await nextReading();

      vi.spyOn(api, 'integrationCode').mockResolvedValue({ ...given, code: 'EFGH' });
      await user.click(await service.findByRole('button', { name: 'Get a new code' }));

      await service.findByText('EFGH', { selector: 'p' });
      expect(service.getByText(/The code works for 5\smin\.$/)).toBeInTheDocument();
    });
    it('asks for one code, and opens no page, while Enter is held on "Connect with a code"', async () => {
      withMain();
      listing([notConnected]);
      const start = vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      const cancel = vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      render(<Section open onError={ignore} />);
      const service = await theService();
      service.getByRole('button', { name: 'Connect with a code' }).focus();

      await userEvent.keyboard('{Enter>8/}');

      expect(await service.findByText('ABCD', { selector: 'p' })).toBeInTheDocument();
      expect(start).toHaveBeenCalledTimes(1);
      expect(openCodePage).not.toHaveBeenCalled();
      expect(cancel).not.toHaveBeenCalled();
    });

    it('cancels nothing while Enter is held on "Connect with a code" where Cancel takes the focus', async () => {
      listing([notConnected]);
      const start = vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      const cancel = vi.spyOn(api, 'cancelIntegrationCode').mockResolvedValue();
      render(<Section open onError={ignore} />);
      const service = await theService();
      service.getByRole('button', { name: 'Connect with a code' }).focus();

      await userEvent.keyboard('{Enter>8/}');

      expect(await service.findByText('ABCD', { selector: 'p' })).toBeInTheDocument();
      expect(service.getByRole('button', { name: 'Cancel' })).toHaveFocus();
      expect(start).toHaveBeenCalledTimes(1);
      expect(cancel).not.toHaveBeenCalled();
    });

    it('asks for one new code, and opens no page, while Enter is held on "Get a new code"', async () => {
      withMain();
      listing([notConnected]);
      const start = vi
        .spyOn(api, 'startIntegrationCode')
        .mockResolvedValueOnce({ ...given, status: 'failed', failure: 'CODE_EXPIRED' })
        .mockResolvedValue({ ...given, code: 'EFGH' });
      render(<Section open onError={ignore} />);
      const service = await theService();
      await userEvent.click(service.getByRole('button', { name: 'Connect with a code' }));
      (await service.findByRole('button', { name: 'Get a new code' })).focus();

      await userEvent.keyboard('{Enter>8/}');

      expect(await service.findByText('EFGH', { selector: 'p' })).toBeInTheDocument();
      expect(start).toHaveBeenCalledTimes(2);
      expect(openCodePage).not.toHaveBeenCalled();
    });

    it('opens the page once for a double click, also one whose first click asked for the code', async () => {
      withMain();
      listing([notConnected]);
      vi.spyOn(api, 'startIntegrationCode').mockResolvedValue(given);
      render(<Section open onError={ignore} />);
      const service = await theService();
      await userEvent.click(service.getByRole('button', { name: 'Connect with a code' }));
      const open = await service.findByRole('button', { name: 'Open AllDebrid' });

      // The second click of a double click that began on the button the code replaced.
      fireEvent.click(open, { detail: 2 });
      expect(openCodePage).not.toHaveBeenCalled();
      fireEvent.click(open, { detail: 1 });
      fireEvent.click(open, { detail: 2 });
      expect(openCodePage).toHaveBeenCalledTimes(1);
    });
  });
});
