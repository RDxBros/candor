import assert from "node:assert/strict";
import test from "node:test";
import { generateWithFallback, listTextModels, modelChain, probeModelChain, retryDelayMs } from "./gemini-config.js";

test("model discovery paginates, filters text generation, and builds a stable fallback chain", async () => {
  const pages = [
    { models: [
      { name: "models/gemini-3.1-flash-lite", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.8-flash-tts", supportedGenerationMethods: ["generateContent"] }
    ], nextPageToken: "next" },
    { models: [
      { name: "models/gemini-3.5-flash", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.5-flash-lite", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-2.5-pro", supportedGenerationMethods: ["countTokens"] }
    ] }
  ];
  let calls = 0;
  const names = await listTextModels("test-key", { fetchImpl: async () => new Response(JSON.stringify(pages[calls++]), { status: 200 }) });
  assert.equal(calls, 2);
  assert.deepEqual(modelChain(names, {}), ["gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite"]);
  assert.deepEqual(modelChain(names, { GEMINI_MODEL: "gemini-3.8-flash" })[0], "gemini-3.8-flash");
});

test("startup probes remove 404 models and fill the chain with the next stable Flash", async () => {
  const available = ["gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.6-flash"];
  const result = await probeModelChain("test-key", available, { env: {}, fetchImpl: async (url, options) => {
    assert.equal(JSON.parse(options.body).contents[0].parts[0].text, "Reply OK.");
    return new Response("", { status: url.includes("3.8-flash") ? 404 : 200 });
  } });
  assert.deepEqual(result.chain, ["gemini-3.1-flash-lite", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.6-flash"]);
  assert.deepEqual(result.probes.map(({ status }) => status), [200, 404, 200, 200, 200]);
});

test("retry delays honor Retry-After and add bounded jitter to exponential backoff", () => {
  assert.equal(retryDelayMs(new Response("", { status: 503, headers: { "Retry-After": "7" } }), 1), 7000);
  assert.equal(retryDelayMs(null, 1, { random: () => 0.5 }), 2000);
  assert.equal(retryDelayMs(null, 2, { random: () => 0.5 }), 4000);
  assert.equal(retryDelayMs(null, 5, { random: () => 0.5 }), 32000);
});

test("a 503 followed by success stays on the same model", async () => {
  const events = []; const waits = []; let calls = 0;
  const result = await generateWithFallback({}, "test", ["gemini-3.1-flash-lite", "gemini-3.8-flash"], {
    fetchImpl: async () => ++calls === 1 ? new Response("{}", { status: 503, headers: { "Retry-After": "3" } }) : new Response('{"ok":true}', { status: 200 }),
    sleep: async (ms) => waits.push(ms), onAttempt: (event) => events.push(event)
  });
  assert.equal(result.model, "gemini-3.1-flash-lite");
  assert.deepEqual(waits, [3000]);
  assert.deepEqual(events.map(({ status }) => status), [503, 200]);
});

test("five failed retries move to the next model without exposing error bodies", async () => {
  const events = []; let calls = 0;
  const result = await generateWithFallback({}, "test", ["gemini-3.1-flash-lite", "gemini-3.8-flash"], {
    fetchImpl: async () => ++calls <= 5 ? new Response("secret-looking provider body", { status: 503, headers: { "Retry-After": "0" } }) : new Response('{"ok":true}', { status: 200 }),
    sleep: async () => {}, onAttempt: (event) => events.push(event)
  });
  assert.equal(result.model, "gemini-3.8-flash");
  assert.equal(calls, 6);
  assert.deepEqual(events.map(({ attempt }) => attempt), [1, 2, 3, 4, 5, 1]);
  await assert.rejects(() => generateWithFallback({}, "test", ["gemini-3.1-flash-lite"], {
    fetchImpl: async () => new Response("secret-looking provider body", { status: 503, headers: { "Retry-After": "0" } }), sleep: async () => {}
  }), (error) => error.message.includes("HTTP 503") && !error.message.includes("secret-looking"));
});
