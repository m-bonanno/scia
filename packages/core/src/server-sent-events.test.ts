import { describe, expect, it } from 'vitest';
import { ServerSentEvents } from './server-sent-events.ts';

describe('ServerSentEvents', () => {
  it('reads an event with its name and data', () => {
    expect(new ServerSentEvents().push('event: snapshot\ndata: {"a":1}\n\n')).toEqual([
      { event: 'snapshot', data: '{"a":1}' },
    ]);
  });

  it('reads the same events however the text was cut into pieces', () => {
    const text = 'event: snapshot\r\ndata: {"a":1}\r\n\r\nevent: snapshot\ndata: 2\n\n';
    const whole = new ServerSentEvents().push(text);
    expect(whole).toEqual([
      { event: 'snapshot', data: '{"a":1}' },
      { event: 'snapshot', data: '2' },
    ]);
    for (let at = 0; at <= text.length; at += 1) {
      const events = new ServerSentEvents();
      expect([...events.push(text.slice(0, at)), ...events.push(text.slice(at))]).toEqual(whole);
    }
    const events = new ServerSentEvents();
    expect(Array.from(text).flatMap((character) => events.push(character))).toEqual(whole);
  });

  it('joins the lines of a long data field and names an unnamed event "message"', () => {
    expect(new ServerSentEvents().push('data: one\ndata: two\n\n')).toEqual([
      { event: 'message', data: 'one\ntwo' },
    ]);
  });

  it('takes one space from a value, and an empty line of data as a line', () => {
    expect(new ServerSentEvents().push('data:  a:b\ndata\ndata:c\n\n')).toEqual([
      { event: 'message', data: ' a:b\n\nc' },
    ]);
  });

  it('passes over comments, blank keep-alives and the fields it does not use', () => {
    const events = new ServerSentEvents();
    expect(events.push(': ping\n\n\nid: 7\nevent: lost\n\n')).toEqual([]);
    expect(events.push('retry: 1\ndata: a\n\n')).toEqual([{ event: 'message', data: 'a' }]);
  });

  // Looking again at all it holds at every piece took this one 27 s here, and grows with the square.
  it('reads a long line in many pieces in time that grows with its length (#56)', () => {
    const events = new ServerSentEvents();
    const piece = 'x'.repeat(1000);
    const from = Date.now();
    events.push('data: ');
    for (let sent = 0; sent < 10_000; sent += 1) events.push(piece);
    const [event] = events.push('\n\n');
    expect(event?.data).toHaveLength(10_000_000);
    expect(Date.now() - from).toBeLessThan(1000);
  });
});
