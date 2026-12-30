import { ApiErrorCode } from '@scia/contracts';
import { BundleFailure } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { ApiError } from './api.ts';
import {
  accountMagnetMessage,
  bundleActionMessage,
  bundleFailureMessage,
  errorMessage,
  fieldNotTakenMessage,
  magnetActionMessage,
  openedMessage,
  pastedNotTakenMessage,
  settingNotChangedMessage,
  updateDownloading,
  updateFound,
  updateNotDownloaded,
  updateReady,
  updateReadyNotInstalled,
} from './messages.ts';

describe('the sentence of a code', () => {
  it('finds no sentence in a name every object has: a code is a word from outside', () => {
    for (const code of ['constructor', 'toString', '__proto__']) {
      const error = new ApiError(400, code, 'x');
      const fallback = 'Scia could not complete the operation. Try again.';
      expect(errorMessage(error), code).toBe(fallback);
      expect(magnetActionMessage(error), code).toBe(fallback);
      expect(accountMagnetMessage(error), code).toBe(fallback);
      expect(bundleActionMessage(error, 'retry'), code).toBe(fallback);
    }
  });

  // INVALID_REQUEST answers a choice of files, a setting and a folder as well as links (#142).
  it('names no links for a refusal of what any request carried', () => {
    expect(errorMessage(new ApiError(400, ApiErrorCode.InvalidRequest, 'x'))).toBe(
      'Scia could not complete the operation. Try again.',
    );
  });
});

describe('what a press of "Open" came to', () => {
  it('says a cause only when main answered it', () => {
    expect(openedMessage('file', 'opened')).toBeNull();
    expect(openedMessage('file', 'gone')).toBe(
      'The file is no longer in its folder. It may have been moved or deleted.',
    );
    expect(openedMessage('folder', 'gone')).toBe(
      'The folder is no longer where it was. It may have been moved or deleted.',
    );
    expect(openedMessage('file', 'refused')).toBe('The system did not open the file.');
    expect(openedMessage('folder', 'refused')).toBe('The system did not open the folder.');
    for (const answer of [undefined, null, 'else', {}]) {
      expect(openedMessage('file', answer)).toBe(
        'Scia could not find out where the file is. Try again.',
      );
    }
  });
});

describe('what the engine refused of an add', () => {
  it('names what a paste on the page sent, counted: links, or magnets', () => {
    expect(pastedNotTakenMessage('links', 2, 2)).toBe(
      'Scia’s engine did not take the links you pasted.',
    );
    expect(pastedNotTakenMessage('magnets', 2, 2)).toBe(
      'Scia’s engine did not take the magnets you pasted.',
    );
    expect(pastedNotTakenMessage('links', 1, 1)).toBe(
      'Scia’s engine did not take the link you pasted.',
    );
    expect(pastedNotTakenMessage('magnets', 1, 1)).toBe(
      'Scia’s engine did not take the magnet you pasted.',
    );
  });

  it('says it of what the field sent and no longer holds, which may have been typed (#827)', () => {
    expect(pastedNotTakenMessage('links', 2, 2, 'sent')).toBe(
      'Scia’s engine did not take the links you sent.',
    );
  });

  // The rows taken are in the list above the notice.
  it('says when some of a paste on the page was taken', () => {
    expect(pastedNotTakenMessage('links', 1, 201)).toBe(
      'Scia’s engine did not take some of the links you pasted.',
    );
    expect(pastedNotTakenMessage('magnets', 1, 2)).toBe(
      'Scia’s engine did not take some of the magnets you pasted.',
    );
  });

  // Counted as the field's button counts: magnets among links.
  it('points at what the field keeps, one link or several', () => {
    expect(fieldNotTakenMessage(1)).toBe('Scia’s engine did not take this link.');
    expect(fieldNotTakenMessage(2)).toBe('Scia’s engine did not take these links.');
  });
});

describe('a change in Settings not kept', () => {
  const failure = new ApiError(400, ApiErrorCode.InvalidRequest, 'x');

  it('names the setting whose change was lost, for every cause', () => {
    expect(settingNotChangedMessage('maxConcurrentDownloads', failure)).toBe(
      'Scia could not change the number of simultaneous downloads. Try again.',
    );
    expect(settingNotChangedMessage('connectionsPerDownload', new TypeError('offline'))).toBe(
      'Scia could not change the number of connections per download. Try again.',
    );
    expect(settingNotChangedMessage('speedLimitBytesPerSecond', failure)).toBe(
      'Scia could not change the speed limit. Try again.',
    );
    expect(settingNotChangedMessage('theme', failure)).toBe(
      'Scia could not change the theme. Try again.',
    );
    expect(settingNotChangedMessage('betaUpdates', failure)).toBe(
      'Scia could not change whether it updates to beta versions. Try again.',
    );
    expect(settingNotChangedMessage('watchClipboard', failure)).toBe(
      'Scia could not change whether it takes links from the clipboard. Try again.',
    );
  });

  // Trying again does not mend a window the engine does not know: the remedy is its own.
  it('says what a window the engine does not recognize says', () => {
    const unknown = new ApiError(401, ApiErrorCode.Unauthorized, 'x');
    expect(settingNotChangedMessage('theme', unknown)).toBe(errorMessage(unknown));
  });
});

describe('what a link that opens into several files says', () => {
  it('gives every reason it gave no files a sentence of its own', () => {
    const sentences = Object.values(BundleFailure).map((failure) => bundleFailureMessage(failure));
    expect(new Set(sentences).size).toBe(sentences.length);
  });

  it('names the service to connect when none is', () => {
    expect(bundleFailureMessage(BundleFailure.NeedsService)).toBe(
      'This link opens into several files through AllDebrid. Connect AllDebrid in Settings, then try again.',
    );
  });

  it('says a press was refused because the link moved on meanwhile, in its own words', () => {
    expect(bundleActionMessage(new ApiError(404, ApiErrorCode.NotFound, 'x'), 'start')).toBe(
      'This link is no longer in the list.',
    );
    expect(bundleActionMessage(new ApiError(409, ApiErrorCode.Conflict, 'x'), 'retry')).toBe(
      'This link is already being opened again.',
    );
    // Starting files of a link not waiting for a choice has no cause a person can mend.
    expect(bundleActionMessage(new ApiError(409, ApiErrorCode.Conflict, 'x'), 'start')).toBe(
      errorMessage(new ApiError(409, ApiErrorCode.Conflict, 'x')),
    );
  });
});

describe('what Settings says of an update on its way (#916)', () => {
  // The hyphen of a version, then a word joiner: it never wraps there.
  const version = '1.10.0-beta.123';
  const unbroken = '1.10.0-\u2060beta.123';

  it('names the version, unbroken, and says what comes next', () => {
    expect(updateFound(version)).toBe(
      `Scia found ${unbroken}. It downloads it once your downloads end.`,
    );
    expect(updateDownloading(version)).toBe(`Scia is downloading ${unbroken}.`);
    expect(updateReady(version)).toBe(
      `${unbroken} is ready. It installs when you quit Scia. To restart sooner, use the button in the title bar.`,
    );
    expect(updateReadyNotInstalled(version)).toBe(
      `Scia could not install ${unbroken}. The title bar shows its file.`,
    );
    expect(updateNotDownloaded(version)).toBe(
      `Scia could not download ${unbroken}. It tries again later by itself.`,
    );
  });
});
