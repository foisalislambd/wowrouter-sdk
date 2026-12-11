from __future__ import annotations

import asyncio
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

import pytest

from wowrouter import (
    APITimeoutError,
    APIUserAbortError,
    AsyncWowRouter,
    AuthenticationError,
    BadRequestError,
    InsufficientCreditsError,
    InternalServerError,
    NotFoundError,
    RateLimitError,
    WowRouter,
    collect_chat_text,
)


class _Server:
    def __init__(self, handler) -> None:
        self._httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self._thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
        self._thread.start()

    @property
    def url(self) -> str:
        host, port = self._httpd.server_address[:2]
        return f"http://{host}:{port}/v1"

    def close(self) -> None:
        self._httpd.shutdown()
        self._httpd.server_close()


def serve(fn):
    class Handler(BaseHTTPRequestHandler):
        def _handle(self) -> None:
            length = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(length) if length else b""
            status, payload, extra, raw = fn(self, body)
            data = payload if isinstance(payload, (bytes, bytearray)) else json.dumps(payload).encode()
            headers = {
                "X-Request-Id": "req_test",
                "X-WowRouter-Cost": "0.0012",
                "X-WowRouter-Generation-Id": "gen_test",
                "X-RateLimit-Limit-Requests": "60",
                "X-RateLimit-Remaining-Requests": "59",
            }
            if not isinstance(payload, (bytes, bytearray)):
                headers["Content-Type"] = "application/json"
            headers.update(extra)
            self.send_response(status)
            for key, value in headers.items():
                self.send_header(key, value)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            if raw is not None:
                self.wfile.write(raw)
                return
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802
            self._handle()

        def do_POST(self) -> None:  # noqa: N802
            self._handle()

        def log_message(self, fmt: str, *args) -> None:
            return

    return _Server(Handler)


def test_chat_auth_routing_and_meta() -> None:
    seen = {}

    def handler(request, body: bytes):
        seen["authorization"] = request.headers.get("Authorization")
        seen["client"] = request.headers.get("X-Client")
        seen["request_id"] = request.headers.get("X-Request-Id")
        seen["body"] = json.loads(body.decode() or "{}")
        return 200, {"choices": [{"message": {"role": "assistant", "content": "Hello"}}]}, {}, None

    server = serve(handler)
    try:
        client = WowRouter(
            api_key="sk-test",
            base_url=server.url,
            default_headers={"X-Client": "unit"},
            max_retries=0,
        )
        completion = client.chat.completions.create(
            model="auto/cheap",
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "What is this?"},
                        {"type": "image_url", "image_url": {"url": "data:image/png;base64,aaaa"}},
                    ],
                }
            ],
            tools=[{"type": "function", "function": {"name": "ping"}}],
            response_format={"type": "json_object"},
            provider={"order": ["anthropic", "openai"], "allow_fallbacks": True},
            models=["wowrouter/wow-flash-free"],
            route="fallback",
            headers={"X-Client": "override"},
            request_id="req_client",
        )
        assert completion.choices[0]["message"]["content"] == "Hello"
        assert completion._meta.request_id == "req_test"
        assert completion._meta.cost == "0.0012"
        assert "_meta" not in completion
        assert seen["authorization"] == "Bearer sk-test"
        assert seen["client"] == "override"
        assert seen["request_id"] == "req_client"
        assert seen["body"]["provider"]["order"] == ["anthropic", "openai"]
        assert seen["body"]["messages"][0]["content"][1]["type"] == "image_url"
    finally:
        server.close()
        client.close()


def test_stream_until_done() -> None:
    gate = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length") or 0)
            if length:
                self.rfile.read(length)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("X-Request-Id", "req_stream")
            self.end_headers()
            self.wfile.write(b'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n')
            self.wfile.flush()
            gate.wait(2)
            self.wfile.write(b'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n')
            self.wfile.write(b"data: [DONE]\n\n")

        def log_message(self, fmt: str, *args) -> None:
            return

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    host, port = httpd.server_address[:2]
    client = WowRouter(api_key="sk-test", base_url=f"http://{host}:{port}/v1", max_retries=0)
    try:
        stream = client.chat.completions.create(
            model="m",
            messages=[{"role": "user", "content": "hi"}],
            stream=True,
        )
        iterator = iter(stream)
        first = next(iterator)
        assert first["choices"][0]["delta"]["content"] == "Hel"
        gate.set()
        assert collect_chat_text(iterator) == "lo"
        assert stream.meta.request_id == "req_stream"
    finally:
        client.close()
        httpd.shutdown()
        httpd.server_close()


