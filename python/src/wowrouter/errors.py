from __future__ import annotations

from typing import Any, Optional


class ResponseMeta:
    """Metadata copied off a WowRouter HTTP response."""

    def __init__(
        self,
        *,
        request_id: Optional[str],
        cost: Optional[str],
        generation_id: Optional[str],
        limit_requests: Optional[int],
        remaining_requests: Optional[int],
        status: int,
        headers: dict[str, str],
    ) -> None:
        self.request_id = request_id
        self.cost = cost
        self.generation_id = generation_id
        self.limit_requests = limit_requests
        self.remaining_requests = remaining_requests
        self.status = status
        self.headers = headers


class WowRouterError(Exception):
    """Base class for every error raised by the SDK."""

    def __init__(
        self,
        message: str,
        *,
        status: Optional[int] = None,
        code: Optional[str] = None,
        error_type: Optional[str] = None,
        request_id: Optional[str] = None,
        retry_after_ms: Optional[float] = None,
        body: Any = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.error_type = error_type
        self.request_id = request_id
        self.retry_after_ms = retry_after_ms
        self.body = body


class AuthenticationError(WowRouterError):
    """401, or a request made with no API key configured."""


class BadRequestError(WowRouterError):
    """400, including invalid_json, model_required, and model_type_mismatch."""


class PermissionDeniedError(WowRouterError):
    """403 forbidden."""


class InsufficientCreditsError(WowRouterError):
    """402 insufficient_credits."""


class NotFoundError(WowRouterError):
    """404, including model_not_found."""


class RateLimitError(WowRouterError):
    """429 rate_limit_exceeded."""


class InternalServerError(WowRouterError):
    """5xx, including upstream_error and no_provider_available."""


class APITimeoutError(WowRouterError):
    """The request or a video wait exceeded its timeout."""


class APIUserAbortError(WowRouterError):
    """The caller closed the client or cancelled the task."""


class APIConnectionError(WowRouterError):
    """Network failure before a response arrived."""


def _header(headers: Any, name: str) -> Optional[str]:
    value = headers.get(name)
    if value is None:
        return None
    return str(value)


def _optional_int(value: Optional[str]) -> Optional[int]:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except ValueError:
        return None


def meta_from_response(status: int, headers: Any) -> ResponseMeta:
    return ResponseMeta(
        request_id=_header(headers, "x-request-id"),
        cost=_header(headers, "x-wowrouter-cost"),
        generation_id=_header(headers, "x-wowrouter-generation-id"),
        limit_requests=_optional_int(_header(headers, "x-ratelimit-limit-requests")),
        remaining_requests=_optional_int(_header(headers, "x-ratelimit-remaining-requests")),
        status=status,
        headers={str(key): str(value) for key, value in headers.items()},
    )


def parse_retry_after(header: Optional[str]) -> Optional[float]:
    if header is None or header == "":
        return None
    try:
        return max(0.0, float(header) * 1000.0)
    except ValueError:
        pass
    from email.utils import parsedate_to_datetime

    try:
        when = parsedate_to_datetime(header)
    except (TypeError, ValueError):
        return None
    import time

    return max(0.0, (when.timestamp() - time.time()) * 1000.0)


def error_from_payload(status: int, headers: Any, payload: Any) -> WowRouterError:
    meta = meta_from_response(status, headers)
    record = payload if isinstance(payload, dict) else {}
    nested = record.get("error") if isinstance(record.get("error"), dict) else {}
    message = nested.get("message") or record.get("message") or f"WowRouter request failed with status {status}"
    code = nested.get("code") or record.get("code")
    error_type = nested.get("type") or record.get("type")
    retry_after = parse_retry_after(_header(headers, "retry-after"))
    options = {
        "status": status,
        "code": code if isinstance(code, str) else None,
        "error_type": error_type if isinstance(error_type, str) else None,
        "request_id": meta.request_id,
        "retry_after_ms": retry_after,
        "body": payload,
    }
    code_text = options["code"] or ""
    if status == 401 or code_text in {"invalid_api_key", "missing_api_key"}:
        return AuthenticationError(str(message), **options)
    if status == 402 or code_text == "insufficient_credits":
        return InsufficientCreditsError(str(message), **options)
    if status == 403 or code_text == "forbidden":
        return PermissionDeniedError(str(message), **options)
    if status == 404 or code_text == "model_not_found":
        return NotFoundError(str(message), **options)
    if status == 429 or code_text == "rate_limit_exceeded":
        return RateLimitError(str(message), **options)
    if status in {400, 422}:
        return BadRequestError(str(message), **options)
    if status >= 500 or code_text in {"upstream_error", "no_provider_available"}:
        return InternalServerError(str(message), **options)
    return WowRouterError(str(message), **options)


def is_retryable_status(status: int) -> bool:
    return status in {408, 409, 429} or status >= 500
