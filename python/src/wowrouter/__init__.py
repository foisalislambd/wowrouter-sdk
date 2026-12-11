"""Official Python SDK for the WowRouter hosted AI gateway."""

from wowrouter._response import APIObject, BinaryResponse
from wowrouter._version import __version__
from wowrouter.async_client import AsyncWowRouter
from wowrouter.async_client import collect_chat_text as acollect_chat_text
from wowrouter.client import DEFAULT_BASE_URL, WowRouter, collect_chat_text
from wowrouter.errors import (
    APIConnectionError,
    APITimeoutError,
    APIUserAbortError,
    AuthenticationError,
    BadRequestError,
    InsufficientCreditsError,
    InternalServerError,
    NotFoundError,
    PermissionDeniedError,
    RateLimitError,
    WowRouterError,
)

__all__ = [
    "APIConnectionError",
    "APIObject",
    "APITimeoutError",
    "APIUserAbortError",
    "AsyncWowRouter",
    "AuthenticationError",
    "BadRequestError",
    "BinaryResponse",
    "DEFAULT_BASE_URL",
    "InsufficientCreditsError",
    "InternalServerError",
    "NotFoundError",
    "PermissionDeniedError",
    "RateLimitError",
    "WowRouter",
    "WowRouterError",
    "__version__",
    "acollect_chat_text",
    "collect_chat_text",
]
