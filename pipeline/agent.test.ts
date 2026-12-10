import assert from "node:assert/strict";
import test from "node:test";
import { buildUserContent } from "./agent";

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
