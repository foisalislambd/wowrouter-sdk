from __future__ import annotations

from dataclasses import dataclass
from typing import Optional


@dataclass
class SSEEvent:
    event: Optional[str]
    data: str


class SSEDecoder:
    """Incremental Server-Sent Events parser."""

    def __init__(self) -> None:
        self._buffer = ""

    def decode(self, chunk: str) -> list[SSEEvent]:
        self._buffer += chunk.replace("\r\n", "\n").replace("\r", "\n")
        events: list[SSEEvent] = []
        while "\n\n" in self._buffer:
            raw, self._buffer = self._buffer.split("\n\n", 1)
            event = _parse_event(raw)
            if event is not None:
                events.append(event)
        return events

    def flush(self) -> list[SSEEvent]:
        if not self._buffer.strip():
            self._buffer = ""
            return []
        event = _parse_event(self._buffer)
        self._buffer = ""
        return [event] if event is not None else []


def _parse_event(raw: str) -> Optional[SSEEvent]:
    event_name: Optional[str] = None
    data: list[str] = []
    for line in raw.split("\n"):
        if not line or line.startswith(":"):
            continue
        field, _, value = line.partition(":")
        if value.startswith(" "):
            value = value[1:]
        if field == "event":
            event_name = value
        elif field == "data":
            data.append(value)
    if not data:
        return None
    return SSEEvent(event=event_name, data="\n".join(data))
