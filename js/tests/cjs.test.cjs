const assert = require("node:assert/strict");
const test = require("node:test");
const { WowRouter, AuthenticationError } = require("../dist/cjs/index.js");

test("commonjs build exports the client", () => {
  const client = new WowRouter({ apiKey: "sk-test", baseURL: "https://api.wowrouter.org/v1" });
  assert.equal(typeof client.chat.completions.create, "function");
  assert.equal(typeof client.videos.wait, "function");
  assert.equal(AuthenticationError.name, "AuthenticationError");
});
