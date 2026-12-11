# wowrouter

Official Go SDK for the [WowRouter](https://wowrouter.org) hosted AI gateway.

```
go get github.com/foisalislambd/wowrouter-sdk/go@v0.1.0
```

The module path is `github.com/foisalislambd/wowrouter-sdk/go`. Releases are tagged `go/vX.Y.Z` so `go get` selects the matching version. The module uses only the standard library.

```go
package main

import (
    "context"
    "fmt"

    wowrouter "github.com/foisalislambd/wowrouter-sdk/go"
)

func main() {
    client := wowrouter.New() // WOWROUTER_API_KEY
    completion, err := client.Chat.Completions.Create(context.Background(), wowrouter.ChatRequest{
        Model: "wowrouter/wow-flash-free",
        Messages: []wowrouter.ChatMessage{{
            Role:    "user",
            Content: "Hello!",
        }},
        Tools: []any{map[string]any{
            "type": "function",
            "function": map[string]any{"name": "ping", "parameters": map[string]any{"type": "object"}},
        }},
        ResponseFormat: map[string]any{"type": "json_object"},
        Provider:       &wowrouter.ProviderPreferences{Order: []string{"openai"}},
        Models:         []string{"wowrouter/wow-flash-free"},
        Route:          "fallback",
    })
    if err != nil {
        panic(err)
    }
    fmt.Println(completion.Choices[0]["message"])
    fmt.Println(completion.Meta.RequestID, completion.Meta.Cost)
}
```

Streaming uses `CreateStream`, which returns a `*Stream`. `CollectChatText` concatenates chat deltas and stops at `data: [DONE]`.

```go
stream, err := client.Chat.Completions.CreateStream(ctx, wowrouter.ChatRequest{
    Model:    "auto/fast",
    Messages: []wowrouter.ChatMessage{{Role: "user", Content: "Write a haiku about routers."}},
})
text, err := wowrouter.CollectChatText(stream)
```

## Resources

| Call | Method |
| --- | --- |
| Chat | `Chat.Completions.Create`, `CreateStream` |
| Responses | `Responses.Create`, `CreateStream` |
| Anthropic messages | `Messages.Create` |
| Legacy completions | `Completions.Create` |
| Embeddings, rerank, moderations | `Embeddings.Create`, `Rerank.Create`, `Moderations.Create` |
| Images | `Images.Generate`, `Images.Edit` |
| Speech | `Audio.Speech` (returns `[]byte`) |
| Transcription / translation | `Audio.Transcriptions.Create`, `Audio.Translations.Create` |
| Video | `Videos.Create`, `Get`, `Wait`, `Download` |
| Models | `Models.List`, `Get`, `Pages` |
| Generation | `Generations.Get` |

Pass `context.Context` to every call. Cancel the context to abort. `WithTimeout` bounds non-streaming calls. `CallOptions` sets a per-call timeout, retry cap, headers, and `X-Request-Id`.

Map-shaped responses return `(map[string]any, ResponseMeta, error)`. Typed chat completions and video jobs carry `Meta`.

Retries use exponential backoff, honor `Retry-After`, and cover 408, 409, 429, and 5xx. Errors are `*AuthenticationError`, `*BadRequestError`, `*PermissionDeniedError`, `*InsufficientCreditsError`, `*NotFoundError`, `*RateLimitError`, `*InternalServerError`, `*APITimeoutError`, `*APIConnectionError`, and `*APIUserAbortError`. Use `errors.As`.

Options: `WithAPIKey`, `WithBaseURL`, `WithTimeout`, `WithMaxRetries`, `WithHeader`, `WithHTTPClient`, `WithInitialRetry`.

Examples: [examples/chat](examples/chat), [examples/stream](examples/stream), [examples/video](examples/video).

## Test

```bash
go test ./...
go vet ./...
golangci-lint run
```
