// Create a video job, wait for it, and write the file.
//
//	WOWROUTER_API_KEY=sk-ar-v1-... go run ./examples/video
package main

import (
	"context"
	"fmt"
	"os"
	"time"

	wowrouter "github.com/foisalislambd/wowrouter-sdk/go"
)

func main() {
	client := wowrouter.New(wowrouter.WithTimeout(2 * time.Minute))
	job, err := client.Videos.Create(context.Background(), map[string]any{
		"model":   "wowrouter/wow-video",
		"prompt":  "Waves rolling onto a beach at sunset",
		"seconds": "4",
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	done, err := client.Videos.Wait(context.Background(), job.ID, 2*time.Second)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if done.Status != "completed" {
		fmt.Fprintf(os.Stderr, "video %s ended with status %s\n", job.ID, done.Status)
		os.Exit(1)
	}
	bytes, _, err := client.Videos.Download(context.Background(), job.ID)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := os.WriteFile("video.mp4", bytes, 0o644); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("wrote video.mp4 (%d bytes)\n", len(bytes))
}
