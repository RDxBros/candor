export const DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite";
export const PREFERRED_GEMINI_MODELS = ["gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.5-flash"];
const BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

export function getGeminiModel() {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function modelChain(available, env = process.env, limit = 4) {
  const names = new Set(available);
  const override = (env.GEMINI_MODEL_CHAIN ?? env.GEMINI_MODEL ?? "")
    .split(",").map((name) => name.trim().replace(/^models\//u, "")).filter(Boolean);
  const stableFlash = available.filter((name) => /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/u.test(name) && !name.startsWith("gemini-2.5-"));
  const preferred = [...override, ...PREFERRED_GEMINI_MODELS, ...stableFlash];
  return [...new Set(preferred)].filter((name) => names.has(name)).slice(0, limit);
}

export async function probeModelChain(apiKey, available, { fetchImpl = fetch, env = process.env, maxModels = 4 } = {}) {
  const chain = [];
  const probes = [];
  for (const model of modelChain(available, env, available.length)) {
    if (chain.length === maxModels) break;
    let status;
    try {
      const response = await fetchImpl(`${BASE_URL}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST", signal: AbortSignal.timeout(12_000),
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({ contents: [{ parts: [{ text: "Reply OK." }] }], generationConfig: { maxOutputTokens: 16 } })
      });
      status = response.status;
    } catch { status = "network"; }
    probes.push({ model, status });
    if (status !== 404) chain.push(model);
  }
  return { chain, probes };
}

export async function listTextModels(apiKey, { fetchImpl = fetch } = {}) {
  const names = new Set();
  let token = "";
  do {
    const url = new URL(BASE_URL);
    url.searchParams.set("pageSize", "1000");
    if (token) url.searchParams.set("pageToken", token);
    const response = await fetchImpl(url, { headers: { "x-goog-api-key": apiKey }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`Gemini model listing failed (HTTP ${response.status})`);
    const data = await response.json();
    for (const item of data.models ?? []) {
      const name = item.name?.replace(/^models\//u, "");
      if (/^gemini-/u.test(name ?? "") && item.supportedGenerationMethods?.includes("generateContent") &&
        !/(?:image|tts|transcribe|audio|omni|robotics|computer-use|nano-banana)/iu.test(name)) names.add(name);
    }
    token = data.nextPageToken ?? "";
  } while (token);
  return [...names];
}

export function retryDelayMs(response, failedAttempt, { now = Date.now, random = Math.random } = {}) {
  const header = response?.headers?.get("retry-after");
  if (header !== null && header !== undefined) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - now());
  }
  return Math.round(Math.min(2_000 * 2 ** (failedAttempt - 1), 32_000) * (0.8 + random() * 0.4));
}

export async function generateWithFallback(body, apiKey, chain, {
  fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random = Math.random, maxAttempts = 5, timeoutMs = 90_000, onAttempt = () => {}, validatePayload = (payload) => payload
} = {}) {
  const failures = [];
  let groundingError;
  let validationError;
  for (const model of chain) {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let response;
      try {
        response = await fetchImpl(`${BASE_URL}/${encodeURIComponent(model)}:generateContent`, {
          method: "POST", signal: AbortSignal.timeout(timeoutMs),
          headers: { "content-type": "application/json", "x-goog-api-key": apiKey }, body: JSON.stringify(body)
        });
      } catch {
        onAttempt({ model, attempt, status: "network" });
        failures.push({ model, status: "network" });
        if (attempt < maxAttempts) await sleep(retryDelayMs(null, attempt, { random }));
        continue;
      }
      onAttempt({ model, attempt, status: response.status });
      if (response.ok) {
        let payload;
        try {
          payload = await response.json();
        } catch { failures.push({ model, status: "invalid-json" }); break; }
        try { return { payload, value: validatePayload(payload), model }; }
        catch (error) {
          validationError = error;
          if (/^unsupported context phrase in /u.test(error?.message ?? "")) groundingError = error;
          failures.push({ model, status: "invalid-output" }); break;
        }
      }
      failures.push({ model, status: response.status });
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      if (!retryable || attempt === maxAttempts) break;
      await sleep(retryDelayMs(response, attempt, { random }));
    }
  }
  const error = groundingError ?? new Error(`Gemini models failed: ${failures.map(({ model, status }) => `${model} HTTP ${status}`).join(", ")}`);
  error.failures = failures;
  if (validationError) error.validationRule = validationError.message;
  throw error;
}
