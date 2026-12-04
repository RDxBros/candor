import { spawn } from "node:child_process";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildRequestBody } from "../generate.js";
import { fetchOutlet, dedupeItems } from "./rss.mjs";
import { CATEGORIES, RETAINED, parseGrouping, pickStories, validateCandidate, writeStories, copyRetained, dropInvalidStories, validateWholeFolder } from "./core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-3.1-flash-lite";

function argumentsFor(argv) {
  const flags = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    if (!argv[index]?.startsWith("--") || argv[index + 1]?.startsWith("--") || !argv[index + 1]) throw new Error("expected --dry-run --day dayN --out <temp dir>");
    flags.set(argv[index], argv[index + 1]);
  }
  return flags;
}

function parseArgs(argv) {
  const dryIndex = argv.indexOf("--dry-run");
  if (dryIndex < 0) throw new Error("only --dry-run is supported");
  const remaining = argv.filter((_, index) => index !== dryIndex);
  const flags = argumentsFor(remaining);
  if (flags.size !== 2 || !flags.has("--day") || !flags.has("--out") || !/^day[1-9][0-9]*$/.test(flags.get("--day"))) {
    throw new Error("usage: node content-pipeline/run.mjs --dry-run --day dayN --out <temp dir>");
  }
  return { day: flags.get("--day"), out: path.resolve(flags.get("--out")) };
}

export async function collectFeeds(outlets, { fetchImpl = fetch, now = new Date() } = {}) {
  const primary = await Promise.all(outlets.filter((outlet) => outlet.tier === "primary")
    .map((outlet) => fetchOutlet(outlet, { fetchImpl, now })));
  const failedLeans = new Set(primary.filter((result) => result.outlet.category === "news_&_society" && (!result.ok || !result.items.length))
    .map((result) => result.outlet.candor_label));
  const backups = await Promise.all(outlets.filter((outlet) => outlet.tier === "backup" && failedLeans.has(outlet.candor_label))
    .map((outlet) => fetchOutlet(outlet, { fetchImpl, now })));
  const results = [...primary, ...backups];
  const recent = dedupeItems(results.filter((result) => result.ok).flatMap((result) =>
    result.items.slice(0, result.outlet.category === "news_&_society" ? 8 : 12)))
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  const items = recent.map((item, index) => ({ ...item, id: `item-${index + 1}` }));
  return { results, items, failedLeans: [...failedLeans] };
}

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: { clusters: { type: "ARRAY", items: { type: "OBJECT", properties: {
    category: { type: "STRING", enum: CATEGORIES },
    item_ids: { type: "ARRAY", items: { type: "STRING" } }
  }, required: ["category", "item_ids"] } } }, required: ["clusters"]
};