def test_error_mapping_and_retry() -> None:
    cases = [
        (401, "invalid_api_key", AuthenticationError),
        (402, "insufficient_credits", InsufficientCreditsError),
        (400, "model_required", BadRequestError),
        (404, "model_not_found", NotFoundError),
    ]
    for status, code, ctor in cases:

        def handler(request, body: bytes, status=status, code=code):
            return status, {"error": {"message": "nope", "code": code}}, {}, None

        server = serve(handler)
        client = WowRouter(api_key="sk-test", base_url=server.url, max_retries=0)
        try:
            with pytest.raises(ctor) as raised:
                client.embeddings.create(model="m", input="hi")
            assert raised.value.code == code
            assert raised.value.request_id == "req_test"
        finally:
            client.close()
            server.close()

    hits = {"n": 0}

    def retry(request, body: bytes):
        hits["n"] += 1
        if hits["n"] == 1:
            return 429, {"error": {"message": "slow", "code": "rate_limit_exceeded"}}, {"Retry-After": "0"}, None
        return 200, {"data": [{"index": 0, "embedding": [0.1]}]}, {}, None

    server = serve(retry)
    client = WowRouter(api_key="sk-test", base_url=server.url, max_retries=2, initial_retry_delay_ms=1)
    try:
        result = client.embeddings.create(model="embed", input="hello")
        assert result["data"][0]["embedding"][0] == 0.1
        assert hits["n"] == 2
    finally:
        client.close()
        server.close()

    limited = {"n": 0}

    def always_429(request, body: bytes):
        limited["n"] += 1
        return 429, {"error": {"message": "slow", "code": "rate_limit_exceeded"}}, {"Retry-After": "2"}, None

    server = serve(always_429)
    client = WowRouter(api_key="sk-test", base_url=server.url, max_retries=0)
    try:
        with pytest.raises(RateLimitError) as raised:
            client.chat.completions.create(model="m", messages=[])
        assert raised.value.retry_after_ms == 2000
    finally:
        client.close()
        server.close()

    ups = {"n": 0}

    def upstream(request, body: bytes):
        ups["n"] += 1
        return 502, {"error": {"message": "upstream", "code": "upstream_error"}}, {"Retry-After": "0"}, None

    server = serve(upstream)
    client = WowRouter(api_key="sk-test", base_url=server.url, max_retries=2, initial_retry_delay_ms=1)
    try:
        with pytest.raises(InternalServerError):
            client.responses.create(model="m", input="hi")
        assert ups["n"] == 3
    finally:
        client.close()
        server.close()


def test_env_key_and_missing_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("WOWROUTER_API_KEY", raising=False)
    client = WowRouter(base_url="http://127.0.0.1:9/v1", max_retries=0)
    with pytest.raises(AuthenticationError):
        client.models.list()
    client.close()

    monkeypatch.setenv("WOWROUTER_API_KEY", "sk-from-env")
    seen = {}

    def handler(request, body: bytes):
        seen["authorization"] = request.headers.get("Authorization")
        return 200, {"object": "list", "data": []}, {}, None

    server = serve(handler)
    client = WowRouter(base_url=server.url, max_retries=0)
    try:
        client.models.list()
        assert seen["authorization"] == "Bearer sk-from-env"
    finally:
        client.close()
        server.close()


def test_timeout_and_close() -> None:
    def handler(request, body: bytes):
        import time

        time.sleep(2)
        return 200, {}, {}, None

    server = serve(handler)
    client = WowRouter(api_key="sk-test", base_url=server.url, timeout=0.05, max_retries=0)
    try:
        with pytest.raises(APITimeoutError):
            client.generations.retrieve("gen")
    finally:
        client.close()
        server.close()

    def hang(request, body: bytes):
        import time

        time.sleep(2)
        return 200, {"id": "gen"}, {}, None

    server = serve(hang)

    async def cancel() -> None:
        async_client = AsyncWowRouter(api_key="sk-test", base_url=server.url, timeout=5, max_retries=0)
        task = asyncio.create_task(async_client.generations.retrieve("gen"))
        await asyncio.sleep(0.05)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        await async_client.aclose()

    asyncio.run(cancel())
    closed = WowRouter(api_key="sk-test", base_url=server.url, max_retries=0)
    closed.close()
    with pytest.raises(APIUserAbortError):
        closed.models.list()
    server.close()


