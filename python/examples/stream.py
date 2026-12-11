"""Streaming chat completion.

WOWROUTER_API_KEY=sk-ar-v1-... python examples/stream.py
"""

from wowrouter import WowRouter, collect_chat_text

client = WowRouter()
stream = client.chat.completions.create(
    model="wowrouter/wow-flash-free",
    messages=[{"role": "user", "content": "Write a haiku about routers."}],
    stream=True,
    stream_options={"include_usage": True},
)
print(collect_chat_text(stream))
print("generation", stream.meta.generation_id)
client.close()
