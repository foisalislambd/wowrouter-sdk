"""Chat completion with tools, JSON output, and routing fields.

WOWROUTER_API_KEY=sk-ar-v1-... python examples/chat.py
"""

from wowrouter import WowRouter

client = WowRouter()
completion = client.chat.completions.create(
    model="wowrouter/wow-flash-free",
    messages=[{"role": "user", "content": "Say hello in one sentence."}],
    response_format={"type": "json_object"},
    provider={"order": ["openai"], "allow_fallbacks": True},
    models=["wowrouter/wow-flash-free"],
    route="fallback",
)
print(completion.choices[0]["message"]["content"])
print("request", completion._meta.request_id, "cost", completion._meta.cost)
client.close()
