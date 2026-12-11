package wowrouter

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// ProviderPreferences is forwarded as the OpenRouter-style `provider` object.
type ProviderPreferences struct {
	Order             []string `json:"order,omitempty"`
	AllowFallbacks    *bool    `json:"allow_fallbacks,omitempty"`
	Only              []string `json:"only,omitempty"`
	Ignore            []string `json:"ignore,omitempty"`
	Sort              string   `json:"sort,omitempty"`
	Quantizations     []string `json:"quantizations,omitempty"`
	DataCollection    string   `json:"data_collection,omitempty"`
	RequireParameters *bool    `json:"require_parameters,omitempty"`
}

// ChatMessage is one turn in a chat completion.
type ChatMessage struct {
	Role       string `json:"role"`
	Content    any    `json:"content,omitempty"`
	Name       string `json:"name,omitempty"`
	ToolCalls  []any  `json:"tool_calls,omitempty"`
	ToolCallID string `json:"tool_call_id,omitempty"`
}

// ChatRequest is a POST /chat/completions body. Extra keys are merged in.
type ChatRequest struct {
	Model               string               `json:"model"`
	Messages            []ChatMessage        `json:"messages"`
	Stream              bool                 `json:"stream,omitempty"`
	Tools               []any                `json:"tools,omitempty"`
	ToolChoice          any                  `json:"tool_choice,omitempty"`
	ResponseFormat      any                  `json:"response_format,omitempty"`
	Provider            *ProviderPreferences `json:"provider,omitempty"`
	Models              []string             `json:"models,omitempty"`
	Route               string               `json:"route,omitempty"`
	Temperature         *float64             `json:"temperature,omitempty"`
	MaxTokens           *int                 `json:"max_tokens,omitempty"`
	MaxCompletionTokens *int                 `json:"max_completion_tokens,omitempty"`
	StreamOptions       map[string]any       `json:"stream_options,omitempty"`
	User                string               `json:"user,omitempty"`
	Extra               map[string]any       `json:"-"`
}

// ChatCompletion is a non-streaming chat response.
type ChatCompletion struct {
	ID      string           `json:"id,omitempty"`
	Object  string           `json:"object,omitempty"`
	Model   string           `json:"model,omitempty"`
	Choices []map[string]any `json:"choices"`
	Usage   map[string]any   `json:"usage,omitempty"`
	Meta    ResponseMeta     `json:"-"`
}

func (c *ChatCompletion) setMeta(meta ResponseMeta) { c.Meta = meta }

// CallOptions overrides timeouts, retries, and headers for one call.
type CallOptions struct {
	Timeout    time.Duration
	MaxRetries *int
	Headers    http.Header
	RequestID  string
}

func (o CallOptions) params(method, path string) requestParams {
	return requestParams{
		method:     method,
		path:       path,
		headers:    o.Headers,
		requestID:  o.RequestID,
		timeout:    o.Timeout,
		maxRetries: o.MaxRetries,
	}
}

// ChatAPI groups chat resources.
type ChatAPI struct {
	Completions *ChatCompletions
}

// ChatCompletions calls POST /chat/completions.
type ChatCompletions struct{ client *Client }

// Create runs a non-streaming chat completion.
func (s *ChatCompletions) Create(ctx context.Context, req ChatRequest, opts ...CallOptions) (*ChatCompletion, error) {
	req.Stream = false
	body, err := marshalExtra(req, req.Extra)
	if err != nil {
		return nil, err
	}
	params := callParams(opts, "POST", "/chat/completions")
	params.body = body
	params.contentType = "application/json"
	var out ChatCompletion
	meta, err := s.client.doJSON(ctx, params, nil, &out)
	if err != nil {
		return nil, err
	}
	out.Meta = meta
	return &out, nil
}

