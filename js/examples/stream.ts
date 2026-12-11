/**
 * Streaming chat completion.
 *
 *   WOWROUTER_API_KEY=sk-ar-v1-... npx tsx examples/stream.ts
 */
import { collectChatText, WowRouter } from "../src/index.js";

const client = new WowRouter();

const stream = await client.chat.completions.create({
  model: "wowrouter/wow-flash-free",
  messages: [{ role: "user", content: "Write a haiku about routers." }],
  stream: true,
  stream_options: { include_usage: true },
});

process.stdout.write(await collectChatText(stream));
process.stdout.write("\n");
console.error("generation", stream.meta.generationId);
