import {
  APIConnectionError,
  APITimeoutError,
  APIUserAbortError,
  AuthenticationError,
  attachMeta,
  errorFromResponse,
  isRetryableStatus,
  parseRetryAfter,
  type ResponseMeta,
  readMeta,
  WowRouterError,
} from "./errors.js";
import { iterateSSE } from "./sse.js";
import type { RequestOptions } from "./types.js";

export const DEFAULT_BASE_URL = "https://api.wowrouter.org/v1";
export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_RETRIES = 2;
export const DEFAULT_RETRY_BASE_MS = 200;

export interface TransportOptions {
  apiKey?: string;
  baseURL?: string;
  timeout?: number;
  maxRetries?: number;
  defaultHeaders?: Record<string, string>;
  fetch?: typeof fetch;
  initialRetryDelayMs?: number;
}

interface ResolvedTransport {
  apiKey: string | undefined;
  baseURL: string;
  timeout: number;
  maxRetries: number;
  defaultHeaders: Record<string, string>;
  fetch: typeof fetch;
  initialRetryDelayMs: number;
  apiKeyFromEnv: boolean;
}

export interface CallInit extends RequestOptions {
  json?: unknown;
  body?: BodyInit | null;
  accept?: string;
}

export class Stream<T> implements AsyncIterable<T> {
  readonly meta: ResponseMeta;

  constructor(
    private readonly source: AsyncGenerator<T>,
    meta: ResponseMeta,
  ) {
    this.meta = meta;
  }

  [Symbol.asyncIterator](): AsyncGenerator<T> {
    return this.source;
  }
}

export function readEnv(name: string): string | undefined {
  try {
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    const value = proc?.env?.[name];
    if (typeof value === "string" && value.length > 0) return value;
  } catch {
    // Some edge isolates throw when `process` is touched.
  }
  return undefined;
}

function trimBase(url: string): string {
  return url.replace(/\/+$/, "");
}

export class Transport {
  private readonly options: ResolvedTransport;

