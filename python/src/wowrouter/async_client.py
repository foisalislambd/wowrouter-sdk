from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Mapping
from typing import Any, Optional

import httpx

from wowrouter._catalog import TERMINAL_VIDEO, filter_models
from wowrouter._response import APIObject, BinaryResponse
from wowrouter._sse import SSEDecoder
from wowrouter.client import (
    DEFAULT_BASE_URL,
    DEFAULT_MAX_RETRIES,
    DEFAULT_RETRY_BASE_MS,
    DEFAULT_TIMEOUT,
    FileSource,
    _api_key_from_env,
    _as_file,
    _event_json,
    _join,
    _request_options,
    _safe_json,
    _split_options,
)
from wowrouter.errors import (
    APIConnectionError,
    APITimeoutError,
    APIUserAbortError,
    AuthenticationError,
    NotFoundError,
    WowRouterError,
    error_from_payload,
    is_retryable_status,
    meta_from_response,
    parse_retry_after,
)


class AsyncStream:
    """Async iterator of parsed SSE JSON payloads."""

    def __init__(self, response: httpx.Response, meta: Any) -> None:
        self._response = response
        self.meta = meta
        self._decoder = SSEDecoder()

    def __aiter__(self) -> AsyncIterator[APIObject]:
        return self._iterate()

    async def _iterate(self) -> AsyncIterator[APIObject]:
        try:
            async for chunk in self._response.aiter_bytes():
                text = chunk.decode("utf-8", "replace")
                for event in self._decoder.decode(text):
                    parsed = _event_json(event.data)
                    if parsed is None:
                        return
                    yield parsed
            for event in self._decoder.flush():
                parsed = _event_json(event.data)
                if parsed is None:
                    return
                yield parsed
        finally:
            await self.aclose()

    async def aclose(self) -> None:
        await self._response.aclose()

    async def __aenter__(self) -> AsyncStream:
        return self

    async def __aexit__(self, *_exc: object) -> None:
        await self.aclose()


class _Bound:
    def __init__(self, client: AsyncWowRouter) -> None:
        self._client = client


class ChatCompletions(_Bound):
    async def create(self, **params: Any) -> Any:
        options = _split_options(params)
        if params.get("stream"):
            return await self._client.stream("POST", "/chat/completions", json=params, **options)
        return await self._client.request("POST", "/chat/completions", json=params, **options)


class Chat(_Bound):
    def __init__(self, client: AsyncWowRouter) -> None:
        super().__init__(client)
        self.completions = ChatCompletions(client)


class Completions(_Bound):
    async def create(self, **params: Any) -> Any:
        options = _split_options(params)
        if params.get("stream"):
            return await self._client.stream("POST", "/completions", json=params, **options)
        return await self._client.request("POST", "/completions", json=params, **options)


class Responses(_Bound):
    async def create(self, **params: Any) -> Any:
        options = _split_options(params)
        if params.get("stream"):
            return await self._client.stream("POST", "/responses", json=params, **options)
        return await self._client.request("POST", "/responses", json=params, **options)


class Messages(_Bound):
    async def create(self, **params: Any) -> Any:
        options = _split_options(params)
        headers = {"anthropic-version": "2023-06-01", **(options.get("headers") or {})}
        options["headers"] = headers
        if params.get("stream"):
            return await self._client.stream("POST", "/messages", json=params, **options)
        return await self._client.request("POST", "/messages", json=params, **options)


class Embeddings(_Bound):
    async def create(self, **params: Any) -> APIObject:
        options = _split_options(params)
        return await self._client.request("POST", "/embeddings", json=params, **options)


class Rerank(_Bound):
    async def create(self, **params: Any) -> APIObject:
        options = _split_options(params)
        return await self._client.request("POST", "/rerank", json=params, **options)


class Moderations(_Bound):
    async def create(self, **params: Any) -> APIObject:
        options = _split_options(params)
        return await self._client.request("POST", "/moderations", json=params, **options)


class Images(_Bound):
    async def generate(self, **params: Any) -> APIObject:
        options = _split_options(params)
        return await self._client.request("POST", "/images/generations", json=params, **options)

    async def edit(
        self,
        *,
        model: str,
        image: FileSource,
        prompt: str,
        mask: Optional[FileSource] = None,
        extra: Optional[dict[str, str]] = None,
        **params: Any,
    ) -> APIObject:
        options = _split_options(params)
        data = {"model": model, "prompt": prompt, **{key: str(value) for key, value in params.items()}}
        if extra:
            data.update(extra)
        files: dict[str, tuple[str, bytes, str]] = {"image": _as_file(image, "image.png")}
        if mask is not None:
            files["mask"] = _as_file(mask, "mask.png")
        return await self._client.request("POST", "/images/edits", data=data, files=files, **options)


class _Transcriptions(_Bound):
    def __init__(self, client: AsyncWowRouter, path: str) -> None:
        super().__init__(client)
        self._path = path

    async def create(
        self,
        *,
        model: str,
        file: FileSource,
        filename: str = "audio.mp3",
        **params: Any,
    ) -> APIObject:
        options = _split_options(params)
        data = {"model": model}
        extra = params.pop("extra", None) or {}
        for key, value in params.items():
            if value is not None:
                data[key] = str(value)
        data.update(extra)
        files = {"file": _as_file(file, filename)}
        return await self._client.request("POST", self._path, data=data, files=files, **options)


