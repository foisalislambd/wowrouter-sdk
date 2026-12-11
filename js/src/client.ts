import { APITimeoutError, APIUserAbortError, getMeta, NotFoundError } from "./errors.js";
import { type CallInit, type Stream, Transport, type TransportOptions } from "./http.js";
import type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionCreateParams,
  CompletionCreateParams,
  EmbeddingCreateParams,
  EmbeddingResponse,
  Generation,
  ImageEditParams,
  ImageGenerateParams,
  MessageCreateParams,
  Model,
  ModelList,
  ModelListParams,
  ModerationCreateParams,
  RequestOptions,
  RerankCreateParams,
  ResponseCreateParams,
  SpeechCreateParams,
  TranscriptionCreateParams,
  TranslationCreateParams,
  VideoCreateParams,
  VideoJob,
} from "./types.js";
import { appendFile } from "./uploads.js";

const TYPE_ALIASES: Record<string, string[]> = {
  text: ["text", "chat"],
  chat: ["text", "chat"],
  image: ["image"],
  video: ["video"],
  speech: ["speech", "tts", "audio"],
  tts: ["speech", "tts", "audio"],
  audio: ["audio", "speech", "tts"],
  transcription: ["transcription", "stt"],
  stt: ["stt", "transcription"],
  embedding: ["embedding", "embeddings"],
  embeddings: ["embedding", "embeddings"],
  rerank: ["rerank"],
  moderation: ["moderation", "moderations"],
  moderations: ["moderation", "moderations"],
  decision: ["decision", "decisions"],
  decisions: ["decision", "decisions"],
};

const TERMINAL_VIDEO = new Set(["completed", "failed", "cancelled", "canceled", "error"]);

function modelMatches(model: Model, type: string): boolean {
  const wanted = TYPE_ALIASES[type.toLowerCase()] ?? [type.toLowerCase()];
  const values = [model.modality, model.type].filter((value): value is string => Boolean(value));
  return values.some((value) => wanted.includes(value.toLowerCase()));
}

function jsonInit(body: unknown, options?: RequestOptions): CallInit {
  return { ...options, json: body };
}

export interface VideoWaitOptions extends RequestOptions {
  /** Milliseconds between status polls. Defaults to 2000. */
  pollIntervalMs?: number;
  /** Milliseconds to wait for a terminal status. Defaults to 10 minutes. */
  timeoutMs?: number;
}

/**
 * Official client for the WowRouter hosted gateway.
 *
 * The default base URL is `https://api.wowrouter.org/v1`. Pass `apiKey` or set
 * `WOWROUTER_API_KEY`. Every JSON response carries a non-enumerable `_meta`
 * with the request id, cost, and generation id when the gateway sends them.
 */
export class WowRouter {
  private readonly transport: Transport;

  readonly chat: { completions: ChatCompletions };
  readonly completions: Completions;
  readonly responses: Responses;
  readonly messages: Messages;
  readonly embeddings: Embeddings;
  readonly rerank: Rerank;
  readonly moderations: Moderations;
  readonly images: Images;
  readonly audio: Audio;
  readonly videos: Videos;
  readonly models: Models;
  readonly generations: Generations;

  constructor(options: TransportOptions = {}) {
    this.transport = new Transport(options);
    this.chat = { completions: new ChatCompletions(this.transport) };
    this.completions = new Completions(this.transport);
    this.responses = new Responses(this.transport);
    this.messages = new Messages(this.transport);
    this.embeddings = new Embeddings(this.transport);
    this.rerank = new Rerank(this.transport);
    this.moderations = new Moderations(this.transport);
    this.images = new Images(this.transport);
    this.audio = new Audio(this.transport);
    this.videos = new Videos(this.transport);
    this.models = new Models(this.transport);
    this.generations = new Generations(this.transport);
  }
}

class ChatCompletions {
  constructor(private readonly transport: Transport) {}

  /**
   * Create a chat completion. Set `stream: true` to receive an async iterator
   * of server-sent chunks. Iteration stops after `data: [DONE]`.
   */
  create(
    body: ChatCompletionCreateParams & { stream: true },
    options?: RequestOptions,
  ): Promise<Stream<ChatCompletionChunk>>;
  create(
    body: ChatCompletionCreateParams & { stream?: false },
    options?: RequestOptions,
  ): Promise<ChatCompletion>;
  create(
    body: ChatCompletionCreateParams,
    options?: RequestOptions,
  ): Promise<ChatCompletion | Stream<ChatCompletionChunk>> {
    if (body.stream) {
      return this.transport.requestStream<ChatCompletionChunk>(
        "POST",
        "/chat/completions",
        jsonInit(body, options),
      );
    }
    return this.transport.request<ChatCompletion>(
      "POST",
      "/chat/completions",
      jsonInit(body, options),
    );
  }
}

class Completions {
  constructor(private readonly transport: Transport) {}

