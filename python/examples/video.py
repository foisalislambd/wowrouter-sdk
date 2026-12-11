"""Create a video job, wait for it, and save the file.

WOWROUTER_API_KEY=sk-ar-v1-... python examples/video.py
"""

from wowrouter import WowRouter

client = WowRouter(timeout=120)
job = client.videos.create(
    model="wowrouter/wow-video",
    prompt="Waves rolling onto a beach at sunset",
    seconds="4",
)
done = client.videos.wait(job["id"], poll_interval=2)
if done["status"] != "completed":
    raise SystemExit(f"video {job['id']} ended with status {done['status']}")
data = client.videos.download(job["id"])
with open("video.mp4", "wb") as handle:
    handle.write(data)
print(f"wrote video.mp4 ({len(data)} bytes)")
client.close()
