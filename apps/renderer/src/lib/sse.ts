import { type ServerSentEvent, ServerSentEvents } from '@scia/core';

export async function* readServerSentEvents(
  body: ReadableStream<Uint8Array>,
  // Called at anything that comes, a comment included: whoever sends is still there.
  heard: () => void,
): AsyncGenerator<ServerSentEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const events = new ServerSentEvents();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      heard();
      yield* events.push(decoder.decode(value, { stream: true }));
    }
  } finally {
    reader.releaseLock();
  }
}