class Audio(_Bound):
    def __init__(self, client: AsyncWowRouter) -> None:
        super().__init__(client)
        self.transcriptions = _Transcriptions(client, "/audio/transcriptions")
        self.translations = _Transcriptions(client, "/audio/translations")

    async def speech(self, **params: Any) -> BinaryResponse:
        options = _split_options(params)
        return await self._client.request("POST", "/audio/speech", json=params, binary=True, **options)


class Videos(_Bound):
    async def create(self, **params: Any) -> APIObject:
        options = _split_options(params)
        return await self._client.request("POST", "/videos", json=params, **options)

    async def retrieve(self, video_id: str, **options: Any) -> APIObject:
        return await self._client.request("GET", f"/videos/{video_id}", **_request_options(options))

    async def download(self, video_id: str, **options: Any) -> BinaryResponse:
        return await self._client.request(
            "GET",
            f"/videos/{video_id}/content",
            binary=True,
            **_request_options(options),
        )

    async def wait(
        self,
        video_id: str,
        *,
        poll_interval: float = 2.0,
        timeout: float = 600.0,
        **options: Any,
    ) -> APIObject:
        deadline = asyncio.get_event_loop().time() + timeout
        while True:
            if self._client.closed:
                raise APIUserAbortError("Video wait aborted.")
            job = await self.retrieve(video_id, **options)
            if str(job.get("status")) in TERMINAL_VIDEO:
                return job
            if asyncio.get_event_loop().time() > deadline:
                raise APITimeoutError(
                    f"Video {video_id} was not ready after {timeout}s (last status {job.get('status')})."
                )
            await asyncio.sleep(poll_interval)


class Models(_Bound):
    async def list(
        self,
        *,
        type: Optional[str] = None,
        modality: Optional[str] = None,
        limit: Optional[int] = None,
        offset: Optional[int] = None,
        after: Optional[str] = None,
        **options: Any,
    ) -> APIObject:
        query = {
            "type": type,
            "modality": modality or type,
            "limit": limit,
            "offset": offset,
            "after": after,
        }
        page = await self._client.request("GET", "/models", query=query, **_request_options(options))
        wanted = type or modality
        if wanted and isinstance(page.get("data"), list):
            page = APIObject({**page, "data": filter_models(page["data"], wanted)}, page._meta)
        return page

    async def retrieve(self, model_id: str, **options: Any) -> APIObject:
        page = await self.list(**options)
        for model in page.get("data") or []:
            if model.get("id") == model_id:
                return APIObject(dict(model), page._meta)
        raise NotFoundError(f"Model not found: {model_id}", status=404, code="model_not_found")

    async def pages(
        self,
        *,
        page_size: int = 100,
        type: Optional[str] = None,
        **options: Any,
    ) -> AsyncIterator[APIObject]:
        offset = 0
        seen: set[str] = set()
        while True:
            page = await self.list(type=type, limit=page_size, offset=offset, **options)
            data = list(page.get("data") or [])
            if len(data) > page_size:
                for index in range(0, len(data), page_size):
                    chunk = data[index : index + page_size]
                    yield APIObject(
                        {"object": "list", "data": chunk, "has_more": index + page_size < len(data)},
                        page._meta,
                    )
                return
            fresh = []
            for model in data:
                model_id = model.get("id")
                if not model_id or model_id in seen:
                    continue
                seen.add(model_id)
                fresh.append(model)
            has_more = page.get("has_more") is True or len(fresh) == page_size
            yield APIObject(
                {"object": "list", "data": fresh, "has_more": has_more and len(fresh) > 0},
                page._meta,
            )
            if not has_more or not fresh or len(fresh) < page_size:
                return
            offset += len(fresh)


class Generations(_Bound):
    async def retrieve(self, generation_id: str, **options: Any) -> APIObject:
        return await self._client.request(
            "GET",
            "/generation",
            query={"id": generation_id},
            **_request_options(options),
        )


