/**
 * Create a video job, wait until it finishes, and save the file.
 *
 *   WOWROUTER_API_KEY=sk-ar-v1-... npx tsx examples/video.ts
 */
import { writeFile } from "node:fs/promises";
import { WowRouter } from "../src/index.js";

const client = new WowRouter({ timeout: 120_000 });

const job = await client.videos.create({
  model: "wowrouter/wow-video",
  prompt: "Waves rolling onto a beach at sunset",
  seconds: "4",
});

const done = await client.videos.wait(job.id, { pollIntervalMs: 2000 });
if (done.status !== "completed") {
  throw new Error(`Video job ${job.id} ended with status ${done.status}`);
}

const bytes = await client.videos.download(job.id);
await writeFile("video.mp4", bytes);
console.log(`wrote video.mp4 (${bytes.byteLength} bytes)`);
