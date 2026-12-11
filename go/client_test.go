package wowrouter

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestChatAuthRoutingAndMeta(t *testing.T) {
	var body string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body = string(raw)
		if r.Header.Get("Authorization") != "Bearer sk-test" {
			t.Errorf("auth = %s", r.Header.Get("Authorization"))
		}
		if r.Header.Get("X-Client") != "override" {
			t.Errorf("client header = %s", r.Header.Get("X-Client"))
		}
		if r.Header.Get("X-Request-Id") != "req_client" {
			t.Errorf("request id = %s", r.Header.Get("X-Request-Id"))
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Request-Id", "req_test")
		w.Header().Set("X-WowRouter-Cost", "0.0012")
		w.Header().Set("X-WowRouter-Generation-Id", "gen_test")
		w.Header().Set("X-RateLimit-Limit-Requests", "60")
		_, _ = w.Write([]byte(`{"id":"chatcmpl_1","choices":[{"message":{"role":"assistant","content":"Hello"}}]}`))
	}))
	defer server.Close()

	allow := true
	client := New(
		WithAPIKey("sk-test"),
		WithBaseURL(server.URL+"/v1"),
		WithMaxRetries(0),
		WithHeader("X-Client", "unit"),
	)
	completion, err := client.Chat.Completions.Create(context.Background(), ChatRequest{
		Model: "auto/cheap",
		Messages: []ChatMessage{{
			Role: "user",
			Content: []any{
				map[string]any{"type": "text", "text": "What is this?"},
				map[string]any{"type": "image_url", "image_url": map[string]any{"url": "data:image/png;base64,aaaa"}},
			},
		}},
		Tools:          []any{map[string]any{"type": "function", "function": map[string]string{"name": "ping"}}},
		ResponseFormat: map[string]any{"type": "json_object"},
		Provider:       &ProviderPreferences{Order: []string{"anthropic", "openai"}, AllowFallbacks: &allow},
		Models:         []string{"wowrouter/wow-flash-free"},
		Route:          "fallback",
	}, CallOptions{RequestID: "req_client", Headers: http.Header{"X-Client": {"override"}}})
	if err != nil {
		t.Fatal(err)
	}
	if completion.Choices[0]["message"].(map[string]any)["content"] != "Hello" {
		t.Fatalf("content = %#v", completion.Choices[0])
	}
	if completion.Meta.RequestID != "req_test" || completion.Meta.Cost != "0.0012" || completion.Meta.GenerationID != "gen_test" {
		t.Fatalf("meta = %+v", completion.Meta)
	}
	if completion.Meta.LimitRequests != 60 {
		t.Fatalf("limit = %d", completion.Meta.LimitRequests)
	}
	for _, needle := range []string{`"model":"auto/cheap"`, `"order":["anthropic","openai"]`, `"image_url"`, `"wowrouter/wow-flash-free"`} {
		if !strings.Contains(body, needle) {
			t.Fatalf("body missing %s: %s", needle, body)
		}
	}
}

