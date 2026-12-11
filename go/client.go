package wowrouter

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"math/rand"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

const (
	// DefaultBaseURL is the hosted WowRouter API root.
	DefaultBaseURL = "https://api.wowrouter.org/v1"
	defaultTimeout = 60 * time.Second
	defaultRetries = 2
	defaultRetry   = 200 * time.Millisecond
)

// Client talks to the WowRouter gateway.
type Client struct {
	BaseURL       string
	APIKey        string
	apiKeyFromEnv bool
	HTTP          *http.Client
	MaxRetries    int
	Timeout       time.Duration
	Headers       http.Header
	InitialRetry  time.Duration

	Chat        *ChatAPI
	Completions *Completions
	Responses   *Responses
	Messages    *Messages
	Embeddings  *Embeddings
	Rerank      *Rerank
	Moderations *Moderations
	Images      *Images
	Audio       *Audio
	Videos      *Videos
	Models      *Models
	Generations *Generations
}

// Option configures a Client.
type Option func(*Client)

// WithAPIKey sets the bearer token. When omitted, New reads WOWROUTER_API_KEY.
func WithAPIKey(key string) Option {
	return func(c *Client) {
		c.APIKey = key
		c.apiKeyFromEnv = false
	}
}

// WithBaseURL overrides the default https://api.wowrouter.org/v1 root.
func WithBaseURL(baseURL string) Option {
	return func(c *Client) { c.BaseURL = strings.TrimRight(baseURL, "/") }
}

// WithTimeout sets the per-request timeout. Zero disables the client timeout
// (the context deadline still applies).
func WithTimeout(timeout time.Duration) Option {
	return func(c *Client) { c.Timeout = timeout }
}

// WithMaxRetries sets how many times a retryable failure is attempted again.
func WithMaxRetries(n int) Option {
	return func(c *Client) { c.MaxRetries = n }
}

// WithHeader adds a default header sent on every request.
func WithHeader(key, value string) Option {
	return func(c *Client) { c.Headers.Set(key, value) }
}

// WithHTTPClient uses a custom HTTP client. The SDK still applies its own
// per-request timeout via context, so leave HTTP.Timeout unset for streams.
func WithHTTPClient(httpClient *http.Client) Option {
	return func(c *Client) { c.HTTP = httpClient }
}

// WithInitialRetry sets the base exponential backoff delay.
func WithInitialRetry(delay time.Duration) Option {
	return func(c *Client) { c.InitialRetry = delay }
}

// New returns a client. The API key defaults to the WOWROUTER_API_KEY environment variable.
func New(opts ...Option) *Client {
	c := &Client{
		BaseURL:       DefaultBaseURL,
		apiKeyFromEnv: true,
		HTTP:          &http.Client{},
		MaxRetries:    defaultRetries,
		Timeout:       defaultTimeout,
		Headers:       make(http.Header),
		InitialRetry:  defaultRetry,
	}
	for _, opt := range opts {
		opt(c)
	}
	c.Chat = &ChatAPI{Completions: &ChatCompletions{client: c}}
	c.Completions = &Completions{client: c}
	c.Responses = &Responses{client: c}
	c.Messages = &Messages{client: c}
	c.Embeddings = &Embeddings{client: c}
	c.Rerank = &Rerank{client: c}
	c.Moderations = &Moderations{client: c}
	c.Images = &Images{client: c}
	c.Audio = &Audio{
		client:         c,
		Transcriptions: &Transcriptions{client: c, path: "/audio/transcriptions"},
		Translations:   &Transcriptions{client: c, path: "/audio/translations"},
	}
	c.Videos = &Videos{client: c}
	c.Models = &Models{client: c}
	c.Generations = &Generations{client: c}
	return c
}

func (c *Client) resolveAPIKey() (string, error) {
	key := c.APIKey
	if c.apiKeyFromEnv {
		key = os.Getenv("WOWROUTER_API_KEY")
	}
	if strings.TrimSpace(key) == "" {
		return "", &AuthenticationError{&APIError{Message: "Missing API key. Pass WithAPIKey or set the WOWROUTER_API_KEY environment variable.", Code: "missing_api_key", Type: "authentication_error"}}
	}
	return key, nil
}

type requestParams struct {
	method      string
	path        string
	query       url.Values
	body        []byte
	contentType string
	headers     http.Header
	requestID   string
	timeout     time.Duration
	maxRetries  *int
	stream      bool
}

func (c *Client) do(ctx context.Context, params requestParams) (*http.Response, error) {
	callCtx := ctx
	var cancel context.CancelFunc
	if !params.stream {
		if timeout := c.timeoutFor(params); timeout > 0 {
			callCtx, cancel = context.WithTimeout(ctx, timeout)
		}
	}
	resp, err := c.doRetry(callCtx, params)
	if cancel != nil && (err != nil || params.stream) {
		cancel()
	}
	if err != nil {
		return nil, err
	}
	if cancel != nil && !params.stream {
		// Keep the timeout alive until the body is consumed by the caller. The
		// buffered helpers read the body before returning, then cancel.
		resp.Body = &cancelOnClose{ReadCloser: resp.Body, cancel: cancel}
	}
	return resp, nil
}

type cancelOnClose struct {
	io.ReadCloser
	cancel context.CancelFunc
}

func (b *cancelOnClose) Close() error {
	err := b.ReadCloser.Close()
	if b.cancel != nil {
		b.cancel()
		b.cancel = nil
	}
	return err
}

func (c *Client) timeoutFor(params requestParams) time.Duration {
	if params.timeout > 0 {
		return params.timeout
	}
	return c.Timeout
}