  create(
    body: CompletionCreateParams & { stream: true },
    options?: RequestOptions,
  ): Promise<Stream<Record<string, unknown>>>;
  create(
    body: CompletionCreateParams & { stream?: false },
    options?: RequestOptions,
  ): Promise<Record<string, unknown>>;
  create(
    body: CompletionCreateParams,
    options?: RequestOptions,
  ): Promise<Record<string, unknown> | Stream<Record<string, unknown>>> {
    if (body.stream)
      return this.transport.requestStream("POST", "/completions", jsonInit(body, options));
    return this.transport.request("POST", "/completions", jsonInit(body, options));
  }
}

class Responses {
  constructor(private readonly transport: Transport) {}

  create(
    body: ResponseCreateParams & { stream: true },
    options?: RequestOptions,
  ): Promise<Stream<Record<string, unknown>>>;
  create(
    body: ResponseCreateParams & { stream?: false },
    options?: RequestOptions,
  ): Promise<Record<string, unknown>>;
  create(
    body: ResponseCreateParams,
    options?: RequestOptions,
  ): Promise<Record<string, unknown> | Stream<Record<string, unknown>>> {
    if (body.stream)
      return this.transport.requestStream("POST", "/responses", jsonInit(body, options));
    return this.transport.request("POST", "/responses", jsonInit(body, options));
  }
}

class Messages {
  constructor(private readonly transport: Transport) {}

  /**
   * Anthropic Messages API. The gateway accepts a WowRouter bearer token and
   * translates non-Anthropic models. `anthropic-version` defaults to `2023-06-01`.
   */
  create(
    body: MessageCreateParams & { stream: true },
    options?: RequestOptions,
  ): Promise<Stream<Record<string, unknown>>>;
  create(
    body: MessageCreateParams & { stream?: false },
    options?: RequestOptions,
  ): Promise<Record<string, unknown>>;
  create(
    body: MessageCreateParams,
    options?: RequestOptions,
  ): Promise<Record<string, unknown> | Stream<Record<string, unknown>>> {
    const headers = {
      "anthropic-version": "2023-06-01",
      ...options?.headers,
    };
    const init = jsonInit(body, { ...options, headers });
    if (body.stream) return this.transport.requestStream("POST", "/messages", init);
    return this.transport.request("POST", "/messages", init);
  }
}

class Embeddings {
  constructor(private readonly transport: Transport) {}

  create(body: EmbeddingCreateParams, options?: RequestOptions): Promise<EmbeddingResponse> {
    return this.transport.request("POST", "/embeddings", jsonInit(body, options));
  }
}

class Rerank {
  constructor(private readonly transport: Transport) {}

  create(body: RerankCreateParams, options?: RequestOptions): Promise<Record<string, unknown>> {
    return this.transport.request("POST", "/rerank", jsonInit(body, options));
  }
}

class Moderations {
  constructor(private readonly transport: Transport) {}

  create(body: ModerationCreateParams, options?: RequestOptions): Promise<Record<string, unknown>> {
    return this.transport.request("POST", "/moderations", jsonInit(body, options));
  }
}

class Images {
  constructor(private readonly transport: Transport) {}

  generate(body: ImageGenerateParams, options?: RequestOptions): Promise<Record<string, unknown>> {
    return this.transport.request("POST", "/images/generations", jsonInit(body, options));
  }

  /** Multipart image edit. `image` is a Blob, bytes, or `{ data, filename }`. */
  edit(body: ImageEditParams, options?: RequestOptions): Promise<Record<string, unknown>> {
    const form = new FormData();
    form.append("model", body.model);
    form.append("prompt", body.prompt);
    appendFile(form, "image", body.image, "image.png");
    if (body.mask) appendFile(form, "mask", body.mask, "mask.png");
    if (body.n != null) form.append("n", String(body.n));
    if (body.size) form.append("size", body.size);
    if (body.response_format) form.append("response_format", body.response_format);
    if (body.user) form.append("user", body.user);
    for (const [key, value] of Object.entries(body.extra ?? {})) form.append(key, value);
    return this.transport.request("POST", "/images/edits", { ...options, body: form });
  }
}

class Audio {
  constructor(private readonly transport: Transport) {}

  /** Text to speech. Resolves to the raw audio bytes. */
  speech(body: SpeechCreateParams, options?: RequestOptions): Promise<Uint8Array> {
    return this.transport.requestBinary("POST", "/audio/speech", jsonInit(body, options));
  }

  transcriptions = {
    create: (body: TranscriptionCreateParams, options?: RequestOptions) =>
      this.transcribe("/audio/transcriptions", body, options),
  };

  translations = {
    create: (body: TranslationCreateParams, options?: RequestOptions) =>
      this.transcribe("/audio/translations", body, options),
  };

  private transcribe(
    path: string,
    body: TranscriptionCreateParams | TranslationCreateParams,
    options?: RequestOptions,
  ): Promise<Record<string, unknown>> {
    const form = new FormData();
    form.append("model", body.model);
    appendFile(form, "file", body.file, body.filename ?? "audio.mp3");
    if (body.prompt) form.append("prompt", body.prompt);
    if (body.response_format) form.append("response_format", body.response_format);
    if (body.temperature != null) form.append("temperature", String(body.temperature));
    if ("language" in body && body.language) form.append("language", body.language);
    for (const [key, value] of Object.entries(body.extra ?? {})) form.append(key, value);
    return this.transport.request("POST", path, { ...options, body: form });
  }
}

