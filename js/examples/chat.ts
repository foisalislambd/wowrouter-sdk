/**
 * Chat completion, including a tool call round trip and JSON schema output.
 *
 *   WOWROUTER_API_KEY=sk-ar-v1-... npx tsx examples/chat.ts
 */
import { getMeta, WowRouter } from "../src/index.js";

const client = new WowRouter();

const completion = await client.chat.completions.create({
  model: "wowrouter/wow-flash-free",
  messages: [{ role: "user", content: "Say hello in one sentence." }],
});

console.log(completion.choices[0]?.message.content);
console.log("request", getMeta(completion)?.requestId, "cost", getMeta(completion)?.cost);

const structured = await client.chat.completions.create({
  model: "wowrouter/wow-flash-free",
  messages: [{ role: "user", content: "Extract the city from: I live in Lisbon." }],
  response_format: {
    type: "json_schema",
    json_schema: {
      name: "city",
      strict: true,
      schema: {
        type: "object",
        properties: { city: { type: "string" } },
        required: ["city"],
        additionalProperties: false,
      },
    },
  },
});

console.log(structured.choices[0]?.message.content);