export async function groupWithGemini(items, apiKey, { fetchImpl = fetch } = {}) {
  if (!apiKey) throw new Error("GEMINI_API_KEY is required for the live dry run");
  if (!items.length) return { clusters: [], usage: { promptTokenCount: 0, candidatesTokenCount: 0 } };
  const requestItems = items.map(({ id, category, outlet, title, description, published }) => ({ id, category, outlet, title,
    description: description.slice(0, 180), published }));
  const prompt = `Group only articles about the SAME concrete event, not merely the same broad topic. Do not invent article IDs. Return clusters of 2 or more item_ids. Each cluster must use one category shared by all its items. Leave uncertain articles unclustered. Do not infer political lean.\n\n${JSON.stringify(requestItems)}`;
  const requestBody = JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: {
    temperature: 0, responseMimeType: "application/json", responseSchema: RESPONSE_SCHEMA } });
  let response;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`, {
        method: "POST", signal: AbortSignal.timeout(90_000),
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey }, body: requestBody
      });
    } catch (error) { throw new Error(`Gemini grouping request failed (${error?.cause?.code ?? error?.name ?? "unknown"})`); }
    if (response.ok || ![408, 429, 500, 502, 503, 504].includes(response.status) || attempt === 3) break;
    await new Promise((resolve) => setTimeout(resolve, 1_000 * attempt));
  }
  if (!response.ok) throw new Error(`Gemini grouping failed (HTTP ${response.status})`);
  let payload;
  try { payload = await response.json(); } catch { throw new Error("Gemini grouping returned invalid JSON"); }
  let raw;
  try { raw = JSON.parse(payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? ""); }
  catch { throw new Error("Gemini grouping returned invalid structured output"); }
  const groupingDropped = [];
  return { clusters: parseGrouping(raw, items, { onDropped: (entry) => groupingDropped.push(entry) }),
    groupingDropped, usage: payload.usageMetadata ?? {}, promptCharacters: prompt.length };
}

function generateUnchanged(dayFolder, apiKey) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, "generate.js"), dayFolder], {
      cwd: ROOT, env: { ...process.env, GEMINI_API_KEY: apiKey, GEMINI_MODEL: MODEL }, stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    child.stdout.on("data", (data) => { stdout = (stdout + data.toString()).slice(-20_000); });
    child.stderr.on("data", () => {}); // Never forward full provider errors or secrets.
    child.on("error", () => resolve({ ok: false, summary: "generator could not start" }));
    child.on("close", (code) => resolve({ ok: code === 0, summary: stdout.match(/Done: \d+ generated, \d+ skipped, \d+ failed\./)?.[0] ?? "generator did not finish" }));
  });
}

function reportMarkdown({ day, feedResults, failedLeans, items, kept, copied, dropped, usage, generator, outputCharacters }) {
  const lines = [`# ${day} local dry-run report`, "", `Generated at ${new Date().toISOString()}. No PR, deploy, or current_day change was made.`, "",
    "## Feeds", "", "| Outlet | Tier | Result | Recent items |", "| --- | --- | --- | ---: |"];
  for (const result of feedResults) lines.push(`| ${result.outlet.name} | ${result.outlet.tier} | ${result.status}${result.ok ? "" : " (failed)"} | ${result.items.length} |`);
  lines.push("", `Backup leans activated by primary failures/empty feeds: ${failedLeans.join(", ") || "none"}.`,
    `Recent, deduplicated items considered: ${items.length}.`, "", "## Chosen stories", "");
  for (const category of CATEGORIES) {
    const stories = kept.filter(({ story }) => story.topics[0] === category);
    lines.push(`### ${category} (${stories.length}/3)`, "");
    if (!stories.length) lines.push("No qualifying event was generated.", "");
    for (const { story } of stories) {
      lines.push(`- **${story.headline}** (${story.id})`);
      for (const source of story.sources) lines.push(`  - ${source.outlet}${source.bias_label ? ` (${source.bias_label})` : ""}: ${source.url}`);
    }
    lines.push("");
  }
  lines.push("## Retained hardcoded stories", "", ...copied.map((item) => `- ${item.category}/${item.input}: unchanged from ${item.from}`),
    "", "## Dropped candidates", "");
  if (!dropped.length) lines.push("None.");
  else for (const item of dropped) lines.push(`- ${item.category}: ${item.title} — ${item.reason}`);
  const promptTokens = Number(usage.promptTokenCount) || 0;
  const outputTokens = Number(usage.candidatesTokenCount) || 0;
  const estimatedGeneratorInput = Math.ceil(kept.reduce((sum, item) => sum + JSON.stringify(buildRequestBody(item.story)).length, 0) / 4);
  const estimatedGeneratorOutput = Math.ceil(outputCharacters / 4);
  const prices = MODEL === "gemini-3.1-flash-lite" ? { input: 0.25, output: 1.5 } : { input: 0.75, output: 3.75 };
  const estimatedCost = ((promptTokens + estimatedGeneratorInput) * prices.input + (outputTokens + estimatedGeneratorOutput) * prices.output) / 1_000_000;
  lines.push("", "## Model usage and cost", "", `- Model: ${MODEL}.`,
    `- Grouping: ${promptTokens} input tokens, ${outputTokens} output tokens (provider-reported if returned).`,
    `- Story generation: approximately ${estimatedGeneratorInput} input and ${estimatedGeneratorOutput} output tokens from characters ÷ 4; generate.js does not expose provider token counts.`,
    `- Illustrative paid-tier cost: about $${estimatedCost.toFixed(4)} at $${prices.input}/$${prices.output} per million input/output tokens. For 3.1 Flash Lite this is the [published standard rate](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-lite); for other models it is only a planning assumption. Retries and hidden reasoning tokens are not included.`,
    `- Generator: ${generator.summary}${generator.ok ? "" : " (some outputs may have failed and were dropped)"}.`, "");
  return lines.join("\n");
}

