# wowrouter

Official Python SDK for the [WowRouter](https://wowrouter.org) hosted AI gateway (`https://api.wowrouter.org/v1`).

Requires Python 3.9+. HTTP is [httpx](https://www.python-httpx.org/). The package is typed (`py.typed`) and ships a synchronous client plus an async client with the same resources.

```bash
pip install wowrouter
```

```python
from wowrouter import WowRouter, collect_chat_text

client = WowRouter()  # api_key defaults to WOWROUTER_API_KEY
completion = client.chat.completions.create(
    model="wowrouter/wow-flash-free",
    messages=[{"role": "user", "content": "Hello!"}],
    tools=[
        {
            "type": "function",
            "function": {
                "name": "get_weather",
                "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]},
            },
        }
    ],
    tool_choice="auto",
    response_format={"type": "json_object"},
    provider={"order": ["openai", "anthropic"], "allow_fallbacks": True},
    models=["wowrouter/wow-flash-free"],
    route="fallback",
)
print(completion.choices[0]["message"]["content"])
print(completion._meta.request_id, completion._meta.cost)

stream = client.chat.completions.create(
    model="auto/fast",
    messages=[
        {
            "role": "user",
            "content": [
                {"type": "text", "text": "Describe this image."},
                {"type": "image_url", "image_url": {"url": "https://example.com/cat.png"}},
            ],
        }
    ],
    stream=True,
    stream_options={"include_usage": True},
)
print(collect_chat_text(stream))
```

Async usage is the same shape:

```python
import asyncio
from wowrouter import AsyncWowRouter


async def main() -> None:
    async with AsyncWowRouter() as client:
        completion = await client.chat.completions.create(
            model="wowrouter/wow-flash-free",
            messages=[{"role": "user", "content": "Hello!"}],
        )
        print(completion["choices"][0]["message"]["content"])


asyncio.run(main())
```

## Resources

| Call | Sync | Async |
| --- | --- | --- |
| Chat | `client.chat.completions.create` | `await client.chat.completions.create` |
| Responses | `client.responses.create` | same, awaited |
| Anthropic messages | `client.messages.create` | same |
| Legacy completions | `client.completions.create` | same |
| Embeddings, rerank, moderations | `client.embeddings.create` and siblings | same |
| Images | `client.images.generate`, `client.images.edit` | same |
| Speech | `client.audio.speech` returns `bytes` | same |
| Transcription / translation | `client.audio.transcriptions.create` | same |
| Video | `client.videos.create`, `retrieve`, `wait`, `download` | same |
| Models | `client.models.list(type=...)`, `retrieve`, `pages` | `pages` is an async iterator |
| Generation | `client.generations.retrieve(id)` | same |

JSON responses are dicts with attribute access (`completion.choices`) and a `_meta` attribute (`request_id`, `cost`, `generation_id`). `_meta` is not a dict key. Audio and video downloads are `bytes` subclasses with `_meta` and `content_type`.

Keyword options on a call: `timeout`, `max_retries`, `headers`, `request_id`.

`WowRouter.close()` aborts an in-flight sync request by closing the HTTP client. Cancelling an async task, or calling `aclose()`, aborts the async client. Timeouts raise `APITimeoutError`.

Retries use exponential backoff, honor `Retry-After`, and cover 408, 409, 429, and 5xx. Authentication, credit, permission, not-found, and bad-request errors are not retried.

File uploads accept `bytes` or `(filename, bytes)` / `(filename, bytes, content_type)`.

Examples: [examples/chat.py](examples/chat.py), [examples/stream.py](examples/stream.py), [examples/video.py](examples/video.py).

## Build

```bash
pip install -e ".[dev]"
ruff check .
ruff format --check .
pytest
python -m build
```

`__version__` is generated from the repository root `VERSION.md`.