// CreateStream runs a streaming chat completion. Close the stream when finished.
func (s *ChatCompletions) CreateStream(ctx context.Context, req ChatRequest, opts ...CallOptions) (*Stream, error) {
	req.Stream = true
	body, err := marshalExtra(req, req.Extra)
	if err != nil {
		return nil, err
	}
	params := callParams(opts, "POST", "/chat/completions")
	params.body = body
	params.contentType = "application/json"
	return s.client.doStream(ctx, params, nil)
}

// Completions calls the legacy POST /completions endpoint.
type Completions struct{ client *Client }

// Create sends a legacy text completion. Set stream via CreateStream.
func (s *Completions) Create(ctx context.Context, body map[string]any, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	return s.client.postMap(ctx, "/completions", body, opts...)
}

// Responses calls POST /responses.
type Responses struct{ client *Client }

// Create sends a Responses API request.
func (s *Responses) Create(ctx context.Context, body map[string]any, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	return s.client.postMap(ctx, "/responses", body, opts...)
}

// CreateStream streams a Responses API request.
func (s *Responses) CreateStream(ctx context.Context, body map[string]any, opts ...CallOptions) (*Stream, error) {
	body["stream"] = true
	params := callParams(opts, "POST", "/responses")
	return s.client.doStream(ctx, params, body)
}

// Messages calls POST /messages (Anthropic shape).
type Messages struct{ client *Client }

// Create sends an Anthropic-style message. anthropic-version defaults to 2023-06-01.
func (s *Messages) Create(ctx context.Context, body map[string]any, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	opt := firstOpt(opts)
	if opt.Headers == nil {
		opt.Headers = make(http.Header)
	}
	if opt.Headers.Get("anthropic-version") == "" {
		opt.Headers.Set("anthropic-version", "2023-06-01")
	}
	return s.client.postMap(ctx, "/messages", body, opt)
}

// Embeddings calls POST /embeddings.
type Embeddings struct{ client *Client }

// Create embeds text.
func (s *Embeddings) Create(ctx context.Context, body map[string]any, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	return s.client.postMap(ctx, "/embeddings", body, opts...)
}

// Rerank calls POST /rerank.
type Rerank struct{ client *Client }

// Create ranks documents for a query.
func (s *Rerank) Create(ctx context.Context, body map[string]any, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	return s.client.postMap(ctx, "/rerank", body, opts...)
}

// Moderations calls POST /moderations.
type Moderations struct{ client *Client }

// Create classifies content.
func (s *Moderations) Create(ctx context.Context, body map[string]any, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	return s.client.postMap(ctx, "/moderations", body, opts...)
}

// Images generates and edits images.
type Images struct{ client *Client }

// Generate calls POST /images/generations.
func (s *Images) Generate(ctx context.Context, body map[string]any, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	return s.client.postMap(ctx, "/images/generations", body, opts...)
}

// ImageFile is one part of a multipart upload.
type ImageFile struct {
	Filename string
	Data     []byte
}

// Edit calls POST /images/edits.
func (s *Images) Edit(ctx context.Context, model, prompt string, image ImageFile, mask *ImageFile, fields map[string]string, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	if image.Filename == "" {
		image.Filename = "image.png"
	}
	body, contentType, err := multipartBody(map[string]string{"model": model, "prompt": prompt}, fields, map[string]ImageFile{"image": image}, mask)
	if err != nil {
		return nil, ResponseMeta{}, err
	}
	params := callParams(opts, "POST", "/images/edits")
	params.body = body
	params.contentType = contentType
	return s.client.readMap(ctx, params)
}

// Audio covers speech, transcriptions, and translations.
type Audio struct {
	client         *Client
	Transcriptions *Transcriptions
	Translations   *Transcriptions
}

// Speech calls POST /audio/speech and returns the audio bytes.
func (s *Audio) Speech(ctx context.Context, body map[string]any, opts ...CallOptions) ([]byte, ResponseMeta, error) {
	params := callParams(opts, "POST", "/audio/speech")
	return s.client.doBytes(ctx, params, body)
}

// Transcriptions uploads audio for transcription or translation.
type Transcriptions struct {
	client *Client
	path   string
}

