import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import {
  APITimeoutError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  collectChatText,
  getMeta,
  InsufficientCreditsError,
  InternalServerError,
  NotFoundError,
  RateLimitError,
  WowRouter,
} from "../dist/esm/index.js";

function start(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/v1`,
        close: () =>
          new Promise((done, reject) => {
            server.closeAllConnections?.();
            server.close((error) => (error ? reject(error) : done()));
          }),
      });
    });
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJSON(res, status, body, extra = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "x-request-id": "req_test",
    "x-wowrouter-cost": "0.0012",
    "x-wowrouter-generation-id": "gen_test",
    "x-ratelimit-limit-requests": "60",
    "x-ratelimit-remaining-requests": "59",
    ...extra,
  });
  res.end(payload);
}

test("chat completion sends auth, routing, tools, vision, and metadata", async () => {
  let recorded;
  const server = await start(async (req, res) => {
    recorded = {
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization,
      extra: req.headers["x-client"],
      requestId: req.headers["x-request-id"],
      body: JSON.parse((await readBody(req)).toString() || "{}"),
    };
    sendJSON(res, 200, {
      id: "chatcmpl_1",
      choices: [{ message: { role: "assistant", content: "Hello" }, finish_reason: "stop" }],
    });
  });
  try {
    const client = new WowRouter({
      apiKey: "sk-test",
      baseURL: server.url,
      defaultHeaders: { "X-Client": "unit" },
      initialRetryDelayMs: 1,
    });
    const completion = await client.chat.completions.create(
      {
        model: "auto/cheap",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "What is this?" },
              { type: "image_url", image_url: { url: "data:image/png;base64,aaaa" } },
            ],
          },
        ],
        tools: [{ type: "function", function: { name: "ping", parameters: { type: "object" } } }],
        tool_choice: "auto",
        response_format: { type: "json_object" },
        provider: { order: ["anthropic", "openai"], allow_fallbacks: true },
        models: ["wowrouter/wow-flash-free"],
        route: "fallback",
      },
      { requestId: "req_client", headers: { "X-Client": "override" } },
    );
    assert.equal(completion.choices[0].message.content, "Hello");
    assert.equal(recorded.authorization, "Bearer sk-test");
    assert.equal(recorded.extra, "override");
    assert.equal(recorded.requestId, "req_client");
    assert.equal(recorded.body.model, "auto/cheap");
    assert.equal(recorded.body.tools[0].function.name, "ping");
    assert.equal(recorded.body.response_format.type, "json_object");
    assert.deepEqual(recorded.body.provider.order, ["anthropic", "openai"]);
    assert.deepEqual(recorded.body.models, ["wowrouter/wow-flash-free"]);
    assert.equal(recorded.body.messages[0].content[1].type, "image_url");
    const meta = getMeta(completion);
    assert.equal(meta.requestId, "req_test");
    assert.equal(meta.cost, "0.0012");
    assert.equal(meta.generationId, "gen_test");
    assert.equal(meta.rateLimit.limitRequests, 60);
    assert.equal(JSON.stringify(completion).includes("_meta"), false);
  } finally {
    await server.close();
  }
});

test("streams SSE chat chunks until DONE", async () => {
  let release;
  const opened = new Promise((resolve) => {
    release = resolve;
  });
  const server = await start(async (_req, res) => {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "x-request-id": "req_stream",
    });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hel" } }] })}\n\n`);
    await opened;
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "lo" } }] })}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
  });
  try {
    const client = new WowRouter({ apiKey: "sk-test", baseURL: server.url, maxRetries: 0 });
    const stream = await client.chat.completions.create({
      model: "wowrouter/wow-flash-free",
      messages: [{ role: "user", content: "hi" }],
      stream: true,
    });
    const iterator = stream[Symbol.asyncIterator]();
    const first = await iterator.next();
    assert.equal(first.value.choices[0].delta.content, "Hel");
    release();
    assert.equal(await collectChatText({ [Symbol.asyncIterator]: () => iterator }), "lo");
    assert.equal(stream.meta.requestId, "req_stream");
  } finally {
    await server.close();
  }
});

test("maps auth, credits, bad request, and not found errors", async () => {
  const cases = [
    [
      401,
      { error: { message: "bad key", type: "authentication_error", code: "invalid_api_key" } },
      AuthenticationError,
    ],
    [
      402,
      { error: { message: "empty", type: "insufficient_quota", code: "insufficient_credits" } },
      InsufficientCreditsError,
    ],
    [
      400,
      { error: { message: "no model", type: "invalid_request_error", code: "model_required" } },
      BadRequestError,
    ],
    [
      404,
      { error: { message: "missing", type: "invalid_request_error", code: "model_not_found" } },
      NotFoundError,
    ],
  ];
  for (const [status, body, ctor] of cases) {
    const server = await start((_req, res) => sendJSON(res, status, body));
    try {
      const client = new WowRouter({ apiKey: "sk-test", baseURL: server.url, maxRetries: 0 });
      await assert.rejects(
        () => client.embeddings.create({ model: "m", input: "hi" }),
        (error) => {
          assert.ok(error instanceof ctor);
          assert.equal(error.code, body.error.code);
          assert.equal(error.requestId, "req_test");
          return true;
        },
      );
    } finally {
      await server.close();
    }
  }
});

