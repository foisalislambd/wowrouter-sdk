/** Metadata copied off every WowRouter HTTP response. */
export interface ResponseMeta {
  requestId: string | null;
  /** USD cost from `X-WowRouter-Cost`, when the gateway sends it. */
  cost: string | null;
  /** Generation id from `X-WowRouter-Generation-Id`. */
  generationId: string | null;
  rateLimit: {
    limitRequests: number | null;
    remainingRequests: number | null;
  };
  status: number;
  headers: Record<string, string>;
}

export interface APIErrorBody {
  message?: string;
  type?: string;
  code?: string;
  param?: string;
}

/** Base class for every error raised by the SDK. */
export class WowRouterError extends Error {
  readonly status: number | null;
  readonly code: string | null;
  readonly errorType: string | null;
  readonly requestId: string | null;
  readonly retryAfterMs: number | null;
  readonly body: unknown;

  constructor(
    message: string,
    options: {
      status?: number | null;
      code?: string | null;
      errorType?: string | null;
      requestId?: string | null;
      retryAfterMs?: number | null;
      body?: unknown;
    } = {},
  ) {
    super(message);
    this.name = new.target.name;
    this.status = options.status ?? null;
    this.code = options.code ?? null;
    this.errorType = options.errorType ?? null;
    this.requestId = options.requestId ?? null;
    this.retryAfterMs = options.retryAfterMs ?? null;
    this.body = options.body ?? null;
  }
}

/** 401, or a request made with no API key configured. */
export class AuthenticationError extends WowRouterError {}

/** 400, including `invalid_json`, `model_required`, and `model_type_mismatch`. */
export class BadRequestError extends WowRouterError {}

/** 403 `forbidden`. */
export class PermissionDeniedError extends WowRouterError {}

/** 402 `insufficient_credits`. */
export class InsufficientCreditsError extends WowRouterError {}

/** 404, including `model_not_found` and a model id missing from the catalog. */
export class NotFoundError extends WowRouterError {}

/** 429 `rate_limit_exceeded`. `retryAfterMs` is set when `Retry-After` is present. */
export class RateLimitError extends WowRouterError {}

/** 5xx, including `upstream_error` (502) and `no_provider_available` (503). */
export class InternalServerError extends WowRouterError {}

/** The request exceeded the configured timeout. */
export class APITimeoutError extends WowRouterError {}

/** The caller aborted the request with an AbortSignal. */
export class APIUserAbortError extends WowRouterError {}

/** DNS, connection, or other network failure before a response arrived. */
export class APIConnectionError extends WowRouterError {}

export function headersToObject(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

export function readMeta(status: number, headers: Headers): ResponseMeta {
  const limit = headers.get("x-ratelimit-limit-requests");
  const remaining = headers.get("x-ratelimit-remaining-requests");
  return {
    requestId: headers.get("x-request-id"),
    cost: headers.get("x-wowrouter-cost"),
    generationId: headers.get("x-wowrouter-generation-id"),
    rateLimit: {
      limitRequests: limit == null ? null : Number(limit),
      remainingRequests: remaining == null ? null : Number(remaining),
    },
    status,
    headers: headersToObject(headers),
  };
}

/** Attach non-enumerable response metadata. `JSON.stringify` leaves it out. */
export function attachMeta<T>(data: T, meta: ResponseMeta): T {
  if (data !== null && (typeof data === "object" || typeof data === "function")) {
    Object.defineProperty(data, "_meta", {
      value: meta,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  return data;
}

export function getMeta(value: unknown): ResponseMeta | undefined {
  if (value !== null && typeof value === "object" && "_meta" in value) {
    return (value as { _meta?: ResponseMeta })._meta;
  }
  return undefined;
}

export function parseRetryAfter(header: string | null): number | null {
  if (header == null || header === "") return null;
  const seconds = Number(header);
  if (!Number.isNaN(seconds)) return Math.max(0, seconds * 1000);
  const when = Date.parse(header);
  if (Number.isNaN(when)) return null;
  return Math.max(0, when - Date.now());
}

function errorMessage(
  status: number,
  payload: unknown,
): { message: string; code: string | null; errorType: string | null } {
  const record =
    payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  const nested =
    record?.error && typeof record.error === "object" ? (record.error as APIErrorBody) : null;
  const message =
    nested?.message ||
    (typeof record?.message === "string" ? record.message : "") ||
    `WowRouter request failed with status ${status}`;
  return {
    message,
    code: nested?.code ?? (typeof record?.code === "string" ? record.code : null),
    errorType: nested?.type ?? (typeof record?.type === "string" ? record.type : null),
  };
}

export function errorFromResponse(
  status: number,
  headers: Headers,
  payload: unknown,
): WowRouterError {
  const meta = readMeta(status, headers);
  const parsed = errorMessage(status, payload);
  const retryAfterMs = parseRetryAfter(headers.get("retry-after"));
  const options = {
    status,
    code: parsed.code,
    errorType: parsed.errorType,
    requestId: meta.requestId,
    retryAfterMs,
    body: payload,
  };
  const code = parsed.code ?? "";
  if (status === 401 || code === "invalid_api_key" || code === "missing_api_key") {
    return new AuthenticationError(parsed.message, options);
  }
  if (status === 402 || code === "insufficient_credits") {
    return new InsufficientCreditsError(parsed.message, options);
  }
  if (status === 403 || code === "forbidden") {
    return new PermissionDeniedError(parsed.message, options);
  }
  if (status === 404 || code === "model_not_found") {
    return new NotFoundError(parsed.message, options);
  }
  if (status === 429 || code === "rate_limit_exceeded") {
    return new RateLimitError(parsed.message, options);
  }
  if (status === 400 || status === 422) {
    return new BadRequestError(parsed.message, options);
  }
  if (status >= 500 || code === "upstream_error" || code === "no_provider_available") {
    return new InternalServerError(parsed.message, options);
  }
  return new WowRouterError(parsed.message, options);
}

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}
