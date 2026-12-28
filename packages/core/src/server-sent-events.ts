export interface ServerSentEvent {
  readonly event: string;
  readonly data: string;
}

// The text/event-stream format, fed in pieces as the network delivers them: an event ends at a
// blank line, and a piece may end in the middle of anything. Only what is new is looked at: a list
// of thousands of downloads is one line of megabytes, in many pieces, four times a second.
// shortcut: a line ends at "\n" or "\r\n", as the engine writes them; the format's lone "\r" is not
// read, until a server that writes it is.
export class ServerSentEvents {
  // The pieces of a line whose end has not come.
  #line: string[] = [];
  #event = '';
  #data: string[] = [];

  push(text: string): ServerSentEvent[] {
    const [first = '', ...others] = text.split('\n');
    this.#line.push(first);
    const events: ServerSentEvent[] = [];
    for (const next of others) {
      const event = this.#read(this.#line.join('').replace(/\r$/, ''));
      if (event !== undefined) events.push(event);
      this.#line = [next];
    }
    return events;
  }

  #read(line: string): ServerSentEvent | undefined {
    if (line === '') {
      const event = { event: this.#event || 'message', data: this.#data.join('\n') };
      const carriesNothing = this.#data.length === 0;
      this.#event = '';
      this.#data = [];
      return carriesNothing ? undefined : event;
    }
    const [, field, value = ''] = /^([^:]*)(?:: ?(.*))?$/s.exec(line) ?? [];
    if (field === 'event') this.#event = value;
    if (field === 'data') this.#data.push(value);
    return undefined;
  }
}
