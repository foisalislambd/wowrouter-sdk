// Chat completion with tool definitions, JSON output, and provider routing.
//
//	WOWROUTER_API_KEY=sk-ar-v1-... go run ./examples/chat
package main

import (
	"context"
	"fmt"
	"os"

	wowrouter "github.com/foisalislambd/wowrouter-sdk/go"
)

func main() {
	client := wowrouter.New()
	allow := true
	completion, err := client.Chat.Completions.Create(context.Background(), wowrouter.ChatRequest{
		Model: "wowrouter/wow-flash-free",
		Messages: []wowrouter.ChatMessage{{
			Role:    "user",
			Content: "Say hello in one sentence.",
		}},
		ResponseFormat: map[string]any{"type": "json_object"},
		Provider:       &wowrouter.ProviderPreferences{Order: []string{"openai"}, AllowFallbacks: &allow},
		Models:         []string{"wowrouter/wow-flash-free"},
		Route:          "fallback",
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println(completion.Choices[0]["message"])
	fmt.Println("request", completion.Meta.RequestID, "cost", completion.Meta.Cost)
}