func TestStream(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("X-Request-Id", "req_stream")
		_, _ = io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n")
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
		_, _ = io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}\n\n")
		_, _ = io.WriteString(w, "data: [DONE]\n\n")
	}))
	defer server.Close()
	client := New(WithAPIKey("sk-test"), WithBaseURL(server.URL+"/v1"), WithMaxRetries(0))
	stream, err := client.Chat.Completions.CreateStream(context.Background(), ChatRequest{
		Model:    "m",
		Messages: []ChatMessage{{Role: "user", Content: "hi"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = stream.Close() }()
	text, err := CollectChatText(stream)
	if err != nil {
		t.Fatal(err)
	}
	if text != "Hello" {
		t.Fatalf("text = %q", text)
	}
	if stream.Meta.RequestID != "req_stream" {
		t.Fatalf("meta = %+v", stream.Meta)
	}
}

func TestErrorsAndRetry(t *testing.T) {
	cases := []struct {
		status int
		code   string
	}{
		{401, "invalid_api_key"},
		{402, "insufficient_credits"},
		{400, "model_required"},
		{404, "model_not_found"},
	}
	for _, tc := range cases {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("X-Request-Id", "req_test")
			w.WriteHeader(tc.status)
			_, _ = io.WriteString(w, `{"error":{"message":"nope","code":"`+tc.code+`"}}`)
		}))
		client := New(WithAPIKey("sk-test"), WithBaseURL(server.URL+"/v1"), WithMaxRetries(0))
		_, _, err := client.Embeddings.Create(context.Background(), map[string]any{"model": "m", "input": "hi"})
		if !matchError(err, tc.status) {
			t.Fatalf("status %d: got %T %v", tc.status, err, err)
		}
		server.Close()
	}

	var hits int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := atomic.AddInt32(&hits, 1)
		w.Header().Set("Content-Type", "application/json")
		if n == 1 {
			w.Header().Set("Retry-After", "0")
			w.WriteHeader(429)
			_, _ = io.WriteString(w, `{"error":{"message":"slow","code":"rate_limit_exceeded"}}`)
			return
		}
		_, _ = io.WriteString(w, `{"data":[{"index":0,"embedding":[0.1]}]}`)
	}))
	defer server.Close()
	client := New(WithAPIKey("sk-test"), WithBaseURL(server.URL+"/v1"), WithMaxRetries(2), WithInitialRetry(time.Millisecond))
	result, _, err := client.Embeddings.Create(context.Background(), map[string]any{"model": "embed", "input": "hello"})
	if err != nil {
		t.Fatal(err)
	}
	if result["data"].([]any)[0].(map[string]any)["embedding"].([]any)[0].(float64) != 0.1 {
		t.Fatalf("result = %#v", result)
	}

	limited := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Retry-After", "2")
		w.WriteHeader(429)
		_, _ = io.WriteString(w, `{"error":{"message":"slow","code":"rate_limit_exceeded"}}`)
	}))
	defer limited.Close()
	client = New(WithAPIKey("sk-test"), WithBaseURL(limited.URL+"/v1"), WithMaxRetries(0))
	_, err = client.Chat.Completions.Create(context.Background(), ChatRequest{Model: "m", Messages: []ChatMessage{}})
	var rate *RateLimitError
	if !errors.As(err, &rate) || rate.RetryAfter != 2*time.Second {
		t.Fatalf("rate error = %#v", err)
	}

	var ups int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&ups, 1)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Retry-After", "0")
		w.WriteHeader(502)
		_, _ = io.WriteString(w, `{"error":{"message":"upstream","code":"upstream_error"}}`)
	}))
	defer upstream.Close()
	client = New(WithAPIKey("sk-test"), WithBaseURL(upstream.URL+"/v1"), WithMaxRetries(2), WithInitialRetry(time.Millisecond))
	_, _, err = client.Responses.Create(context.Background(), map[string]any{"model": "m", "input": "hi"})
	var internal *InternalServerError
	if !errors.As(err, &internal) {
		t.Fatalf("got %T %v", err, err)
	}
	if ups != 3 {
		t.Fatalf("upstream hits = %d", ups)
	}
}