// Create uploads a file to the transcription or translation endpoint.
func (s *Transcriptions) Create(ctx context.Context, model string, file ImageFile, fields map[string]string, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	if file.Filename == "" {
		file.Filename = "audio.mp3"
	}
	extra := map[string]string{"model": model}
	for key, value := range fields {
		extra[key] = value
	}
	body, contentType, err := multipartBody(extra, nil, map[string]ImageFile{"file": file}, nil)
	if err != nil {
		return nil, ResponseMeta{}, err
	}
	params := callParams(opts, "POST", s.path)
	params.body = body
	params.contentType = contentType
	return s.client.readMap(ctx, params)
}

// VideoJob is a video generation job.
type VideoJob struct {
	ID     string         `json:"id"`
	Object string         `json:"object,omitempty"`
	Status string         `json:"status"`
	Model  string         `json:"model,omitempty"`
	Error  any            `json:"error,omitempty"`
	Meta   ResponseMeta   `json:"-"`
	Raw    map[string]any `json:"-"`
}

func (j *VideoJob) setMeta(meta ResponseMeta) { j.Meta = meta }

// Videos creates, polls, and downloads video jobs.
type Videos struct{ client *Client }

// Create starts a video job.
func (s *Videos) Create(ctx context.Context, body map[string]any, opts ...CallOptions) (*VideoJob, error) {
	params := callParams(opts, "POST", "/videos")
	var job VideoJob
	meta, err := s.client.doJSON(ctx, params, body, &job)
	if err != nil {
		return nil, err
	}
	job.Meta = meta
	return &job, nil
}

// Get polls GET /videos/{id}.
func (s *Videos) Get(ctx context.Context, id string, opts ...CallOptions) (*VideoJob, error) {
	params := callParams(opts, "GET", "/videos/"+url.PathEscape(id))
	var job VideoJob
	meta, err := s.client.doJSON(ctx, params, nil, &job)
	if err != nil {
		return nil, err
	}
	job.Meta = meta
	return &job, nil
}

// Download fetches GET /videos/{id}/content.
func (s *Videos) Download(ctx context.Context, id string, opts ...CallOptions) ([]byte, ResponseMeta, error) {
	params := callParams(opts, "GET", "/videos/"+url.PathEscape(id)+"/content")
	return s.client.doBytes(ctx, params, nil)
}

// Wait polls until the job reaches a terminal status or the context ends.
func (s *Videos) Wait(ctx context.Context, id string, poll time.Duration, opts ...CallOptions) (*VideoJob, error) {
	if poll <= 0 {
		poll = 2 * time.Second
	}
	for {
		job, err := s.Get(ctx, id, opts...)
		if err != nil {
			return nil, err
		}
		switch job.Status {
		case "completed", "failed", "cancelled", "canceled", "error":
			return job, nil
		}
		timer := time.NewTimer(poll)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, contextError(ctx.Err())
		case <-timer.C:
		}
	}
}

// Model is one catalog entry.
type Model struct {
	ID            string         `json:"id"`
	Object        string         `json:"object,omitempty"`
	Name          string         `json:"name,omitempty"`
	OwnedBy       string         `json:"owned_by,omitempty"`
	Modality      string         `json:"modality,omitempty"`
	Type          string         `json:"type,omitempty"`
	ContextLength int            `json:"context_length,omitempty"`
	Description   string         `json:"description,omitempty"`
	Pricing       map[string]any `json:"pricing,omitempty"`
}

// ModelList is a page of models.
type ModelList struct {
	Object  string       `json:"object,omitempty"`
	Data    []Model      `json:"data"`
	HasMore bool         `json:"has_more,omitempty"`
	Meta    ResponseMeta `json:"-"`
}

func (m *ModelList) setMeta(meta ResponseMeta) { m.Meta = meta }

// ModelListParams filters and pages the catalog.
type ModelListParams struct {
	Type     string
	Modality string
	Limit    int
	Offset   int
	After    string
}