export async function runDryRun({ day, out, fetchImpl = fetch, groupFn = groupWithGemini, generateFn = generateUnchanged, now = new Date(), outletsOverride } = {}) {
  if (!/^day[1-9][0-9]*$/.test(day ?? "")) throw new Error("invalid day");
  if (!out) throw new Error("--out is required");
  const dayFolder = path.join(path.resolve(out), "stories", day);
  const relativeToLive = path.relative(path.join(ROOT, "stories"), dayFolder);
  if (relativeToLive === "" || (!relativeToLive.startsWith("..") && !path.isAbsolute(relativeToLive))) throw new Error("output must be outside the app's stories folder");
  if (!process.env.GEMINI_API_KEY) {
    try {
      const envFile = await readFile(path.join(ROOT, ".env.local"), "utf8");
      const line = envFile.match(/^\s*GEMINI_API_KEY\s*=\s*(.*?)\s*$/m)?.[1];
      if (line) process.env.GEMINI_API_KEY = line.replace(/^(["'])(.*)\1$/, "$2");
    } catch { /* A shell-provided key is also supported. */ }
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey && groupFn === groupWithGemini) throw new Error("GEMINI_API_KEY is required for the live dry run");
  const outlets = outletsOverride ?? JSON.parse(await readFile(path.join(ROOT, "content-pipeline", "outlets.json"), "utf8"));
  const { results, items, failedLeans } = await collectFeeds(outlets, { fetchImpl, now });
  let grouped;
  try { grouped = await groupFn(items, apiKey, { fetchImpl }); }
  catch (error) {
    await mkdir(path.resolve(out), { recursive: true });
    const reportPath = path.join(path.resolve(out), `${day}-report.md`);
    const feedRows = results.map((result) => `| ${result.outlet.name} | ${result.outlet.tier} | ${result.status} | ${result.items.length} |`).join("\n");
    const message = error instanceof Error ? error.message : "unknown grouping failure";
    await writeFile(reportPath, `# ${day} dry run stopped\n\nNo stories were written. The live day was unchanged.\n\n` +
      `Grouping stopped: ${message}.\n\n## Feed results\n\n| Outlet | Tier | HTTP/result | Recent usable items |\n| --- | --- | --- | ---: |\n${feedRows}\n\n` +
      `Recent, deduplicated items considered: ${items.length}. Backup leans activated: ${failedLeans.join(", ") || "none"}.\n`, { flag: "wx" });
    throw new Error(`${message}. Feed report: ${reportPath}`);
  }
  const { clusters, usage, groupingDropped = [] } = grouped;
  const { chosen, dropped } = pickStories(clusters, items);
  dropped.push(...groupingDropped);
  const checked = [];
  for (const candidate of chosen) {
    const reason = validateCandidate(candidate.story, candidate.articles);
    if (reason) dropped.push({ category: candidate.story.topics[0], title: candidate.story.headline, reason });
    else checked.push(candidate);
  }
  await mkdir(path.dirname(dayFolder), { recursive: true });
  await mkdir(dayFolder); // Fails if a dry run already exists; never overwrite it.
  const written = await writeStories(dayFolder, checked);
  const copied = await copyRetained(path.join(ROOT, "stories"), dayFolder, Number(day.slice(3)));
  for (const category of RETAINED) if (!copied.some((item) => item.category === category)) throw new Error(`no reviewed ${category} stories available to retain`);
  const generator = await generateFn(dayFolder, apiKey);
  const retainedFiles = copied.map((item) => path.join(dayFolder, item.category, item.input));
  const cleaned = await dropInvalidStories(written, retainedFiles);
  dropped.push(...cleaned.dropped);
  let outputCharacters = 0;
  for (const item of cleaned.kept) outputCharacters += (await readFile(item.inputPath.replace(/\.json$/, "_output.json"), "utf8")).length;
  await validateWholeFolder(dayFolder, cleaned.kept);
  const report = reportMarkdown({ day, feedResults: results, failedLeans, items, kept: cleaned.kept, copied, dropped, usage, generator, outputCharacters });
  const reportPath = path.join(path.resolve(out), `${day}-report.md`);
  await writeFile(reportPath, report, { flag: "wx" });
  return { dayFolder, reportPath, kept: cleaned.kept, dropped, generator };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const result = await runDryRun(options);
    console.log(`Dry run saved to ${result.dayFolder}`);
    console.log(`Report: ${result.reportPath}`);
    console.log(`Generated ${result.kept.length} new stories; dropped ${result.dropped.length} candidates.`);
  } catch (error) {
    console.error(`Dry run stopped: ${error instanceof Error ? error.message : "unknown error"}`);
    process.exitCode = 1;
  }
}
