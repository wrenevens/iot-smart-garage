const test = require("node:test");
const assert = require("node:assert/strict");
const chat = require("../node-red/chat.cjs");
const flows = require("../node-red/flows.json");
const AsyncFunction = (async () => {}).constructor;

const history24h = {
  status: "available",
  hours: 24,
  count: 2,
  periodStart: "2026-12-14T12:00:00Z",
  periodEnd: "2026-12-15T12:00:00Z",
  minTemp: 29,
  maxTemp: 39,
  meanTemp: 34,
  hotCount: 1,
  hourly: [
    { at: "2026-12-15T10:00:00Z", count: 1, meanTemp: 29 },
    { at: "2026-12-15T11:00:00Z", count: 1, meanTemp: 39 },
  ],
};

test("Ngữ cảnh phân biệt số đo hiện tại, lịch sử một giờ và 24 giờ", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  const state = {
    env: { at: now - 90000, temp: 41, hum: 50 },
    entry: { at: now - 2000, error: "no_echo" },
    forecast: { at: now - 600000, values: [40, 41, 42, 43, 44, 45] },
    history: [{ at: now - 60000, temp: 32 }],
  };
  const context = chat.buildChatContext(state, now, history24h);
  assert.equal(context.environment.status, "stale");
  assert.equal(context.environment.values, undefined);
  assert.equal(context.entry.status, "error");
  assert.equal(context.forecast.status, "stale");
  assert.equal(context.recentHistory.count, 1);
  assert.deepEqual(context.recordedHistory24h, history24h);
  assert.equal(context.deviceOnline, null);
});

test("Mọi câu hỏi đều nhận lịch sử 24 giờ trước khi gửi tới Gemini", async () => {
  const node = flows.find((item) => item.id === "garage_dispatch");
  const run = new AsyncFunction("msg", "global", "env", node.func);
  let reads = 0;
  const global = {
    get: (key) =>
      ({
        garage19: {},
        garageChat: chat,
        garageBackend: {
          async summarizeRecentDay() {
            reads++;
            return history24h;
          },
        },
      })[key],
  };
  const env = {
    get: (key) =>
      ({ GEMINI_API_KEY: "test-key", GEMINI_MODEL: "test-model" })[key],
  };
  for (const question of [
    "Dữ liệu bạn đang có",
    "24 giờ qua",
    "Nhiệt độ cao nhất là bao nhiêu?",
  ]) {
    const result = await run(
      {
        action: "chat",
        statusCode: 200,
        payload: { id: "user", email: "user@example.com" },
        input: { question },
      },
      global,
      env,
    );
    assert.deepEqual(result.slice(0, 2), [null, null]);
    assert.equal(result[2].payload.contents[0].parts[0].text, question);
    const prompt = result[2].payload.system_instruction.parts[0].text;
    assert.match(prompt, /"recordedHistory24h":\{"status":"available"/);
    assert.match(prompt, /"maxTemp":39/);
    assert.doesNotMatch(prompt, /user@example.com|test-key/);
  }
  assert.equal(reads, 3);
});

test("Lỗi Supabase được nạp là unavailable, không bị coi là không có bản ghi", async () => {
  const node = flows.find((item) => item.id === "garage_dispatch");
  const run = new AsyncFunction("msg", "global", "env", node.func);
  const result = await run(
    {
      action: "chat",
      statusCode: 200,
      payload: { id: "user", email: "user@example.com" },
      input: { question: "24 giờ qua" },
    },
    {
      get: (key) =>
        ({
          garage19: {},
          garageChat: chat,
          garageBackend: {
            async summarizeRecentDay() {
              throw Error("offline");
            },
          },
        })[key],
    },
    {
      get: (key) =>
        ({ GEMINI_API_KEY: "test-key", GEMINI_MODEL: "test-model" })[key],
    },
  );
  assert.match(
    result[2].payload.system_instruction.parts[0].text,
    /"recordedHistory24h":\{"status":"unavailable"/,
  );
});

test("Flow chỉ trả câu trả lời Gemini khi HTTP thành công và nội dung hoàn chỉnh", () => {
  const node = flows.find((item) => item.id === "garage_answer");
  const run = new Function("msg", node.func);
  const payload = {
    candidates: [
      {
        finishReason: "STOP",
        content: { parts: [{ text: "  Nhiệt độ là 31°C.  " }] },
      },
    ],
  };
  const success = run({ statusCode: 200, payload });
  assert.deepEqual(success.payload, { answer: "Nhiệt độ là 31°C." });
  assert.equal(success.statusCode, 200);
  for (const [statusCode, finishReason] of [
    [429, "STOP"],
    [200, "MAX_TOKENS"],
  ]) {
    const result = run({
      statusCode,
      payload: { candidates: [{ ...payload.candidates[0], finishReason }] },
    });
    assert.equal(result.statusCode, 502);
    assert.ok(result.payload.error);
  }
});