// Models lists and looks up models.
type Models struct{ client *Client }

// List returns models. Type is forwarded as a query and applied locally.
func (s *Models) List(ctx context.Context, params ModelListParams, opts ...CallOptions) (*ModelList, error) {
	call := callParams(opts, "GET", "/models")
	query := url.Values{}
	if params.Type != "" {
		query.Set("type", params.Type)
	}
	modality := params.Modality
	if modality == "" {
		modality = params.Type
	}
	if modality != "" {
		query.Set("modality", modality)
	}
	if params.Limit > 0 {
		query.Set("limit", fmt.Sprintf("%d", params.Limit))
	}
	if params.Offset > 0 {
		query.Set("offset", fmt.Sprintf("%d", params.Offset))
	}
	if params.After != "" {
		query.Set("after", params.After)
	}
	call.query = query
	var list ModelList
	meta, err := s.client.doJSON(ctx, call, nil, &list)
	if err != nil {
		return nil, err
	}
	list.Meta = meta
	wanted := params.Type
	if wanted == "" {
		wanted = params.Modality
	}
	if wanted != "" {
		filtered := make([]Model, 0, len(list.Data))
		for _, model := range list.Data {
			if modelMatches(model, wanted) {
				filtered = append(filtered, model)
			}
		}
		list.Data = filtered
	}
	return &list, nil
}

// Get finds one model id in the catalog.
func (s *Models) Get(ctx context.Context, id string, opts ...CallOptions) (*Model, ResponseMeta, error) {
	list, err := s.List(ctx, ModelListParams{}, opts...)
	if err != nil {
		return nil, ResponseMeta{}, err
	}
	for i := range list.Data {
		if list.Data[i].ID == id {
			return &list.Data[i], list.Meta, nil
		}
	}
	return nil, list.Meta, &NotFoundError{&APIError{Status: http.StatusNotFound, Code: "model_not_found", Message: "Model not found: " + id}}
}

// Pages yields pages of the filtered catalog.
func (s *Models) Pages(ctx context.Context, pageSize int, params ModelListParams, opts ...CallOptions) ([]ModelList, error) {
	if pageSize <= 0 {
		pageSize = 100
	}
	offset := params.Offset
	seen := map[string]struct{}{}
	var pages []ModelList
	for {
		query := params
		query.Limit = pageSize
		query.Offset = offset
		page, err := s.List(ctx, query, opts...)
		if err != nil {
			return nil, err
		}
		if len(page.Data) > pageSize {
			for index := 0; index < len(page.Data); index += pageSize {
				end := index + pageSize
				if end > len(page.Data) {
					end = len(page.Data)
				}
				pages = append(pages, ModelList{
					Object:  "list",
					Data:    page.Data[index:end],
					HasMore: end < len(page.Data),
					Meta:    page.Meta,
				})
			}
			return pages, nil
		}
		var fresh []Model
		for _, model := range page.Data {
			if model.ID == "" {
				continue
			}
			if _, ok := seen[model.ID]; ok {
				continue
			}
			seen[model.ID] = struct{}{}
			fresh = append(fresh, model)
		}
		hasMore := page.HasMore || len(fresh) == pageSize
		pages = append(pages, ModelList{Object: "list", Data: fresh, HasMore: hasMore && len(fresh) > 0, Meta: page.Meta})
		if !hasMore || len(fresh) == 0 || len(fresh) < pageSize {
			return pages, nil
		}
		offset += len(fresh)
	}
}

// Generations looks up cost and tokens for a generation id.
type Generations struct{ client *Client }

// Get calls GET /generation?id=.
func (s *Generations) Get(ctx context.Context, id string, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	params := callParams(opts, "GET", "/generation")
	params.query = url.Values{"id": {id}}
	return s.client.readMap(ctx, params)
}

func (c *Client) postMap(ctx context.Context, path string, body map[string]any, opts ...CallOptions) (map[string]any, ResponseMeta, error) {
	params := callParams(opts, "POST", path)
	return c.readJSONMap(ctx, params, body)
}

