# @wowrouter/sdk

Official TypeScript SDK for the [WowRouter](https://wowrouter.org) hosted AI gateway (`https://api.wowrouter.org/v1`).

The package is ESM and CJS, typed, and uses the global `fetch` implementation. It runs on Node.js 18+, Bun, Deno, browsers, and edge runtimes. It has no runtime dependencies.

```bash
npm install @wowrouter/sdk
```

The same build is published to GitHub Packages as `@foisalislambd/wowrouter-sdk`.

```ts
import { WowRouter, collectChatText, getMeta } from "@wowrouter/sdk";

const client = new WowRouter({
  // apiKey defaults to process.env.WOWROUTER_API_KEY where process exists
  // baseURL: "https://api.wowrouter.org/v1",
  timeout: 60_000,
  maxRetries: 2,
});

const completion = await client.chat.completions.create({
  model: "wowrouter/wow-flash-free",
  messages: [{ role: "user", content: "Hello!" }],
  tools: [
    {
      type: "function",
      function: {
        name: "get_weather",
        parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      },
    },
  ],
  tool_choice: "auto",
});
console.log(getMeta(completion)?.requestId, completion.choices[0].message.content);

const stream = await client.chat.completions.create({
  model: "auto/fast",
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: "Describe this image." },
        { type: "image_url", image_url: { url: "https://example.com/cat.png" } },
      ],
    },
  ],
  stream: true,
  stream_options: { include_usage: true },
  response_format: {
    type: "json_schema",
    json_schema: {
      name: "caption",
      strict: true,
      schema: { type: "object", properties: { caption: { type: "string" } }, required: ["caption"] },
    },
  },
  provider: { order: ["openai", "anthropic"], allow_fallbacks: true },
  models: ["wowrouter/wow-flash-free"],
  route: "fallback",
});
console.log(await collectChatText(stream));
```

## Resources

| Call | Method |
| --- | --- |
| Chat, including tools, JSON schema, vision, SSE | `client.chat.completions.create` |
| Legacy completions | `client.completions.create` |
| Responses API | `client.responses.create` |
| Anthropic-style messages | `client.messages.create` |
| Embeddings | `client.embeddings.create` |
| Rerank | `client.rerank.create` |
| Moderations | `client.moderations.create` |
| Image generation | `client.images.generate` |
| Image edit (multipart) | `client.images.edit` |
| Speech (bytes) | `client.audio.speech` |
| Transcription / translation | `client.audio.transcriptions.create`, `client.audio.translations.create` |
| Video job | `client.videos.create`, `retrieve`, `wait`, `download` |
| Models | `client.models.list({ type })`, `retrieve(id)`, `pages({ pageSize })` |
| Generation cost | `client.generations.retrieve(id)` |

JSON bodies are returned as parsed objects with a non-enumerable `_meta` (`requestId`, `cost`, `generationId`, rate-limit counters). `JSON.stringify` leaves `_meta` out. Binary calls return a `Uint8Array` with the same property.

Per-call options: `{ timeout, maxRetries, headers, signal, requestId }`.

Retries cover 408, 409, 429, and 5xx, plus timeouts and connection errors. `Retry-After` (delta-seconds or HTTP date) replaces the exponential delay. 400, 401, 402, 403, and 404 are not retried. Aborting the `AbortSignal` raises `APIUserAbortError`.

Typed errors: `AuthenticationError`, `BadRequestError`, `PermissionDeniedError`, `InsufficientCreditsError`, `NotFoundError`, `RateLimitError`, `InternalServerError`, `APITimeoutError`, `APIConnectionError`, `APIUserAbortError`.

Model ids such as `auto`, `auto/cheap`, `auto/fast`, `auto/coding`, `fallback/daily`, and the `:nitro` / `:floor` / `:free` suffixes are sent as the `model` string. `provider`, `models`, and `route` are passed through for routing.

Examples: [examples/chat.ts](examples/chat.ts), [examples/stream.ts](examples/stream.ts), [examples/video.ts](examples/video.ts).

## Build

```bash
npm ci
npm test
npm run lint
npm run typecheck
npm pack --dry-run
```

The version in `package.json` must match the repository root `VERSION.md`.
