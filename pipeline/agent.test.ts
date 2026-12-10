import assert from "node:assert/strict";
import test from "node:test";
import { agentConfigFromEnv, buildUserContent } from "./agent";

test("treats a blank key as unconfigured", () => {
  const original = process.env.WM_AGENT_API_KEY;
  process.env.WM_AGENT_API_KEY = "   ";
  assert.equal(agentConfigFromEnv(), null);
  process.env.WM_AGENT_API_KEY = original;
});

test("trims whitespace, including a trailing newline from a secret", () => {
  const original = {
    key: process.env.WM_AGENT_API_KEY,
    model: process.env.WM_AGENT_MODEL,
    base: process.env.WM_AGENT_BASE_URL,
  };

  process.env.WM_AGENT_API_KEY = "  abc123\n";
  process.env.WM_AGENT_MODEL = " deepseek-chat\n";
  process.env.WM_AGENT_BASE_URL = "https://api.deepseek.com/v1/\n";

  const config = agentConfigFromEnv();
  assert.equal(config?.apiKey, "abc123");
  assert.equal(config?.model, "deepseek-chat");
  assert.equal(config?.baseUrl, "https://api.deepseek.com/v1");

  process.env.WM_AGENT_API_KEY = original.key;
  process.env.WM_AGENT_MODEL = original.model;
  process.env.WM_AGENT_BASE_URL = original.base;
});

test("sends a plain string when there are no images", () => {
  const content = buildUserContent("hello", []);
  assert.equal(content, "hello");
});

test("sends text plus image parts when images are present", () => {
  const content = buildUserContent("hello", ["data:image/jpeg;base64,AAA"]);
  assert.ok(Array.isArray(content));
  assert.deepEqual(content[0], { type: "text", text: "hello" });
  assert.deepEqual(content[1], {
    type: "image_url",
    image_url: { url: "data:image/jpeg;base64,AAA" },
  });
});

test("keeps every image in order", () => {
  const content = buildUserContent("hello", [
    "data:image/jpeg;base64,AAA",
    "data:image/png;base64,BBB",
  ]);
  assert.ok(Array.isArray(content));
  assert.equal(content.length, 3);
  assert.equal(
    content[2].type === "image_url" ? content[2].image_url.url : null,
    "data:image/png;base64,BBB",
  );
});
