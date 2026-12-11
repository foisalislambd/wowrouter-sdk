from __future__ import annotations

from collections.abc import Iterable
from typing import Any, Optional

TYPE_ALIASES = {
    "text": ["text", "chat"],
    "chat": ["text", "chat"],
    "image": ["image"],
    "video": ["video"],
    "speech": ["speech", "tts", "audio"],
    "tts": ["speech", "tts", "audio"],
    "audio": ["audio", "speech", "tts"],
    "transcription": ["transcription", "stt"],
    "stt": ["stt", "transcription"],
    "embedding": ["embedding", "embeddings"],
    "embeddings": ["embedding", "embeddings"],
    "rerank": ["rerank"],
    "moderation": ["moderation", "moderations"],
    "moderations": ["moderation", "moderations"],
    "decision": ["decision", "decisions"],
    "decisions": ["decision", "decisions"],
}

TERMINAL_VIDEO = {"completed", "failed", "cancelled", "canceled", "error"}


def model_matches(model: dict[str, Any], type_name: str) -> bool:
    wanted = TYPE_ALIASES.get(type_name.lower(), [type_name.lower()])
    values = [model.get("modality"), model.get("type")]
    return any(isinstance(value, str) and value.lower() in wanted for value in values)


def filter_models(models: Iterable[dict[str, Any]], type_name: Optional[str]) -> list[dict[str, Any]]:
    items = list(models)
    if not type_name:
        return items
    return [model for model in items if model_matches(model, type_name)]