test("retries 429 using Retry-After then succeeds", async () => {
  let hits = 0;
  const server = await start((_req, res) => {
    hits += 1;
    if (hits === 1) {
      sendJSON(
        res,
        429,
        { error: { message: "slow down", code: "rate_limit_exceeded" } },
        { "retry-after": "0" },
      );
      return;
    }
    sendJSON(res, 200, { data: [{ index: 0, embedding: [0.1] }] });
  });
  try {
    const client = new WowRouter({
      apiKey: "sk-test",
      baseURL: server.url,
      maxRetries: 2,
      initialRetryDelayMs: 1,
    });
    const result = await client.embeddings.create({ model: "embed", input: "hello" });
    assert.equal(result.data[0].embedding[0], 0.1);
    assert.equal(hits, 2);
  } finally {
    await server.close();
  }
});

test("does not retry a 400 and gives up on repeated 502", async () => {
  let badHits = 0;
  const bad = await start((_req, res) => {
    badHits += 1;
    sendJSON(res, 400, { error: { message: "bad", code: "invalid_json" } });
  });
  let serverHits = 0;
  const serverError = await start((_req, res) => {
    serverHits += 1;
    sendJSON(
      res,
      502,
      { error: { message: "upstream", code: "upstream_error" } },
      { "retry-after": "0" },
    );
  });
  try {
    const client = new WowRouter({ apiKey: "sk-test", baseURL: bad.url, maxRetries: 3 });
    await assert.rejects(() => client.moderations.create({ input: "x" }), BadRequestError);
    assert.equal(badHits, 1);
    const retrying = new WowRouter({
      apiKey: "sk-test",
      baseURL: serverError.url,
      maxRetries: 2,
      initialRetryDelayMs: 1,
    });
    await assert.rejects(
      () => retrying.responses.create({ model: "m", input: "hi" }),
      InternalServerError,
    );
    assert.equal(serverHits, 3);
  } finally {
    await bad.close();
    await serverError.close();
  }
});

test("missing api key fails before the request", async () => {
  const previous = process.env.WOWROUTER_API_KEY;
  delete process.env.WOWROUTER_API_KEY;
  try {
    const client = new WowRouter({ baseURL: "http://127.0.0.1:9/v1" });
    await assert.rejects(() => client.models.list(), AuthenticationError);
  } finally {
    if (previous === undefined) delete process.env.WOWROUTER_API_KEY;
    else process.env.WOWROUTER_API_KEY = previous;
  }
});

test("reads the API key from the environment", async () => {
  const previous = process.env.WOWROUTER_API_KEY;
  process.env.WOWROUTER_API_KEY = "sk-from-env";
  let authorization = "";
  const server = await start((req, res) => {
    authorization = req.headers.authorization;
    sendJSON(res, 200, { object: "list", data: [] });
  });
  try {
    const client = new WowRouter({ baseURL: server.url });
    await client.models.list();
    assert.equal(authorization, "Bearer sk-from-env");
  } finally {
    await server.close();
    if (previous === undefined) delete process.env.WOWROUTER_API_KEY;
    else process.env.WOWROUTER_API_KEY = previous;
  }
});

test("aborts an in-flight request and times out", async () => {
  const hanging = await start(() => {
    // leave the socket open
  });
  try {
    const controller = new AbortController();
    const client = new WowRouter({
      apiKey: "sk-test",
      baseURL: hanging.url,
      maxRetries: 0,
      timeout: 5_000,
    });
    const pending = client.generations.retrieve("gen_1", { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, APIUserAbortError);

    const slow = new WowRouter({
      apiKey: "sk-test",
      baseURL: hanging.url,
      maxRetries: 0,
      timeout: 50,
    });
    await assert.rejects(() => slow.generations.retrieve("gen_2"), APITimeoutError);
  } finally {
    await hanging.close();
  }
});

test("filters and paginates models and loads a generation", async () => {
  const models = [
    { id: "m-text", modality: "text", object: "model" },
    { id: "m-video", modality: "video", object: "model" },
    { id: "m-stt", modality: "stt", object: "model" },
  ];
  const server = await start((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname.endsWith("/generation")) {
      assert.equal(url.searchParams.get("id"), "gen_test");
      sendJSON(res, 200, { id: "gen_test", total_cost: 0.02 });
      return;
    }
    sendJSON(res, 200, { object: "list", data: models });
  });
  try {
    const client = new WowRouter({ apiKey: "sk-test", baseURL: server.url });
    const text = await client.models.list({ type: "text" });
    assert.deepEqual(
      text.data.map((model) => model.id),
      ["m-text"],
    );
    const found = await client.models.retrieve("m-video");
    assert.equal(found.modality, "video");
    await assert.rejects(() => client.models.retrieve("missing"), NotFoundError);
    const pages = [];
    for await (const page of client.models.pages({ pageSize: 2 }))
      pages.push(page.data.map((model) => model.id));
    assert.deepEqual(pages, [["m-text", "m-video"], ["m-stt"]]);
    const generation = await client.generations.retrieve("gen_test");
    assert.equal(generation.total_cost, 0.02);
  } finally {
    await server.close();
  }
});