class AsyncWowRouter:
    """Asynchronous WowRouter client. Mirrors :class:`wowrouter.WowRouter`."""

    def __init__(
        self,
        *,
        api_key: Optional[str] = None,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = DEFAULT_TIMEOUT,
        max_retries: int = DEFAULT_MAX_RETRIES,
        default_headers: Optional[dict[str, str]] = None,
        initial_retry_delay_ms: float = DEFAULT_RETRY_BASE_MS,
        http_client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        self._api_key = api_key
        self._api_key_from_env = api_key is None
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.max_retries = max_retries
        self.default_headers = default_headers or {}
        self.initial_retry_delay_ms = initial_retry_delay_ms
        self._owns_client = http_client is None
        self._http = http_client or httpx.AsyncClient()
        self.closed = False
        self.chat = Chat(self)
        self.completions = Completions(self)
        self.responses = Responses(self)
        self.messages = Messages(self)
        self.embeddings = Embeddings(self)
        self.rerank = Rerank(self)
        self.moderations = Moderations(self)
        self.images = Images(self)
        self.audio = Audio(self)
        self.videos = Videos(self)
        self.models = Models(self)
        self.generations = Generations(self)

    def resolve_api_key(self) -> str:
        key = _api_key_from_env() if self._api_key_from_env else self._api_key
        if not key:
            raise AuthenticationError(
                "Missing API key. Pass api_key or set the WOWROUTER_API_KEY environment variable.",
                code="missing_api_key",
                error_type="authentication_error",
            )
        return key

    async def aclose(self) -> None:
        self.closed = True
        if self._owns_client:
            await self._http.aclose()

    async def __aenter__(self) -> AsyncWowRouter:
        return self

    async def __aexit__(self, *_exc: object) -> None:
        await self.aclose()

    async def request(
        self,
        method: str,
        path: str,
        *,
        json: Any = None,
        data: Any = None,
        files: Any = None,
        query: Optional[Mapping[str, Any]] = None,
        headers: Optional[dict[str, str]] = None,
        timeout: Optional[float] = None,
        max_retries: Optional[int] = None,
        request_id: Optional[str] = None,
        binary: bool = False,
    ) -> Any:
        response = await self._send(
            method,
            path,
            json=json,
            data=data,
            files=files,
            query=query,
            headers=headers,
            timeout=timeout,
            max_retries=max_retries,
            request_id=request_id,
            stream=False,
        )
        meta = meta_from_response(response.status_code, response.headers)
        if binary:
            return BinaryResponse(response.content, meta, response.headers.get("content-type"))
        if response.status_code == 204 or not response.content:
            return APIObject({}, meta)
        payload = response.json()
        if isinstance(payload, dict):
            return APIObject(payload, meta)
        raise WowRouterError(
            "Expected a JSON object response.",
            status=response.status_code,
            request_id=meta.request_id,
        )

    async def stream(
        self,
        method: str,
        path: str,
        *,
        json: Any = None,
        headers: Optional[dict[str, str]] = None,
        timeout: Optional[float] = None,
        max_retries: Optional[int] = None,
        request_id: Optional[str] = None,
    ) -> AsyncStream:
        response = await self._send(
            method,
            path,
            json=json,
            headers=headers,
            timeout=timeout,
            max_retries=max_retries,
            request_id=request_id,
            stream=True,
        )
        return AsyncStream(response, meta_from_response(response.status_code, response.headers))

    async def _send(self, method: str, path: str, *, stream: bool, **kwargs: Any) -> httpx.Response:
        retries = self.max_retries if kwargs.get("max_retries") is None else kwargs["max_retries"]
        attempt = 0
        while True:
            if self.closed:
                raise APIUserAbortError("Request aborted.")
            try:
                response = await self._once(method, path, stream=stream, **kwargs)
            except WowRouterError:
                raise
            except httpx.TimeoutException as exc:
                if attempt >= retries:
                    raise APITimeoutError(str(exc) or "Request timed out.") from exc
                attempt += 1
                await asyncio.sleep(self._delay(attempt - 1, None) / 1000.0)
                continue
            except httpx.HTTPError as exc:
                if self.closed:
                    raise APIUserAbortError("Request aborted.") from exc
                if attempt >= retries:
                    raise APIConnectionError(str(exc) or "Connection failed.") from exc
                attempt += 1
                await asyncio.sleep(self._delay(attempt - 1, None) / 1000.0)
                continue
            if response.status_code < 400:
                return response
            if is_retryable_status(response.status_code) and attempt < retries:
                delay = self._delay(attempt, response.headers.get("retry-after"))
                await response.aread()
                await response.aclose()
                attempt += 1
                await asyncio.sleep(delay / 1000.0)
                continue
            payload = _safe_json(response)
            raise error_from_payload(response.status_code, response.headers, payload)

    async def _once(self, method: str, path: str, *, stream: bool, **kwargs: Any) -> httpx.Response:
        timeout = self.timeout if kwargs.get("timeout") is None else kwargs["timeout"]
        headers = {
            "Authorization": f"Bearer {self.resolve_api_key()}",
            "Accept": "text/event-stream" if stream else "application/json",
            **self.default_headers,
            **(kwargs.get("headers") or {}),
        }
        if kwargs.get("request_id"):
            headers["X-Request-Id"] = kwargs["request_id"]
        request = self._http.build_request(
            method,
            _join(self.base_url, path, kwargs.get("query")),
            headers=headers,
            json=kwargs.get("json"),
            data=kwargs.get("data"),
            files=kwargs.get("files"),
            timeout=timeout,
        )
        return await self._http.send(request, stream=stream)

    def _delay(self, attempt: int, retry_after: Optional[str]) -> float:
        header = parse_retry_after(retry_after)
        if header is not None:
            return header
        return min(8000.0, self.initial_retry_delay_ms * (2**attempt))


async def collect_chat_text(chunks: Any) -> str:
    text = ""
    async for chunk in chunks:
        for choice in chunk.get("choices") or []:
            delta = choice.get("delta") or {}
            piece = delta.get("content")
            if piece:
                text += piece
    return text
