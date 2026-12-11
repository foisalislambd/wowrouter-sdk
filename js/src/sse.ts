export interface SSEEvent {
  event: string | null;
  data: string;
}

/**
 * Incremental Server-Sent Events parser. Accepts chunks from a fetch body and
 * yields complete events. Ignores comment lines and stops the caller at
 * `data: [DONE]` by surfacing that payload unchanged.
 */
export class SSEDecoder {
  private buffer = "";

  decode(chunk: string): SSEEvent[] {
    this.buffer += chunk.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const events: SSEEvent[] = [];
    let boundary = this.buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const raw = this.buffer.slice(0, boundary);
      this.buffer = this.buffer.slice(boundary + 2);
      const event = parseEvent(raw);
      if (event) events.push(event);
      boundary = this.buffer.indexOf("\n\n");
    }
    return events;
  }

  flush(): SSEEvent[] {
    if (!this.buffer.trim()) return [];
    const event = parseEvent(this.buffer);
    this.buffer = "";
    return event ? [event] : [];
  }
}

function parseEvent(raw: string): SSEEvent | null {
  let event: string | null = null;
  const data: string[] = [];
  for (const line of raw.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  }
  if (data.length === 0) return null;
  return { event, data: data.join("\n") };
}

export async function* iterateSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<SSEEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SSEDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const events = parser.decode(decoder.decode(value, { stream: true }));
      for (const event of events) yield event;
    }
    const tail = decoder.decode();
    const events = parser.decode(tail);
    for (const event of events) yield event;
    for (const event of parser.flush()) yield event;
  } finally {
    reader.releaseLock();
  }
}
