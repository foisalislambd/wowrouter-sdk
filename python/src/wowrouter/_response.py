from __future__ import annotations

from typing import Any

from wowrouter.errors import ResponseMeta


class APIObject(dict[str, Any]):
    """Dict response that also supports attribute access. `_meta` is not a key."""

    def __init__(self, data: dict[str, Any], meta: ResponseMeta) -> None:
        super().__init__(data)
        self._meta = meta

    def __getattr__(self, name: str) -> Any:
        try:
            return self[name]
        except KeyError as exc:
            raise AttributeError(name) from exc


class BinaryResponse(bytes):
    """Raw audio or video bytes plus response metadata."""

    _meta: ResponseMeta
    content_type: str | None

    def __new__(
        cls,
        data: bytes,
        meta: ResponseMeta,
        content_type: str | None = None,
    ) -> BinaryResponse:
        obj = super().__new__(cls, data)
        obj._meta = meta
        obj.content_type = content_type
        return obj