func (c *Client) doRetry(ctx context.Context, params requestParams) (*http.Response, error) {
	retries := c.MaxRetries
	if params.maxRetries != nil {
		retries = *params.maxRetries
	}
	attempt := 0
	for {
		if err := ctx.Err(); err != nil {
			return nil, contextError(err)
		}
		resp, err := c.once(ctx, params)
		if err != nil {
			if isTypedAPIError(err) {
				return nil, err
			}
			if errors.Is(err, context.Canceled) {
				return nil, &APIUserAbortError{&APIError{Message: "Request aborted."}}
			}
			if errors.Is(err, context.DeadlineExceeded) {
				if attempt >= retries {
					return nil, &APITimeoutError{&APIError{Message: "Request timed out."}}
				}
			} else if attempt >= retries {
				return nil, &APIConnectionError{&APIError{Message: err.Error()}}
			}
			if sleepErr := c.sleep(ctx, c.backoff(attempt, 0)); sleepErr != nil {
				return nil, contextError(sleepErr)
			}
			attempt++
			continue
		}
		if resp.StatusCode < 400 {
			return resp, nil
		}
		raw, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		var payload map[string]any
		_ = json.Unmarshal(raw, &payload)
		apiErr := errorFromResponse(resp.StatusCode, resp.Header, payload, raw)
		if isRetryableStatus(resp.StatusCode) && attempt < retries {
			delay := c.backoff(attempt, 0)
			if resp.Header.Get("Retry-After") != "" {
				delay = parseRetryAfter(resp.Header.Get("Retry-After"))
			}
			if sleepErr := c.sleep(ctx, delay); sleepErr != nil {
				return nil, contextError(sleepErr)
			}
			attempt++
			continue
		}
		return nil, apiErr
	}
}

func isTypedAPIError(err error) bool {
	switch err.(type) {
	case *AuthenticationError, *BadRequestError, *PermissionDeniedError, *InsufficientCreditsError,
		*NotFoundError, *RateLimitError, *InternalServerError, *APITimeoutError, *APIUserAbortError, *APIConnectionError, *APIError:
		return true
	default:
		return false
	}
}

func (c *Client) once(ctx context.Context, params requestParams) (*http.Response, error) {
	endpoint, err := url.Parse(c.BaseURL + params.path)
	if err != nil {
		return nil, err
	}
	if len(params.query) > 0 {
		endpoint.RawQuery = params.query.Encode()
	}
	var body io.Reader
	if params.body != nil {
		body = bytes.NewReader(params.body)
	}
	req, err := http.NewRequestWithContext(ctx, params.method, endpoint.String(), body)
	if err != nil {
		return nil, err
	}
	for key, values := range c.Headers {
		for _, value := range values {
			req.Header.Add(key, value)
		}
	}
	for key, values := range params.headers {
		req.Header.Del(key)
		for _, value := range values {
			req.Header.Add(key, value)
		}
	}
	key, err := c.resolveAPIKey()
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	if params.stream {
		req.Header.Set("Accept", "text/event-stream")
	} else if req.Header.Get("Accept") == "" {
		req.Header.Set("Accept", "application/json")
	}
	if params.contentType != "" {
		req.Header.Set("Content-Type", params.contentType)
	}
	if params.requestID != "" {
		req.Header.Set("X-Request-Id", params.requestID)
	}
	return c.HTTP.Do(req)
}

func (c *Client) doJSON(ctx context.Context, params requestParams, payload any, out any) (ResponseMeta, error) {
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return ResponseMeta{}, err
		}
		params.body = raw
		params.contentType = "application/json"
	}
	resp, err := c.do(ctx, params)
	if err != nil {
		return ResponseMeta{}, err
	}
	defer func() { _ = resp.Body.Close() }()
	meta := metaFrom(resp)
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return meta, err
	}
	if out != nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, out); err != nil {
			return meta, err
		}
	}
	if with, ok := out.(interface{ setMeta(ResponseMeta) }); ok {
		with.setMeta(meta)
	}
	return meta, nil
}

func (c *Client) doStream(ctx context.Context, params requestParams, payload any) (*Stream, error) {
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		params.body = raw
		params.contentType = "application/json"
	}
	params.stream = true
	resp, err := c.do(ctx, params)
	if err != nil {
		return nil, err
	}
	return &Stream{Meta: metaFrom(resp), body: resp.Body, reader: bufio.NewReader(resp.Body)}, nil
}

func (c *Client) doBytes(ctx context.Context, params requestParams, payload any) ([]byte, ResponseMeta, error) {
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return nil, ResponseMeta{}, err
		}
		params.body = raw
		params.contentType = "application/json"
	}
	resp, err := c.do(ctx, params)
	if err != nil {
		return nil, ResponseMeta{}, err
	}
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	return raw, metaFrom(resp), err
}

func (c *Client) backoff(attempt int, header time.Duration) time.Duration {
	if header > 0 {
		return header
	}
	base := c.InitialRetry
	if base <= 0 {
		base = defaultRetry
	}
	exp := float64(base) * math.Pow(2, float64(attempt))
	if exp > float64(8*time.Second) {
		exp = float64(8 * time.Second)
	}
	jitter := rand.Float64() * math.Min(float64(100*time.Millisecond), exp*0.1)
	return time.Duration(exp + jitter)
}

func (c *Client) sleep(ctx context.Context, delay time.Duration) error {
	if delay <= 0 {
		return nil
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func contextError(err error) error {
	if errors.Is(err, context.Canceled) {
		return &APIUserAbortError{&APIError{Message: "Request aborted."}}
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return &APITimeoutError{&APIError{Message: "Request timed out."}}
	}
	return err
}