  constructor(options: TransportOptions = {}) {
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== "function") {
      throw new APIConnectionError("Global fetch is not available. Pass a fetch implementation.");
    }
    this.options = {
      apiKey: options.apiKey,
      apiKeyFromEnv: options.apiKey === undefined,
      baseURL: trimBase(options.baseURL ?? DEFAULT_BASE_URL),
      timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
      maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
      defaultHeaders: options.defaultHeaders ?? {},
      fetch: fetchImpl.bind(globalThis),
      initialRetryDelayMs: options.initialRetryDelayMs ?? DEFAULT_RETRY_BASE_MS,
    };
  }

  resolveApiKey(): string {
    const key = this.options.apiKeyFromEnv ? readEnv("WOWROUTER_API_KEY") : this.options.apiKey;
    if (!key) {
      throw new AuthenticationError(
        "Missing API key. Pass apiKey or set the WOWROUTER_API_KEY environment variable.",
        { code: "missing_api_key", errorType: "authentication_error" },
      );
    }
    return key;
  }

  async request<T>(method: string, path: string, init: CallInit = {}): Promise<T> {
    const response = await this.send(method, path, init);
    const meta = readMeta(response.status, response.headers);
    if (response.status === 204) return attachMeta(undefined as T, meta);
    const text = await response.text();
    const payload = text ? parseJson(text) : null;
    return attachMeta(payload as T, meta);
  }

  async requestBinary(method: string, path: string, init: CallInit = {}): Promise<Uint8Array> {
    const response = await this.send(method, path, init);
    const meta = readMeta(response.status, response.headers);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return attachMeta(bytes, meta);
  }

  async requestStream<T>(method: string, path: string, init: CallInit = {}): Promise<Stream<T>> {
    const response = await this.send(method, path, {
      ...init,
      accept: init.accept ?? "text/event-stream",
    });
    const meta = readMeta(response.status, response.headers);
    if (!response.body) {
      throw new APIConnectionError("Streaming response had no body.", {
        requestId: meta.requestId,
      });
    }
    const source = this.parseStream<T>(response.body);
    return new Stream(source, meta);
  }

  private async *parseStream<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
    for await (const event of iterateSSE(body)) {
      if (event.data === "[DONE]") return;
      yield parseJson(event.data) as T;
    }
  }

  private async send(method: string, path: string, init: CallInit): Promise<Response> {
    const maxRetries = init.maxRetries ?? this.options.maxRetries;
    const timeout = init.timeout ?? this.options.timeout;
    let attempt = 0;
    while (true) {
      if (init.signal?.aborted) {
        throw new APIUserAbortError("Request aborted.", { requestId: init.requestId ?? null });
      }
      try {
        const response = await this.once(method, path, init, timeout);
        if (response.ok) return response;
        if (isRetryableStatus(response.status) && attempt < maxRetries) {
          const delay = this.retryDelay(attempt, response.headers.get("retry-after"));
          await response.body?.cancel().catch(() => undefined);
          attempt += 1;
          await sleep(delay, init.signal);
          continue;
        }
        const text = await response.text();
        const payload = text ? safeJson(text) : null;
        throw errorFromResponse(response.status, response.headers, payload ?? text);
      } catch (error) {
        if (error instanceof APIUserAbortError) throw error;
        if (error instanceof WowRouterError && error.status != null) throw error;
        if (init.signal?.aborted) {
          throw new APIUserAbortError("Request aborted.", { requestId: init.requestId ?? null });
        }
        const normalized = normalizeTransportError(error, init.requestId);
        if (
          attempt < maxRetries &&
          (normalized instanceof APIConnectionError || normalized instanceof APITimeoutError)
        ) {
          const delay = this.retryDelay(attempt, null);
          attempt += 1;
          await sleep(delay, init.signal);
          continue;
        }
        throw normalized;
      }
    }
  }

  private async once(
    method: string,
    path: string,
    init: CallInit,
    timeout: number,
  ): Promise<Response> {
    const controller = new AbortController();
    const unlinkUser = linkAbort(init.signal, controller);
    const timeoutSignal = AbortSignal.timeout(timeout);
    const unlinkTimeout = linkAbort(timeoutSignal, controller);
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(this.options.defaultHeaders))
        headers.set(key, value);
      if (init.headers) {
        for (const [key, value] of Object.entries(init.headers)) headers.set(key, value);
      }
      headers.set("Authorization", `Bearer ${this.resolveApiKey()}`);
      headers.set("Accept", init.accept ?? "application/json");
      if (init.requestId) headers.set("X-Request-Id", init.requestId);
      let body: BodyInit | null | undefined = init.body;
      if (init.json !== undefined) {
        body = JSON.stringify(init.json);
        if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      }
      if (typeof FormData !== "undefined" && body instanceof FormData) {
        headers.delete("Content-Type");
      }
      return await this.options.fetch(this.buildURL(path, init.query), {
        method,
        headers,
        body: body ?? null,
        signal: controller.signal,
      });
    } catch (error) {
      if (init.signal?.aborted) {
        throw new APIUserAbortError("Request aborted.", { requestId: init.requestId ?? null });
      }
      if (timeoutSignal.aborted || isTimeoutError(error)) {
        throw new APITimeoutError(`Request timed out after ${timeout}ms.`, {
          requestId: init.requestId ?? null,
        });
      }
      throw error;
    } finally {
      unlinkUser();
      unlinkTimeout();
    }
  }

  private buildURL(path: string, query: CallInit["query"]): string {
    const suffix = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(this.options.baseURL + suffix);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) continue;
        url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }

  private retryDelay(attempt: number, retryAfter: string | null): number {
    const headerDelay = parseRetryAfter(retryAfter);
    if (headerDelay != null) return headerDelay;
    const exp = Math.min(8_000, this.options.initialRetryDelayMs * 2 ** attempt);
    return exp + Math.random() * Math.min(100, exp * 0.1);
  }
}

function linkAbort(signal: AbortSignal | undefined, controller: AbortController): () => void {
  if (!signal) return () => undefined;
  if (signal.aborted) {
    controller.abort(signal.reason);
    return () => undefined;
  }
  const onAbort = () => controller.abort(signal.reason);
  signal.addEventListener("abort", onAbort);
  return () => signal.removeEventListener("abort", onAbort);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) return Promise.reject(new APIUserAbortError("Request aborted."));
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new APIUserAbortError("Request aborted."));
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new WowRouterError(`Expected JSON but received: ${text.slice(0, 200)}`);
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: string }).name;
  return (
    name === "TimeoutError" ||
    (name === "AbortError" &&
      String((error as Error).message)
        .toLowerCase()
        .includes("timeout"))
  );
}

function normalizeTransportError(error: unknown, requestId?: string): WowRouterError {
  if (error instanceof WowRouterError) return error;
  if (isTimeoutError(error)) {
    return new APITimeoutError(error instanceof Error ? error.message : "Request timed out.", {
      requestId: requestId ?? null,
    });
  }
  const message = error instanceof Error ? error.message : "Connection failed.";
  return new APIConnectionError(message, { requestId: requestId ?? null });
}

/** Concatenate chat completion stream deltas into a string. */
export async function collectChatText(
  stream: AsyncIterable<{ choices?: Array<{ delta?: { content?: string | null } }> }>,
): Promise<string> {
  let text = "";
  for await (const chunk of stream) {
    for (const choice of chunk.choices ?? []) {
      const piece = choice.delta?.content;
      if (piece) text += piece;
    }
  }
  return text;
}