test("video create, wait, and download", async () => {
  let polls = 0;
  const server = await start(async (req, res) => {
    if (req.method === "POST" && req.url.endsWith("/videos")) {
      const body = JSON.parse((await readBody(req)).toString());
      assert.equal(body.prompt, "waves");
      assert.equal(body.seconds, "4");
      sendJSON(res, 200, { id: "vid_1", status: "queued" });
      return;
    }
    if (req.url.endsWith("/content")) {
      res.writeHead(200, { "content-type": "video/mp4", "x-request-id": "req_video" });
      res.end(Buffer.from("mp4-bytes"));
      return;
    }
    polls += 1;
    sendJSON(res, 200, { id: "vid_1", status: polls < 2 ? "in_progress" : "completed" });
  });
  try {
    const client = new WowRouter({ apiKey: "sk-test", baseURL: server.url, maxRetries: 0 });
    const created = await client.videos.create({
      model: "wowrouter/wow-video",
      prompt: "waves",
      seconds: "4",
    });
    const done = await client.videos.wait(created.id, { pollIntervalMs: 5, timeoutMs: 2_000 });
    assert.equal(done.status, "completed");
    const bytes = await client.videos.download(created.id);
    assert.equal(Buffer.from(bytes).toString(), "mp4-bytes");
    assert.equal(getMeta(bytes).requestId, "req_video");
  } finally {
    await server.close();
  }
});

test("multipart transcription and speech bytes", async () => {
  const server = await start(async (req, res) => {
    if (req.url.endsWith("/audio/speech")) {
      res.writeHead(200, { "content-type": "audio/mpeg", "x-request-id": "req_audio" });
      res.end(Buffer.from("audio"));
      return;
    }
    const raw = await readBody(req);
    assert.match(raw.toString("latin1"), /hello\.mp3/);
    assert.match(raw.toString("latin1"), /name="model"/);
    assert.equal(req.headers["content-type"].includes("multipart/form-data"), true);
    sendJSON(res, 200, { text: "hello world" });
  });
  try {
    const client = new WowRouter({ apiKey: "sk-test", baseURL: server.url });
    const speech = await client.audio.speech({ model: "tts", input: "Hello", voice: "alloy" });
    assert.equal(Buffer.from(speech).toString(), "audio");
    const transcript = await client.audio.transcriptions.create({
      model: "stt",
      file: new TextEncoder().encode("fake-audio"),
      filename: "hello.mp3",
      language: "en",
    });
    assert.equal(transcript.text, "hello world");
  } finally {
    await server.close();
  }
});

test("messages, images, rerank, and legacy completions", async () => {
  const seen = [];
  const server = await start(async (req, res) => {
    const contentType = String(req.headers["content-type"] ?? "");
    const raw = req.method === "GET" ? Buffer.alloc(0) : await readBody(req);
    const body = contentType.includes("application/json")
      ? JSON.parse(raw.toString() || "{}")
      : null;
    seen.push({ url: req.url, anthropic: req.headers["anthropic-version"], body, contentType });
    sendJSON(res, 200, { ok: true, data: [{ url: "https://example.test/cat.png" }] });
  });
  try {
    const client = new WowRouter({ apiKey: "sk-test", baseURL: server.url });
    await client.messages.create({
      model: "wowrouter/wow-flash-free",
      max_tokens: 32,
      messages: [{ role: "user", content: "Hello" }],
    });
    await client.images.generate({ model: "img", prompt: "a cat" });
    await client.images.edit({
      model: "img",
      prompt: "make it blue",
      image: new Uint8Array([1, 2, 3]),
    });
    await client.rerank.create({ model: "rerank", query: "q", documents: ["a", "b"], top_n: 1 });
    await client.completions.create({ model: "legacy", prompt: "Once" });
    assert.equal(seen[0].anthropic, "2023-06-01");
    assert.equal(seen[0].url.endsWith("/messages"), true);
    assert.equal(seen[1].body.prompt, "a cat");
    assert.equal(seen[2].url.endsWith("/images/edits"), true);
    assert.equal(seen[3].body.documents[1], "b");
    assert.equal(seen[4].body.prompt, "Once");
    assert.match(seen[2].contentType, /multipart\/form-data/);
  } finally {
    await server.close();
  }
});

test("rate limit error exposes retry-after when retries are disabled", async () => {
  const server = await start((_req, res) => {
    sendJSON(
      res,
      429,
      { error: { message: "slow down", code: "rate_limit_exceeded" } },
      { "retry-after": "2" },
    );
  });
  try {
    const client = new WowRouter({ apiKey: "sk-test", baseURL: server.url, maxRetries: 0 });
    await assert.rejects(
      () => client.chat.completions.create({ model: "m", messages: [] }),
      (error) => {
        assert.ok(error instanceof RateLimitError);
        assert.equal(error.retryAfterMs, 2000);
        return true;
      },
    );
  } finally {
    await server.close();
  }
});