def test_models_video_audio_and_messages() -> None:
    polls = {"n": 0}

    def handler(request, body: bytes):
        path = urlsplit(request.path).path
        if path.endswith("/generation"):
            assert urlsplit(request.path).query == "id=gen_test"
            return 200, {"id": "gen_test", "total_cost": 0.02}, {}, None
        if path.endswith("/models"):
            return (
                200,
                {
                    "object": "list",
                    "data": [
                        {"id": "m-text", "modality": "text"},
                        {"id": "m-video", "modality": "video"},
                        {"id": "m-stt", "modality": "stt"},
                    ],
                },
                {},
                None,
            )
        if path.endswith("/videos") and request.command == "POST":
            payload = json.loads(body.decode())
            assert payload["seconds"] == "4"
            return 200, {"id": "vid_1", "status": "queued"}, {}, None
        if path.endswith("/content"):
            return 200, b"mp4-bytes", {"Content-Type": "video/mp4", "X-Request-Id": "req_video"}, b"mp4-bytes"
        if "/videos/" in path:
            polls["n"] += 1
            status = "in_progress" if polls["n"] < 2 else "completed"
            return 200, {"id": "vid_1", "status": status}, {}, None
        if path.endswith("/audio/speech"):
            return 200, b"audio", {"Content-Type": "audio/mpeg"}, b"audio"
        if path.endswith("/audio/transcriptions"):
            assert b"hello.mp3" in body
            assert b'name="model"' in body
            return 200, {"text": "hello world"}, {}, None
        if path.endswith("/messages"):
            assert request.headers.get("anthropic-version") == "2023-06-01"
            return 200, {"type": "message", "content": []}, {}, None
        if path.endswith("/images/generations"):
            return 200, {"data": [{"url": "https://example.test/cat.png"}]}, {}, None
        if path.endswith("/images/edits"):
            assert b"image.png" in body or b'name="image"' in body
            return 200, {"data": []}, {}, None
        if path.endswith("/rerank"):
            return 200, {"results": [{"index": 1}]}, {}, None
        if path.endswith("/completions"):
            return 200, {"choices": [{"text": "Once"}]}, {}, None
        return 404, {"error": {"message": path, "code": "model_not_found"}}, {}, None

    server = serve(handler)
    client = WowRouter(api_key="sk-test", base_url=server.url, max_retries=0)
    try:
        text = client.models.list(type="text")
        assert [item["id"] for item in text["data"]] == ["m-text"]
        assert client.models.retrieve("m-video")["modality"] == "video"
        with pytest.raises(NotFoundError):
            client.models.retrieve("missing")
        pages = [page["data"] for page in client.models.pages(page_size=2)]
        assert [[item["id"] for item in page] for page in pages] == [["m-text", "m-video"], ["m-stt"]]
        assert client.generations.retrieve("gen_test")["total_cost"] == 0.02
        created = client.videos.create(model="wowrouter/wow-video", prompt="waves", seconds="4")
        done = client.videos.wait(created["id"], poll_interval=0.01, timeout=2)
        assert done["status"] == "completed"
        downloaded = client.videos.download(created["id"])
        assert bytes(downloaded) == b"mp4-bytes"
        assert downloaded._meta.request_id == "req_video"
        speech = client.audio.speech(model="tts", input="Hello", voice="alloy")
        assert bytes(speech) == b"audio"
        transcript = client.audio.transcriptions.create(model="stt", file=b"fake", filename="hello.mp3", language="en")
        assert transcript["text"] == "hello world"
        message = client.messages.create(model="m", max_tokens=16, messages=[{"role": "user", "content": "Hi"}])
        assert message["type"] == "message"
        assert client.images.generate(model="img", prompt="a cat")["data"][0]["url"].endswith("cat.png")
        client.images.edit(model="img", prompt="blue", image=b"\x01\x02")
        assert client.rerank.create(model="rerank", query="q", documents=["a", "b"])["results"][0]["index"] == 1
        assert client.completions.create(model="legacy", prompt="Once")["choices"][0]["text"] == "Once"
    finally:
        client.close()
        server.close()


def test_async_chat() -> None:
    def handler(request, body: bytes):
        return 200, {"choices": [{"message": {"role": "assistant", "content": "async"}}]}, {}, None

    async def run() -> None:
        server = serve(handler)
        client = AsyncWowRouter(api_key="sk-test", base_url=server.url, max_retries=0)
        try:
            completion = await client.chat.completions.create(model="m", messages=[{"role": "user", "content": "hi"}])
            assert completion.choices[0]["message"]["content"] == "async"
        finally:
            await client.aclose()
            server.close()

    asyncio.run(run())
