import { describe, expect, it } from 'vitest';
import manifest from '../static/manifest.json' with { type: 'json' };

// Each one has its line in docs/adr/0002, and whoever installs the extension agrees to it.
describe('what the extension asks of the browser', () => {
  it('is these permissions, and cookies only once a person gives them', () => {
    expect(manifest.permissions).toEqual([
      'alarms',
      'contextMenus',
      'downloads',
      'scripting',
      'storage',
      'webRequest',
    ]);
    expect(manifest.optional_permissions).toEqual(['cookies']);
    expect(manifest.host_permissions).toEqual(['<all_urls>']);
  });

  it('has a script of its own in the pages of the sites of posts alone (#767)', () => {
    expect(manifest.content_scripts).toEqual([
      {
        matches: ['instagram', 'tiktok', 'facebook', 'x', 'twitter', 'reddit', 'linkedin'].map(
          (site) => `*://*.${site}.com/*`,
        ),
        js: ['post-under-pointer.js'],
      },
    ]);
  });
});
