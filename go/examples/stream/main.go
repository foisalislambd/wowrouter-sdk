// Streaming chat completion.
//
//	WOWROUTER_API_KEY=sk-ar-v1-... go run ./examples/stream
package main

import (
	"context"
	"fmt"
	"os"

	wowrouter "github.com/foisalislambd/wowrouter-sdk/go"
)

func main() {
	client := wowrouter.New()
	stream, err := client.Chat.Completions.CreateStream(context.Background(), wowrouter.ChatRequest{
		Model:         "wowrouter/wow-flash-free",
		Messages:      []wowrouter.ChatMessage{{Role: "user", Content: "Write a haiku about routers."}},
		StreamOptions: map[string]any{"include_usage": true},
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer stream.Close()
	text, err := wowrouter.CollectChatText(stream)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println(text)
	fmt.Fprintln(os.Stderr, "generation", stream.Meta.GenerationID)
}
