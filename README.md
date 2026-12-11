# WowRouter SDK

Official clients for the [WowRouter](https://wowrouter.org) hosted AI gateway.

WowRouter speaks the [OpenAI HTTP API](https://wowrouter.org/docs). Point any of these libraries at `https://api.wowrouter.org/v1` with a WowRouter API key (`Authorization: Bearer`, or the `WOWROUTER_API_KEY` environment variable). The same key also calls the Anthropic-style Messages API, embeddings, rerank, images, audio, video jobs, moderations, and the model catalog.

| Package | Install | Import |
| --- | --- | --- |
| JavaScript / TypeScript | `npm install @wowrouter/sdk` | `import { WowRouter } from "@wowrouter/sdk"` |
| Python | `pip install wowrouter` | `from wowrouter import WowRouter, AsyncWowRouter` |
| Go | `go get github.com/foisalislambd/wowrouter-sdk/go@v0.1.0` | `wowrouter.New()` |

The version of every package is the single line in [VERSION.md](VERSION.md). See [RELEASING.md](RELEASING.md) for how publish works.

## JavaScript

Requires Node.js 18 or newer. The package is fetch-based ESM and CJS, so the same import works in Bun, Deno, browsers, and edge runtimes. Do not ship an API key in browser code; send traffic through your own backend.

```bash
npm install @wowrouter/sdk
```

```ts
import { WowRouter } from "@wowrouter/sdk";

const client = new WowRouter(); // reads WOWROUTER_API_KEY
const completion = await client.chat.completions.create({
  model: "wowrouter/wow-flash-free",
  messages: [{ role: "user", content: "Hello!" }],
});
console.log(completion.choices[0].message.content);
```

GitHub Packages publishes the same build as `@foisalislambd/wowrouter-sdk`.

## Python

Requires Python 3.9 or newer.

```bash
pip install wowrouter
```

```python
from wowrouter import WowRouter

client = WowRouter()  # reads WOWROUTER_API_KEY
completion = client.chat.completions.create(
    model="wowrouter/wow-flash-free",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(completion.choices[0]["message"]["content"])
```

`AsyncWowRouter` has the same resources with `async` methods.

## Go

```bash
go get github.com/foisalislambd/wowrouter-sdk/go@v0.1.0
```

```go
client := wowrouter.New() // reads WOWROUTER_API_KEY
completion, err := client.Chat.Completions.Create(ctx, wowrouter.ChatRequest{
    Model:    "wowrouter/wow-flash-free",
    Messages: []wowrouter.ChatMessage{{Role: "user", Content: "Hello!"}},
})
```

Module tags look like `go/v0.1.0`. Release tags look like `v0.1.0`.

## What the clients call

| Method | Path | Client |
| --- | --- | --- |
| POST | `/chat/completions` | `chat.completions.create` (set `stream: true`, or `CreateStream` in Go) |
| POST | `/responses` | `responses.create` |
| POST | `/messages` | `messages.create` (sends `anthropic-version: 2023-06-01`) |
| POST | `/completions` | `completions.create` |
| POST | `/embeddings` | `embeddings.create` |
| POST | `/rerank` | `rerank.create` |
| POST | `/moderations` | `moderations.create` |
| POST | `/images/generations` | `images.generate` |
| POST | `/images/edits` | `images.edit` (multipart) |
| POST | `/audio/speech` | `audio.speech` (raw audio bytes) |
| POST | `/audio/transcriptions` | `audio.transcriptions.create` |
| POST | `/audio/translations` | `audio.translations.create` |
| POST | `/videos` | `videos.create` |
| GET | `/videos/{id}` | `videos.retrieve` / `videos.wait` |
| GET | `/videos/{id}/content` | `videos.download` |
| GET | `/models` | `models.list`, `models.retrieve`, `models.pages` |
| GET | `/generation?id=` | `generations.retrieve` |

Request and response bodies follow the OpenAI shape documented at [wowrouter.org/docs](https://wowrouter.org/docs). Each response exposes the gateway's `X-Request-Id`, `X-WowRouter-Cost`, and `X-WowRouter-Generation-Id` headers (`_meta` in JS and Python, `Meta` in Go).

### Routing

These fields are sent through on the JSON body:

- `model`: a catalog id, a suffix the gateway documents (`:nitro`, `:floor`, `:free`), `auto`, `auto/cheap`, `auto/fast`, `auto/coding`, or `fallback/<name>`
- `provider`: `{ order, allow_fallbacks, only, ignore, sort, quantizations }`
- `models`: fallback model ids
- `route`: `"fallback"` or `"sort"`

The hosted gateway picks the cheapest healthy route for the model you asked for, then any fallback models an administrator configured. A suffix or `provider` object is forwarded so the gateway can apply it when that option is enabled. The router does not silently swap your request for a smaller variant.

### Errors

| Status | Code | SDK error |
| --- | --- | --- |
| 400 | `invalid_json`, `model_required`, `model_type_mismatch` | bad request |
| 401 | `invalid_api_key`, `missing_api_key` | authentication |
| 402 | `insufficient_credits` | insufficient credits |
| 403 | `forbidden` | permission denied |
| 404 | `model_not_found` | not found |
| 429 | `rate_limit_exceeded` | rate limit (`Retry-After` is honored) |
| 502 | `upstream_error` | internal server (retried) |
| 503 | `no_provider_available` | internal server (retried) |

Retries use exponential backoff and stop on auth, credit, and bad-request failures. Pass a timeout, extra headers, an idempotent request id, and an abort signal (JS `AbortSignal`, Python `close()` / task cancellation, Go `context`).

Credit balance and API key management live on the WowRouter dashboard. Per-request cost is on the response headers and `GET /generation?id=`. The public API does not currently expose a separate credits or key-info route; those methods are omitted until the docs list them.

`GET /models` today returns the live catalog in one payload and ignores a `type` query. The SDKs still send `type` and filter on `modality` locally (`text`, `video`, `stt`, and the other types listed on the models page). `pages` walks that filtered list.

## Development

```bash
node scripts/check-version.mjs
cd js && npm ci && npm test && npm run lint && npm run typecheck
cd python && pip install -e ".[dev]" && ruff check . && ruff format --check . && pytest && python -m build
cd go && go test ./... && go vet ./...
```

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), and [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
