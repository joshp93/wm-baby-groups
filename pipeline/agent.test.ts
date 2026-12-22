import assert from "node:assert/strict";
import test from "node:test";
import { agentConfigFromEnv, buildUserContent, parseAgentRecords, toTokenUsage } from "./agent";
import { isPermanent } from "./errors";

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

test("turns a printed date into a one-off session", () => {
  const records = parseAgentRecords(
    JSON.stringify({
      records: [
        {
          title: "Paediatric First Aid",
          venueName: "Tipton College",
          postcode: "DY4 7NR",
          schedule: {
            days: [],
            slots: [{ start: "17:00", end: "19:30" }],
            date: "2027-01-12",
          },
        },
      ],
    }),
  );

  assert.equal(records.length, 1);
  assert.deepEqual(records[0].schedule, {
    days: [],
    slots: [{ start: "17:00", end: "19:30" }],
    oneOff: "2027-01-12T17:00",
  });
});

test("accepts JSON wrapped in a code fence", () => {
  const records = parseAgentRecords(
    '```json\n{"records":[{"title":"Baby Club","venueName":"Hub"}]}\n```',
  );

  assert.equal(records[0].title, "Baby Club");
  assert.equal(records[0].schedule, null);
});

test("maps a monthly rule onto the schedule model", () => {
  const records = parseAgentRecords(
    JSON.stringify({
      records: [
        {
          title: "Parakeet Playgroup - Monthly",
          venueName: "St Hilda's Community Room",
          postcode: "B67 5NQ",
          schedule: {
            days: [],
            slots: [{ start: "09:30", end: "11:15" }],
            monthly: { nth: 2, weekday: "FR" },
          },
        },
      ],
    }),
  );

  const schedule = records[0].schedule;
  assert.deepEqual(schedule, {
    days: [],
    slots: [{ start: "09:30", end: "11:15" }],
    monthly: { nth: 2, weekday: "FR" },
  });
});

test("drops a null end time so a start-only slot stays start-only", () => {
  const records = parseAgentRecords(
    JSON.stringify({
      records: [
        {
          title: "Sing & Sign Stage One",
          venueName: "Quaker Meeting House",
          postcode: "B30 1JB",
          schedule: {
            days: ["TH"],
            slots: [{ start: "11:00", end: null }],
          },
        },
      ],
    }),
  );

  assert.deepEqual(records[0].schedule?.slots, [{ start: "11:00" }]);
});

test("fills missing days from slotsByDay keys", () => {
  const records = parseAgentRecords(
    JSON.stringify({
      records: [
        {
          title: "babyballet Tinies",
          venueName: "WDA Dance Studio",
          postcode: "B93 0HT",
          schedule: {
            days: [],
            slotsByDay: {
              MO: [{ start: "09:30", end: "10:05" }],
              FR: [{ start: "09:30", end: "10:05" }],
            },
          },
        },
      ],
    }),
  );

  assert.deepEqual(records[0].schedule?.days, ["MO", "FR"]);
});

test("marks invalid agent output as a permanent failure", () => {
  for (const content of ["not json", '{"records":[{"title":1}]}']) {
    try {
      parseAgentRecords(content);
      assert.fail("expected an error");
    } catch (error) {
      assert.equal(isPermanent(error), true);
    }
  }
});

test("normalises the provider's usage block", () => {
  assert.deepEqual(
    toTokenUsage({
      prompt_tokens: 100,
      completion_tokens: 20,
      prompt_cache_hit_tokens: 40,
      prompt_cache_miss_tokens: 60,
    }),
    {
      promptTokens: 100,
      completionTokens: 20,
      cacheHitTokens: 40,
      cacheMissTokens: 60,
    },
  );

  assert.equal(toTokenUsage(undefined), undefined);
});
