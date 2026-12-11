import type { UploadSource } from "./uploads.js";

export interface ProviderPreferences {
  /** Provider slugs to try first, in order. */
  order?: string[];
  allow_fallbacks?: boolean;
  only?: string[];
  ignore?: string[];
  sort?: "price" | "throughput" | "latency" | string;
  quantizations?: string[];
  data_collection?: "allow" | "deny" | string;
  require_parameters?: boolean;
}

/** Routing fields forwarded on the JSON body. The gateway applies what it understands. */
export interface RoutingFields {
  /**
   * Provider order, fallbacks, and sort. Serialized as OpenRouter-style `provider`.
   * Model-id suffixes (`:nitro`, `:floor`, `:free`) and `auto` / `auto/cheap` /
   * `auto/fast` / `auto/coding` / `fallback/<name>` are passed through `model`.
   */
  provider?: ProviderPreferences;
  /** Fallback model ids, tried in order when the primary model cannot be served. */
  models?: string[];
  route?: "fallback" | "sort" | string;
}

export interface TextContentPart {
  type: "text";
  text: string;
}

export interface ImageContentPart {
  type: "image_url";
  image_url: { url: string; detail?: "auto" | "low" | "high" };
}

export interface ContentPart {
  type: string;
  text?: string;
  image_url?: { url: string; detail?: string };
  [key: string]: unknown;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: string;
  content?: string | Array<TextContentPart | ImageContentPart | ContentPart> | null;
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface Tool {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
    strict?: boolean;
  };
}

export interface JsonSchemaFormat {
  type: "json_schema";
  json_schema: {
    name: string;
    description?: string;
    schema: Record<string, unknown>;
    strict?: boolean;
  };
}

export interface ResponseFormat {
  type: "text" | "json_object" | "json_schema" | string;
  json_schema?: JsonSchemaFormat["json_schema"];
}

export interface ChatCompletionCreateParams extends RoutingFields {
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  stream_options?: { include_usage?: boolean };
  tools?: Tool[];
  tool_choice?:
    | "none"
    | "auto"
    | "required"
    | { type: "function"; function: { name: string } }
    | string;
  response_format?: ResponseFormat;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
  n?: number;
  stop?: string | string[];
  presence_penalty?: number;
  frequency_penalty?: number;
  user?: string;
  seed?: number;
  [key: string]: unknown;
}

export interface ChatCompletionChunk {
  id?: string;
  object?: string;
  model?: string;
  choices?: Array<{
    index?: number;
    delta?: { role?: string; content?: string | null; tool_calls?: ToolCall[] };
    finish_reason?: string | null;
  }>;
  usage?: Usage;
  [key: string]: unknown;
}

export interface ChatCompletion {
  id?: string;
  object?: string;
  model?: string;
  choices: Array<{
    index?: number;
    message: {
      role: string;
      content: string | null;
      tool_calls?: ToolCall[];
    };
    finish_reason?: string | null;
  }>;
  usage?: Usage;
  [key: string]: unknown;
}

export interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  [key: string]: unknown;
}

export interface CompletionCreateParams extends RoutingFields {
  model: string;
  prompt: string | string[];
  stream?: boolean;
  max_tokens?: number;
  temperature?: number;
  [key: string]: unknown;
}

export interface ResponseCreateParams extends RoutingFields {
  model: string;
  input: string | Array<Record<string, unknown>> | ChatMessage[];
  stream?: boolean;
  instructions?: string;
  tools?: Tool[];
  temperature?: number;
  max_output_tokens?: number;
  [key: string]: unknown;
}

export interface MessageCreateParams extends RoutingFields {
  model: string;
  max_tokens: number;
  messages: Array<{ role: "user" | "assistant" | string; content: unknown }>;
  system?: string | Array<Record<string, unknown>>;
  tools?: Array<Record<string, unknown>>;
  stream?: boolean;
  temperature?: number;
  [key: string]: unknown;
}

export interface EmbeddingCreateParams extends RoutingFields {
  model: string;
  input: string | string[] | number[] | number[][];
  dimensions?: number;
  encoding_format?: "float" | "base64" | string;
  user?: string;
  [key: string]: unknown;
}

export interface EmbeddingResponse {
  object?: string;
  data: Array<{ object?: string; index: number; embedding: number[] }>;
  model?: string;
  usage?: Usage;
  [key: string]: unknown;
}

export interface RerankCreateParams extends RoutingFields {
  model: string;
  query: string;
  documents: string[] | Array<Record<string, unknown>>;
  top_n?: number;
  [key: string]: unknown;
}

export interface ModerationCreateParams {
  input: string | string[];
  model?: string;
  [key: string]: unknown;
}

export interface ImageGenerateParams extends RoutingFields {
  model: string;
  prompt: string;
  n?: number;
  size?: string;
  response_format?: "url" | "b64_json" | string;
  quality?: string;
  style?: string;
  user?: string;
  [key: string]: unknown;
}

export interface ImageEditParams {
  model: string;
  image: UploadSource;
  prompt: string;
  mask?: UploadSource;
  n?: number;
  size?: string;
  response_format?: "url" | "b64_json" | string;
  user?: string;
  extra?: Record<string, string>;
}

export interface SpeechCreateParams extends RoutingFields {
  model: string;
  input: string;
  voice: string;
  response_format?: "mp3" | "opus" | "aac" | "flac" | "wav" | "pcm" | string;
  speed?: number;
  [key: string]: unknown;
}

export interface TranscriptionCreateParams {
  model: string;
  file: UploadSource;
  filename?: string;
  language?: string;
  prompt?: string;
  response_format?: string;
  temperature?: number;
  extra?: Record<string, string>;
}

export interface TranslationCreateParams {
  model: string;
  file: UploadSource;
  filename?: string;
  prompt?: string;
  response_format?: string;
  temperature?: number;
  extra?: Record<string, string>;
}

export interface VideoCreateParams extends RoutingFields {
  model: string;
  prompt: string;
  seconds?: string | number;
  size?: string;
  input_reference?: string;
  [key: string]: unknown;
}

export interface VideoJob {
  id: string;
  object?: string;
  status: string;
  model?: string;
  progress?: number;
  error?: { message?: string; code?: string } | string | null;
  [key: string]: unknown;
}

export interface ModelPricing {
  prompt?: string;
  completion?: string;
  unit?: string;
  is_free?: boolean;
  discount?: boolean;
  [key: string]: unknown;
}

export interface Model {
  id: string;
  object?: string;
  name?: string;
  description?: string;
  owned_by?: string;
  created?: number;
  context_length?: number;
  max_output?: number;
  modality?: string;
  type?: string;
  pricing?: ModelPricing;
  [key: string]: unknown;
}

export interface ModelList {
  object?: string;
  data: Model[];
  has_more?: boolean;
  [key: string]: unknown;
}

export interface ModelListParams {
  /** Modality or model type, for example `text`, `image`, `video`, `stt`, `embeddings`. */
  type?: string;
  modality?: string;
  limit?: number;
  offset?: number;
  after?: string;
}

export interface Generation {
  id?: string;
  model?: string;
  tokens_prompt?: number;
  tokens_completion?: number;
  total_cost?: number;
  [key: string]: unknown;
}

export interface RequestOptions {
  /** Per-request timeout in milliseconds. */
  timeout?: number;
  maxRetries?: number;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Sent as `X-Request-Id` when you want to supply the id yourself. */
  requestId?: string;
  query?: Record<string, string | number | boolean | null | undefined>;
}
