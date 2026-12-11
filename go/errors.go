package wowrouter

import (
	"net/http"
	"strconv"
	"time"
)

// ResponseMeta is copied off every WowRouter HTTP response.
type ResponseMeta struct {
	RequestID         string
	Cost              string
	GenerationID      string
	LimitRequests     int
	RemainingRequests int
	Status            int
	Headers           http.Header
}

// APIError is the base API error. Typed errors embed it.
type APIError struct {
	Status     int
	Code       string
	Type       string
	Message    string
	RequestID  string
	RetryAfter time.Duration
	Body       []byte
}

func (e *APIError) Error() string {
	if e == nil {
		return "wowrouter: unknown error"
	}
	if e.Message != "" {
		return e.Message
	}
	return "wowrouter: request failed"
}

// AuthenticationError is a 401, or a call made without an API key.
type AuthenticationError struct{ *APIError }

// BadRequestError is a 400, including invalid_json and model_type_mismatch.
type BadRequestError struct{ *APIError }

// PermissionDeniedError is a 403.
type PermissionDeniedError struct{ *APIError }

// InsufficientCreditsError is a 402.
type InsufficientCreditsError struct{ *APIError }

// NotFoundError is a 404, including model_not_found.
type NotFoundError struct{ *APIError }

// RateLimitError is a 429. RetryAfter is set when Retry-After is present.
type RateLimitError struct{ *APIError }

// InternalServerError is a 5xx, including upstream_error and no_provider_available.
type InternalServerError struct{ *APIError }

// APITimeoutError means the call or a video wait exceeded its deadline.
type APITimeoutError struct{ *APIError }

// APIUserAbortError means the context was cancelled.
type APIUserAbortError struct{ *APIError }

// APIConnectionError is a network failure before a response arrived.
type APIConnectionError struct{ *APIError }

func metaFrom(resp *http.Response) ResponseMeta {
	limit, _ := strconv.Atoi(resp.Header.Get("X-Ratelimit-Limit-Requests"))
	remaining, _ := strconv.Atoi(resp.Header.Get("X-Ratelimit-Remaining-Requests"))
	return ResponseMeta{
		RequestID:         resp.Header.Get("X-Request-Id"),
		Cost:              resp.Header.Get("X-Wowrouter-Cost"),
		GenerationID:      resp.Header.Get("X-Wowrouter-Generation-Id"),
		LimitRequests:     limit,
		RemainingRequests: remaining,
		Status:            resp.StatusCode,
		Headers:           resp.Header.Clone(),
	}
}

func parseRetryAfter(header string) time.Duration {
	if header == "" {
		return 0
	}
	if seconds, err := strconv.ParseFloat(header, 64); err == nil {
		if seconds < 0 {
			return 0
		}
		return time.Duration(seconds * float64(time.Second))
	}
	if when, err := http.ParseTime(header); err == nil {
		wait := time.Until(when)
		if wait < 0 {
			return 0
		}
		return wait
	}
	return 0
}

func errorFromResponse(status int, header http.Header, payload map[string]any, raw []byte) error {
	message := ""
	code := ""
	errType := ""
	if payload != nil {
		if nested, ok := payload["error"].(map[string]any); ok {
			message, _ = nested["message"].(string)
			code, _ = nested["code"].(string)
			errType, _ = nested["type"].(string)
		}
		if message == "" {
			message, _ = payload["message"].(string)
		}
	}
	if message == "" {
		message = "WowRouter request failed with status " + strconv.Itoa(status)
	}
	base := &APIError{
		Status:     status,
		Code:       code,
		Type:       errType,
		Message:    message,
		RequestID:  header.Get("X-Request-Id"),
		RetryAfter: parseRetryAfter(header.Get("Retry-After")),
		Body:       raw,
	}
	switch {
	case status == http.StatusUnauthorized || code == "invalid_api_key" || code == "missing_api_key":
		return &AuthenticationError{base}
	case status == http.StatusPaymentRequired || code == "insufficient_credits":
		return &InsufficientCreditsError{base}
	case status == http.StatusForbidden || code == "forbidden":
		return &PermissionDeniedError{base}
	case status == http.StatusNotFound || code == "model_not_found":
		return &NotFoundError{base}
	case status == http.StatusTooManyRequests || code == "rate_limit_exceeded":
		return &RateLimitError{base}
	case status == http.StatusBadRequest || status == http.StatusUnprocessableEntity:
		return &BadRequestError{base}
	case status >= 500 || code == "upstream_error" || code == "no_provider_available":
		return &InternalServerError{base}
	default:
		return base
	}
}

func isRetryableStatus(status int) bool {
	return status == http.StatusRequestTimeout || status == http.StatusConflict || status == http.StatusTooManyRequests || status >= 500
}