func TestEnvKeyMissingAndCancel(t *testing.T) {
	t.Setenv("WOWROUTER_API_KEY", "")
	client := New(WithBaseURL("http://127.0.0.1:9/v1"), WithMaxRetries(0))
	_, err := client.Models.List(context.Background(), ModelListParams{})
	var auth *AuthenticationError
	if !errors.As(err, &auth) {
		t.Fatalf("got %T %v", err, err)
	}

	t.Setenv("WOWROUTER_API_KEY", "sk-from-env")
	var authorization string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authorization = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"object":"list","data":[]}`)
	}))
	defer server.Close()
	client = New(WithBaseURL(server.URL + "/v1"))
	if _, err := client.Models.List(context.Background(), ModelListParams{}); err != nil {
		t.Fatal(err)
	}
	if authorization != "Bearer sk-from-env" {
		t.Fatalf("auth = %s", authorization)
	}

	hang := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(2 * time.Second)
	}))
	defer hang.Close()
	client = New(WithAPIKey("sk-test"), WithBaseURL(hang.URL+"/v1"), WithTimeout(50*time.Millisecond), WithMaxRetries(0))
	_, _, err = client.Generations.Get(context.Background(), "gen")
	var timeout *APITimeoutError
	if !errors.As(err, &timeout) {
		t.Fatalf("timeout got %T %v", err, err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	client = New(WithAPIKey("sk-test"), WithBaseURL(hang.URL+"/v1"), WithTimeout(0), WithMaxRetries(0))
	_, _, err = client.Generations.Get(ctx, "gen")
	var aborted *APIUserAbortError
	if !errors.As(err, &aborted) {
		t.Fatalf("abort got %T %v", err, err)
	}
}

func TestModelsVideoAudioAndMessages(t *testing.T) {
	var polls int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Request-Id", "req_test")
		switch {
		case strings.HasSuffix(r.URL.Path, "/generation"):
			if r.URL.Query().Get("id") != "gen_test" {
				t.Errorf("generation id = %s", r.URL.Query().Get("id"))
			}
			_, _ = io.WriteString(w, `{"id":"gen_test","total_cost":0.02}`)
		case strings.HasSuffix(r.URL.Path, "/models"):
			_, _ = io.WriteString(w, `{"object":"list","data":[{"id":"m-text","modality":"text"},{"id":"m-video","modality":"video"},{"id":"m-stt","modality":"stt"}]}`)
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/videos"):
			raw, _ := io.ReadAll(r.Body)
			if !strings.Contains(string(raw), `"seconds":"4"`) {
				t.Errorf("video body = %s", raw)
			}
			_, _ = io.WriteString(w, `{"id":"vid_1","status":"queued"}`)
		case strings.HasSuffix(r.URL.Path, "/content"):
			w.Header().Set("Content-Type", "video/mp4")
			w.Header().Set("X-Request-Id", "req_video")
			_, _ = io.WriteString(w, "mp4-bytes")
		case strings.Contains(r.URL.Path, "/videos/"):
			n := atomic.AddInt32(&polls, 1)
			status := "in_progress"
			if n >= 2 {
				status = "completed"
			}
			_, _ = io.WriteString(w, `{"id":"vid_1","status":"`+status+`"}`)
		case strings.HasSuffix(r.URL.Path, "/audio/speech"):
			w.Header().Set("Content-Type", "audio/mpeg")
			_, _ = io.WriteString(w, "audio")
		case strings.HasSuffix(r.URL.Path, "/audio/transcriptions"):
			raw, _ := io.ReadAll(r.Body)
			if !strings.Contains(string(raw), "hello.mp3") || !strings.Contains(string(raw), `name="model"`) {
				t.Errorf("multipart = %s", raw)
			}
			_, _ = io.WriteString(w, `{"text":"hello world"}`)
		case strings.HasSuffix(r.URL.Path, "/messages"):
			if r.Header.Get("Anthropic-Version") != "2023-06-01" {
				t.Errorf("anthropic version = %s", r.Header.Get("Anthropic-Version"))
			}
			_, _ = io.WriteString(w, `{"type":"message","content":[]}`)
		case strings.HasSuffix(r.URL.Path, "/images/generations"):
			_, _ = io.WriteString(w, `{"data":[{"url":"https://example.test/cat.png"}]}`)
		case strings.HasSuffix(r.URL.Path, "/images/edits"):
			raw, _ := io.ReadAll(r.Body)
			if !strings.Contains(string(raw), "image.png") {
				t.Errorf("edit body = %s", raw)
			}
			_, _ = io.WriteString(w, `{"data":[]}`)
		case strings.HasSuffix(r.URL.Path, "/rerank"):
			_, _ = io.WriteString(w, `{"results":[{"index":1}]}`)
		case strings.HasSuffix(r.URL.Path, "/completions"):
			_, _ = io.WriteString(w, `{"choices":[{"text":"Once"}]}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	client := New(WithAPIKey("sk-test"), WithBaseURL(server.URL+"/v1"), WithMaxRetries(0))
	ctx := context.Background()
	text, err := client.Models.List(ctx, ModelListParams{Type: "text"})
	if err != nil {
		t.Fatal(err)
	}
	if len(text.Data) != 1 || text.Data[0].ID != "m-text" {
		t.Fatalf("text models = %+v", text.Data)
	}
	found, _, err := client.Models.Get(ctx, "m-video")
	if err != nil || found.Modality != "video" {
		t.Fatalf("found = %+v err=%v", found, err)
	}
	if _, _, err := client.Models.Get(ctx, "missing"); !errors.As(err, new(*NotFoundError)) {
		t.Fatalf("missing model err = %v", err)
	}
	pages, err := client.Models.Pages(ctx, 2, ModelListParams{})
	if err != nil {
		t.Fatal(err)
	}
	if len(pages) != 2 || pages[0].Data[0].ID != "m-text" || pages[1].Data[0].ID != "m-stt" {
		t.Fatalf("pages = %+v", pages)
	}
	generation, _, err := client.Generations.Get(ctx, "gen_test")
	if err != nil || generation["total_cost"].(float64) != 0.02 {
		t.Fatalf("generation = %#v %v", generation, err)
	}
	job, err := client.Videos.Create(ctx, map[string]any{"model": "wowrouter/wow-video", "prompt": "waves", "seconds": "4"})
	if err != nil {
		t.Fatal(err)
	}
	done, err := client.Videos.Wait(ctx, job.ID, 5*time.Millisecond)
	if err != nil || done.Status != "completed" {
		t.Fatalf("job = %+v %v", done, err)
	}
	file, meta, err := client.Videos.Download(ctx, job.ID)
	if err != nil || string(file) != "mp4-bytes" || meta.RequestID != "req_video" {
		t.Fatalf("download = %q %+v %v", file, meta, err)
	}
	speech, _, err := client.Audio.Speech(ctx, map[string]any{"model": "tts", "input": "Hello", "voice": "alloy"})
	if err != nil || string(speech) != "audio" {
		t.Fatalf("speech = %q %v", speech, err)
	}
	transcript, _, err := client.Audio.Transcriptions.Create(ctx, "stt", ImageFile{Filename: "hello.mp3", Data: []byte("fake")}, map[string]string{"language": "en"})
	if err != nil || transcript["text"] != "hello world" {
		t.Fatalf("transcript = %#v %v", transcript, err)
	}
	message, _, err := client.Messages.Create(ctx, map[string]any{"model": "m", "max_tokens": 16, "messages": []any{map[string]string{"role": "user", "content": "Hi"}}})
	if err != nil || message["type"] != "message" {
		t.Fatalf("message = %#v %v", message, err)
	}
	image, _, err := client.Images.Generate(ctx, map[string]any{"model": "img", "prompt": "a cat"})
	if err != nil {
		t.Fatal(err)
	}
	if image["data"].([]any)[0].(map[string]any)["url"] != "https://example.test/cat.png" {
		t.Fatalf("image = %#v", image)
	}
	if _, _, err := client.Images.Edit(ctx, "img", "blue", ImageFile{Data: []byte{1, 2, 3}}, nil, nil); err != nil {
		t.Fatal(err)
	}
	rerank, _, err := client.Rerank.Create(ctx, map[string]any{"model": "rerank", "query": "q", "documents": []string{"a", "b"}})
	if err != nil || rerank["results"].([]any)[0].(map[string]any)["index"].(float64) != 1 {
		t.Fatalf("rerank = %#v %v", rerank, err)
	}
	completion, _, err := client.Completions.Create(ctx, map[string]any{"model": "legacy", "prompt": "Once"})
	if err != nil || completion["choices"].([]any)[0].(map[string]any)["text"] != "Once" {
		t.Fatalf("completion = %#v %v", completion, err)
	}
}

func matchError(err error, status int) bool {
	switch status {
	case 401:
		var target *AuthenticationError
		return errors.As(err, &target)
	case 402:
		var target *InsufficientCreditsError
		return errors.As(err, &target)
	case 400:
		var target *BadRequestError
		return errors.As(err, &target)
	case 404:
		var target *NotFoundError
		return errors.As(err, &target)
	default:
		return false
	}
}

func TestErrorsAsTargetMustBePointer(t *testing.T) {
	// errors.As requires a pointer to the typed error. Keep a compile-time use
	// of the permission error so the type stays part of the public surface.
	var err error = &PermissionDeniedError{&APIError{Message: "no", Status: 403, Code: "forbidden"}}
	var target *PermissionDeniedError
	if !errors.As(err, &target) || target.Code != "forbidden" {
		t.Fatal(err)
	}
}