func (c *Client) readMap(ctx context.Context, params requestParams) (map[string]any, ResponseMeta, error) {
	return c.readJSONMap(ctx, params, nil)
}

func (c *Client) readJSONMap(ctx context.Context, params requestParams, payload any) (map[string]any, ResponseMeta, error) {
	var out map[string]any
	meta, err := c.doJSON(ctx, params, payload, &out)
	return out, meta, err
}

func callParams(opts []CallOptions, method, path string) requestParams {
	if len(opts) == 0 {
		return requestParams{method: method, path: path}
	}
	return opts[0].params(method, path)
}

func firstOpt(opts []CallOptions) CallOptions {
	if len(opts) == 0 {
		return CallOptions{}
	}
	return opts[0]
}

func marshalExtra(value any, extra map[string]any) ([]byte, error) {
	raw, err := json.Marshal(value)
	if err != nil || len(extra) == 0 {
		return raw, err
	}
	var merged map[string]any
	if err := json.Unmarshal(raw, &merged); err != nil {
		return nil, err
	}
	for key, item := range extra {
		merged[key] = item
	}
	return json.Marshal(merged)
}

func multipartBody(fields map[string]string, extra map[string]string, files map[string]ImageFile, mask *ImageFile) ([]byte, string, error) {
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	for key, value := range fields {
		if err := writer.WriteField(key, value); err != nil {
			return nil, "", err
		}
	}
	for key, value := range extra {
		if err := writer.WriteField(key, value); err != nil {
			return nil, "", err
		}
	}
	for field, file := range files {
		part, err := writer.CreateFormFile(field, file.Filename)
		if err != nil {
			return nil, "", err
		}
		if _, err := part.Write(file.Data); err != nil {
			return nil, "", err
		}
	}
	if mask != nil {
		name := mask.Filename
		if name == "" {
			name = "mask.png"
		}
		part, err := writer.CreateFormFile("mask", name)
		if err != nil {
			return nil, "", err
		}
		if _, err := part.Write(mask.Data); err != nil {
			return nil, "", err
		}
	}
	if err := writer.Close(); err != nil {
		return nil, "", err
	}
	return buf.Bytes(), writer.FormDataContentType(), nil
}

func modelMatches(model Model, typeName string) bool {
	aliases := map[string][]string{
		"text":          {"text", "chat"},
		"chat":          {"text", "chat"},
		"image":         {"image"},
		"video":         {"video"},
		"speech":        {"speech", "tts", "audio"},
		"tts":           {"speech", "tts", "audio"},
		"audio":         {"audio", "speech", "tts"},
		"transcription": {"transcription", "stt"},
		"stt":           {"stt", "transcription"},
		"embedding":     {"embedding", "embeddings"},
		"embeddings":    {"embedding", "embeddings"},
		"rerank":        {"rerank"},
		"moderation":    {"moderation", "moderations"},
		"moderations":   {"moderation", "moderations"},
		"decision":      {"decision", "decisions"},
		"decisions":     {"decision", "decisions"},
	}
	wanted, ok := aliases[strings.ToLower(typeName)]
	if !ok {
		wanted = []string{strings.ToLower(typeName)}
	}
	values := []string{strings.ToLower(model.Modality), strings.ToLower(model.Type)}
	for _, value := range values {
		for _, want := range wanted {
			if value != "" && value == want {
				return true
			}
		}
	}
	return false
}

// CollectChatText concatenates delta.content values from a chat stream.
func CollectChatText(stream *Stream) (string, error) {
	var text string
	for {
		raw, err := stream.Recv()
		if errors.Is(err, io.EOF) {
			return text, nil
		}
		if err != nil {
			return text, err
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
			} `json:"choices"`
		}
		if err := json.Unmarshal(raw, &chunk); err != nil {
			return text, err
		}
		for _, choice := range chunk.Choices {
			text += choice.Delta.Content
		}
	}
}
