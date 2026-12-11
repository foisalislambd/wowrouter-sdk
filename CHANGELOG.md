# Changelog

All notable changes to the WowRouter SDKs are documented here. The version number is the line in `VERSION.md` and applies to `@wowrouter/sdk`, `wowrouter` on PyPI, and the Go module tag `go/vX.Y.Z`.

## 0.1.0

First public release of the JavaScript, Python, and Go clients for `https://api.wowrouter.org/v1`.

- API key auth (`WOWROUTER_API_KEY` or an explicit key) and base URL override
- Chat completions with SSE streaming, tools, JSON schema output, and vision inputs
- Responses API, Anthropic-style messages, and legacy completions
- Embeddings, rerank, moderations, image generation and edits, speech, transcription, and translation
- Video job create, poll, wait, and download
- Model list, get, and pagination, with local modality filters
- Generation lookup (`GET /generation?id=`) plus request id, cost, and rate-limit headers
- Routing fields passed through: `provider`, `models`, `route`, and `auto` / suffix model ids
- Retries with exponential backoff and `Retry-After`, timeouts, abort, and typed errors