class Videos {
  constructor(private readonly transport: Transport) {}

  create(body: VideoCreateParams, options?: RequestOptions): Promise<VideoJob> {
    return this.transport.request("POST", "/videos", jsonInit(body, options));
  }

  retrieve(id: string, options?: RequestOptions): Promise<VideoJob> {
    return this.transport.request("GET", `/videos/${encodeURIComponent(id)}`, options);
  }

  /** Download the finished video bytes (`GET /videos/{id}/content`). */
  download(id: string, options?: RequestOptions): Promise<Uint8Array> {
    return this.transport.requestBinary(
      "GET",
      `/videos/${encodeURIComponent(id)}/content`,
      options,
    );
  }

  /**
   * Poll `GET /videos/{id}` until the job reaches a terminal status
   * (`completed`, `failed`, `cancelled`) or `timeoutMs` elapses.
   */
  async wait(id: string, options: VideoWaitOptions = {}): Promise<VideoJob> {
    const poll = options.pollIntervalMs ?? 2_000;
    const timeoutMs = options.timeoutMs ?? 600_000;
    const started = Date.now();
    while (true) {
      if (options.signal?.aborted) {
        throw new APIUserAbortError("Video wait aborted.");
      }
      const job = await this.retrieve(id, options);
      if (TERMINAL_VIDEO.has(String(job.status))) return job;
      if (Date.now() - started > timeoutMs) {
        throw new APITimeoutError(
          `Video ${id} was not ready after ${timeoutMs}ms (last status ${job.status}).`,
        );
      }
      await delay(poll, options.signal);
    }
  }
}

class Models {
  constructor(private readonly transport: Transport) {}

  /**
   * List models. `type` is forwarded as a query parameter and also applied
   * locally, because the public catalog endpoint currently returns every live
   * model regardless of the filter.
   */
  async list(params: ModelListParams = {}, options?: RequestOptions): Promise<ModelList> {
    const page = await this.transport.request<ModelList>("GET", "/models", {
      ...options,
      query: {
        type: params.type,
        modality: params.modality ?? params.type,
        limit: params.limit,
        offset: params.offset,
        after: params.after,
        ...options?.query,
      },
    });
    const type = params.type ?? params.modality;
    if (!type || !Array.isArray(page.data)) return page;
    const data = page.data.filter((model) => modelMatches(model, type));
    const meta = getMeta(page);
    const next: ModelList = { ...page, data };
    return meta
      ? (Object.defineProperty(next, "_meta", { value: meta, enumerable: false }) as ModelList)
      : next;
  }

  /** Look up one model id. The catalog is fetched and scanned when the API has no per-id route. */
  async retrieve(id: string, options?: RequestOptions): Promise<Model> {
    const page = await this.list({}, options);
    const found = page.data.find((model) => model.id === id);
    if (!found) {
      throw new NotFoundError(`Model not found: ${id}`, { status: 404, code: "model_not_found" });
    }
    const meta = getMeta(page);
    return meta
      ? (Object.defineProperty(found, "_meta", { value: meta, enumerable: false }) as Model)
      : found;
  }

  /**
   * Yield pages of models. If the server ignores `limit` and returns the whole
   * catalog, pages are sliced locally. If the server returns real pages, the
   * next page is requested with `offset`.
   */
  async *pages(
    params: ModelListParams & { pageSize?: number } = {},
    options?: RequestOptions,
  ): AsyncGenerator<ModelList> {
    const limit = params.pageSize ?? params.limit ?? 100;
    let offset = params.offset ?? 0;
    const seen = new Set<string>();
    while (true) {
      const page = await this.list({ ...params, limit, offset }, options);
      const data = page.data ?? [];
      if (data.length > limit) {
        for (let index = 0; index < data.length; index += limit) {
          yield {
            object: "list",
            data: data.slice(index, index + limit),
            has_more: index + limit < data.length,
          };
        }
        return;
      }
      const fresh = data.filter((model) => {
        if (!model.id || seen.has(model.id)) return false;
        seen.add(model.id);
        return true;
      });
      const hasMore = page.has_more === true || fresh.length === limit;
      yield { object: "list", data: fresh, has_more: hasMore && fresh.length > 0 };
      if (!hasMore || fresh.length === 0 || fresh.length < limit) return;
      offset += fresh.length;
    }
  }
}

class Generations {
  constructor(private readonly transport: Transport) {}

  /** `GET /generation?id=` — cost and tokens for a generation id. */
  retrieve(id: string, options?: RequestOptions): Promise<Generation> {
    return this.transport.request("GET", "/generation", {
      ...options,
      query: { id, ...options?.query },
    });
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (!signal) return;
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
