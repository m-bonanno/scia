// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { postAt, postOf, readerOf } from '../posts.ts';
import { LinkedInReader, numbersOfItems } from './linkedin.ts';

const SITE = 'https://www.linkedin.com';
const FEED = `${SITE}/feed/`;
const number = (last: number) => `700000000000000000${String(last)}`;
const activity = (last: number) => `urn:li:activity:${number(last)}`;
const ugcPost = (last: number) => `urn:li:ugcPost:${number(last)}`;
const update = (urn: string) => `${SITE}/feed/update/${urn}`;

// An item as LinkedIn draws it (30 December 2026): marked, with no link to its post.
const itemOf = (name: string, inside: string) =>
  `<div role="listitem" componentkey="${name}FeedType_MAIN">
     <a href="${SITE}/in/a-friend/">A friend likes this</a>${inside}</div>`;
const words = (said: string) => `<p data-testid="expandable-text-box">${said}</p>`;

// What React keeps beside an element: the parts under it, each with its props.
function keeps(name: string, ...props: unknown[]): void {
  const item = document.querySelector(`[componentkey^="${name}FeedType"]`)!;
  const child = props.reduceRight<object | null>(
    (sibling, memoizedProps) => ({ memoizedProps: null, child: { memoizedProps }, sibling }),
    null,
  );
  Object.assign(item, {
    __reactFiber$abc: { child, sibling: { memoizedProps: { of: activity(9) } } },
  });
}

const reader = new LinkedInReader();
const kept = () => reader.keptByPage.read(...reader.keptByPage.args);

afterEach(() => {
  readerOf(FEED)!.told(undefined);
  document.body.innerHTML = '';
});

describe('the number of an item, among the page’s own scripts (#929)', () => {
  it('is the one its parts hold, however often and deep', () => {
    document.body.innerHTML = itemOf('one', '') + itemOf('two', '');
    keeps(
      'one',
      { action: [{ url: `${SITE}/x?u=${ugcPost(1)}&y` }] },
      { state: { of: ugcPost(1) } },
    );
    keeps('two', { of: activity(2), share: `urn:li:share:${number(3)}` });

    expect(kept()).toEqual({
      oneFeedType_MAIN: ugcPost(1),
      twoFeedType_MAIN: activity(2),
    });
  });

  it('is none where there is none, or two, or nothing kept', () => {
    document.body.innerHTML = ['ad', 'both', 'bare'].map((name) => itemOf(name, '')).join('');
    keeps('ad', { sponsored: true });
    keeps('both', { of: activity(1) }, { of: activity(2) });

    expect(kept()).toEqual({});
  });

  it('comes to an end in what holds itself, and leaves the page’s elements alone', () => {
    document.body.innerHTML = itemOf('one', words('Look'));
    const round: Record<string, unknown> = { of: activity(1), element: document.body };
    round.itself = round;
    keeps('one', round, null, 3);

    expect(kept()).toEqual({ oneFeedType_MAIN: activity(1) });
  });

  it('is still said of the others when one holds what cannot be read', () => {
    document.body.innerHTML = itemOf('ad', '') + itemOf('one', '');
    keeps('ad', {
      get frame() {
        throw new Error('Blocked a frame.');
      },
    });
    keeps('one', { of: activity(1) });

    expect(kept()).toEqual({ oneFeedType_MAIN: activity(1) });
  });

  it('is read by a function that needs nothing around it', () => {
    document.body.innerHTML = itemOf('one', '');
    keeps('one', { of: activity(1) });
    // Written in the page as the browser runs it, by its text alone.
    const script = document.createElement('script');
    const args = reader.keptByPage.args.map((each) => JSON.stringify(each)).join();
    script.textContent = `document.title = JSON.stringify((${numbersOfItems.toString()})(${args}))`;
    document.body.append(script);

    expect(JSON.parse(document.title)).toEqual({ oneFeedType_MAIN: activity(1) });
  });
});

describe('the posts of LinkedIn (#929)', () => {
  const draw = () => {
    document.body.innerHTML =
      itemOf('film', `${words('Boats  at dawn')}<video></video><i id="film"></i>`) +
      itemOf('text', `${words(`See <a href="${update(activity(8))}">this</a>`)}<i id="text"></i>`) +
      itemOf('ad', '<video></video><i id="ad"></i>');
    const linkedIn = readerOf(FEED)!;
    linkedIn.told({ filmFeedType_MAIN: ugcPost(1), textFeedType_MAIN: activity(2) });
    return linkedIn;
  };

  it('are listed when they have a video, by what they say', () => {
    expect(draw().postsIn(document)).toEqual([
      { link: update(ugcPost(1)), title: 'Boats at dawn', video: true, picture: undefined },
    ]);
  });

  it('are the ones under the pointer, never the one beside', () => {
    draw();
    const at = (id: string) => postAt(document.getElementById(id)!, FEED);
    expect([at('film'), at('text'), at('ad')]).toEqual([
      update(ugcPost(1)),
      update(activity(2)),
      undefined,
    ]);
  });

  it('are none when the page tells nothing, or nothing that can be one', () => {
    const linkedIn = draw();
    for (const said of [
      undefined,
      'x',
      [ugcPost(1)],
      { filmFeedType_MAIN: 3 },
      { filmFeedType_MAIN: `${ugcPost(1)}/../../../evil` },
      { filmFeedType_MAIN: `urn:li:member:${number(1)}` },
    ]) {
      linkedIn.told(said);
      expect(linkedIn.postsIn(document)).toEqual([]);
    }
  });

  it('are the page’s own on the page of one', () => {
    document.body.innerHTML = '<main><i id="here"></i></main>';
    const page = `${SITE}/posts/ada-example_boats-activity-${number(1)}-aB_1`;
    expect(postAt(document.getElementById('here')!, `${page}/?trk=feed`)).toBe(page);
  });

  it.each([
    [`https://it.linkedin.com/posts/ada_x-ugcPost-${number(1)}-aB_1?trk=x`, true],
    [`${SITE}/feed/update/urn%3Ali%3Aactivity%3A${number(1)}/`, true],
    [`${SITE}/feed/`, false],
    [`${SITE}/in/ada-example/`, false],
    [`${SITE}/posts/ada-example/`, false],
    [`https://linkedin.com.evil.test/feed/update/${activity(1)}`, false],
  ])('are known by their address: %s', (link, isOne) => {
    expect(postOf(link) !== undefined).toBe(isOne);
  });
});
