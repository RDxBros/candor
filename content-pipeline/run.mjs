import { readFile, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildRequestBody, conflictReviewFlags, generateStoryFile } from "../generate.js";
import { generateWithFallback, listTextModels, probeModelChain, PREFERRED_GEMINI_MODELS } from "../gemini-config.js";
import { fetchOutlet, dedupeItems } from "./rss.mjs";
import { CATEGORIES, RETAINED, parseGrouping, pickStories, dedupeSelectedStories, validateCandidate, mergeDuplicateEvents, copyRetained, dropInvalidStories, validateWholeFolder, storyLimit, newsBalanceReason, isNewsAlternative } from "./core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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
  const fetchFeeds = (selected) => Promise.all(selected.flatMap((outlet) =>
    [outlet.feed_url, outlet.second_feed_url, outlet.world_feed_url].filter(Boolean).map((feedUrl) => fetchOutlet(outlet, { fetchImpl, now, feedUrl }))));
  const primary = await fetchFeeds(outlets.filter((outlet) => outlet.tier === "primary"));
  const failedLeans = new Set(outlets.filter((outlet) => outlet.tier === "primary" && outlet.category === "news_&_society" &&
    !primary.some((result) => result.outlet.id === outlet.id && result.ok && result.items.length)).map((outlet) => outlet.candor_label));
  const backups = await fetchFeeds(outlets.filter((outlet) => outlet.tier === "backup" && failedLeans.has(outlet.candor_label)));
  const results = [...primary, ...backups];
  const recent = dedupeItems(results.filter((result) => result.ok).flatMap((result) => result.items))
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  const items = recent.map((item, index) => ({ ...item, id: `item-${index + 1}` }));
  return { results, items, failedLeans: [...failedLeans] };
}

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: { item_tags: { type: "ARRAY", items: { type: "OBJECT", properties: {
    item_id: { type: "STRING" }, kind: { type: "STRING", enum: ["report", "opinion", "analysis", "roundup"] }
  }, required: ["item_id", "kind"] } }, clusters: { type: "ARRAY", items: { type: "OBJECT", properties: {
    category: { type: "STRING", enum: CATEGORIES },
    event_description: { type: "STRING" },
    us_political: { type: "BOOLEAN" },
    us_political_reason: { type: "STRING" },
    news_focus: { type: "STRING", enum: ["us_political", "international", "society", "other"] },
    main_subject: { type: "STRING" },
    item_ids: { type: "ARRAY", items: { type: "STRING" } }
  }, required: ["category", "event_description", "us_political", "us_political_reason", "news_focus", "main_subject", "item_ids"] } } }, required: ["item_tags", "clusters"]
};

export async function groupWithGemini(items, apiKey, { fetchImpl = fetch, chain = PREFERRED_GEMINI_MODELS, sleep, random, maxAttempts } = {}) {
  if (!apiKey) throw new Error("GEMINI_API_KEY is required for the live dry run");
  if (!items.length) return { clusters: [], modelClusters: [], modelUsed: chain[0], groupingAttempts: [], usage: {} };
  const requestItems = items.map(({ id, category, outlet, title, description, published }) => ({ id, feed_section: category, outlet, title,
    description: description.slice(0, 200), published }));
  const prompt = `For EVERY item_id, return one item_tags entry classifying the item as report (a direct, single-topic news account), opinion, analysis, or roundup (including newsletters, videos, and multi-topic summaries). Only report items may appear in clusters. When an outlet has both a direct report and a roundup about an event, choose its direct report. Group only articles about the SAME specific occurrence: the same action on the same day or its direct continuation, not merely the same subject. A reaction or later follow-up is a SEPARATE event from the original hearing, vote, game, announcement, or report. Negative examples: NSA guidance and a Bitcoin price drop are different events even if both mention cybersecurity; a player feature and the teammates' press conference are different events; a Senate hearing and a next-day presidential reaction to it are different events. Return up to 30 clusters, each with at least 2 DISTINCT OUTLETS, ordered by the number of distinct outlets (highest first). An outlet may contribute several report item IDs to one cluster; never repeat an item across clusters. Give each cluster a one-line factual event_description and exact item_ids; do not invent IDs. Assign category from the EVENT, not the outlet/feed section: outlets may count in any category. Only classify an event as technology, sports_&_gaming, culture_&_entertainment, or news_&_society if it genuinely belongs there; leave uncertain items unclustered. For news_&_society, set us_political true for US politics/government, including foreign events with a direct US political angle; otherwise false. Give a one-line us_political_reason explaining the label. Set news_focus to us_political when true; otherwise international for an event principally outside the US, society for health/science/education/weather or other social issues, or other for remaining News events. For non-News use other. Set main_subject to the central person's or organization's name (use a consistent short name across events); use an empty string if no person or organization is central. For non-News use an empty string. Leave uncertain event matches unclustered. Do not infer political lean.\n\n${JSON.stringify(requestItems)}`;
  const requestBody = { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: {
    temperature: 0, maxOutputTokens: 16_000, responseMimeType: "application/json", responseSchema: RESPONSE_SCHEMA } };
  const attempts = [];
  const selected = await generateWithFallback(requestBody, apiKey, chain, {
    fetchImpl, sleep, random, maxAttempts,
    onAttempt: ({ model, attempt, status }) => attempts.push({ model, attempt, status }),
    validatePayload: (payload) => {
      const raw = JSON.parse(payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "");
      if (!Array.isArray(raw.clusters) || !Array.isArray(raw.item_tags) || raw.item_tags.length !== items.length) throw new Error("invalid grouping output");
      const tags = new Map(raw.item_tags.map((tag) => [tag.item_id, tag.kind]));
      if (tags.size !== items.length || items.some((item) => !["report", "opinion", "analysis", "roundup"].includes(tags.get(item.id)))) {
        throw new Error("invalid item tags");
      }
      return raw;
    }
  });
  const tags = new Map(selected.value.item_tags.map((tag) => [tag.item_id, tag.kind]));
  const raw = { clusters: selected.value.clusters.slice(0, 30).map((cluster) => ({ ...cluster,
    item_ids: cluster.item_ids.filter((id) => tags.get(id) === "report") })) };
  const groupingDropped = [];
  const clusters = parseGrouping(raw, items, { onDropped: (entry) => groupingDropped.push(entry) });
  const byId = new Map(items.map((item) => [item.id, item]));
  const modelClusters = raw.clusters.map((cluster, index) => ({
    clusterIndex: index + 1, category: cluster?.category, eventDescription: cluster?.event_description,
    usPolitical: cluster?.us_political, usPoliticalReason: cluster?.us_political_reason,
    newsFocus: cluster?.news_focus, mainSubject: cluster?.main_subject,
    articles: Array.isArray(cluster?.item_ids) ? cluster.item_ids.map((id) => byId.get(id)).filter(Boolean) : [],
    unknownIds: Array.isArray(cluster?.item_ids) ? cluster.item_ids.filter((id) => !byId.has(id)) : []
  }));
  return { clusters, modelClusters, modelUsed: selected.model,
    groupingAttempts: attempts, groupingDropped, itemTags: selected.value.item_tags, usage: selected.payload.usageMetadata ?? {}, promptCharacters: prompt.length };
}

export const GROUP_BATCHES = ["us_politics_news", "other_news", "sports", "technology", "culture"];

export function splitGroupingBatch(batch, items) {
  if (items.length <= 60) return [{ batch, items }];
  const count = Math.ceil(items.length / 60);
  const chunks = [];
  let offset = 0;
  for (let index = 0; index < count; index += 1) {
    const size = Math.ceil((items.length - offset) / (count - index));
    chunks.push({ batch: `${batch} ${index + 1}/${count}`, items: items.slice(offset, offset + size) });
    offset += size;
  }
  return chunks;
}

export function batchForItem(item) {
  const text = `${item.title} ${item.description}`;
  if (/\b(?:congress|senate|house of representatives|white house|supreme court|governor|election|president|administration)\b/iu.test(text)) return "us_politics_news";
  if (/\b(?:nfl|nba|mlb|nhl|grand prix|football|basketball|baseball|soccer|formula 1|championship|playoffs?)\b/iu.test(text)) return "sports";
  if (/\b(?:chip|semiconductor|software|smartphone|iphone|android|ai model|artificial intelligence|startup|cybersecurity)\b/iu.test(text)) return "technology";
  if (/\b(?:film|movie|album|music|actor|actress|concert|streaming series|box office)\b/iu.test(text)) return "culture";
  if (item.category === "sports_&_gaming") return "sports";
  if (item.category === "technology") return "technology";
  if (item.category === "culture_&_entertainment") return "culture";
  return /\b(?:trump|federal)\b/iu.test(text)
    ? "us_politics_news" : "other_news";
}

export async function groupBatches(items, apiKey, { groupFn = groupWithGemini, fetchImpl = fetch, chain } = {}) {
  const batches = GROUP_BATCHES.flatMap((batch) => splitGroupingBatch(batch, items.filter((item) => batchForItem(item) === batch)));
  const outputs = [];
  for (const { batch, items: selected } of batches) {
    if (selected.length < 2) {
      outputs.push({ batch, itemCount: selected.length, result: { clusters: [], modelClusters: [], groupingAttempts: [], groupingDropped: [], usage: {} } });
      continue;
    }
    try {
      outputs.push({ batch, itemCount: selected.length, result: await groupFn(selected, apiKey, { fetchImpl, chain }) });
    } catch (error) {
      outputs.push({ batch, itemCount: selected.length, error: error instanceof Error ? error.message : "grouping failed",
        result: { clusters: [], modelClusters: [], groupingAttempts: [], groupingDropped: [], usage: {} } });
    }
  }
  if (outputs.every((entry) => entry.itemCount < 2 || entry.error)) {
    throw new Error(`all grouping batches failed: ${outputs.filter((entry) => entry.error).map((entry) => `${entry.batch} (${entry.error})`).join("; ")}`);
  }
  const merged = { clusters: [], modelClusters: [], groupingAttempts: [], groupingDropped: [], batches: [], usage: {}, modelUsed: "per-batch" };
  for (const { batch, itemCount, result, error } of outputs) {
    const offset = merged.modelClusters.length;
    const modelClusters = result.modelClusters ?? result.clusters;
    merged.batches.push({ batch, itemCount, returned: modelClusters.length, accepted: result.clusters.length, model: result.modelUsed ?? "none", error });
    merged.clusters.push(...result.clusters.map((cluster, index) => ({ ...cluster, clusterIndex: offset + (cluster.clusterIndex ?? index + 1), batch })));
    merged.modelClusters.push(...modelClusters.map((cluster, index) => ({ ...cluster, clusterIndex: offset + (cluster.clusterIndex ?? index + 1), batch })));
    merged.groupingDropped.push(...(result.groupingDropped ?? []).map((entry) => ({ ...entry, clusterIndex: offset + entry.clusterIndex })));
    merged.groupingAttempts.push(...(result.groupingAttempts ?? []).map((attempt) => ({ ...attempt, batch })));
    for (const key of ["promptTokenCount", "candidatesTokenCount"]) merged.usage[key] = (merged.usage[key] ?? 0) + (Number(result.usage?.[key]) || 0);
  }
  return merged;
}

async function collectConflictReviewFlags(written) {
  const flagged = [];
  for (const candidate of written) {
    try {
      const output = JSON.parse(await readFile(candidate.inputPath.replace(/\.json$/, "_output.json"), "utf8"));
      const flags = conflictReviewFlags(output.generated);
      if (flags.length) flagged.push({ storyId: candidate.story.id, title: candidate.story.headline,
        category: candidate.story.topics[0], flags });
    } catch { /* Missing or invalid outputs are handled by dropInvalidStories. */ }
  }
  return flagged;
}

function generationFailureReason(result) {
  const rule = result?.validationRule ?? result?.reason ?? "generation failed";
  const knownValidation = /^unsupported context phrase in /u.test(rule) || /^(?:Gemini output|Gemini game|framing_strength|invalid framing|game_eligible)/iu.test(rule);
  const validation = /^unsupported context phrase in /u.test(rule) ? rule
    : /game term .*not visible and explained/iu.test(rule) ? "game term absent from excerpt or explanation"
      : /game terms .*one complete source sentence/iu.test(rule) ? "game terms do not fit one complete source sentence"
        : /game content is incomplete/iu.test(rule) ? "game content incomplete for a source"
          : /framing_strength 0/iu.test(rule) ? "framing strength 0 lacks plain similarity wording"
            : /expected (?:generated|news comparison) fields/iu.test(rule) ? "required generated fields missing or invalid"
              : result?.validationRule || knownValidation ? rule : null;
  const statuses = [...new Set((result?.failures ?? []).map((failure) => failure.status))];
  const api = statuses.filter((status) => status !== "invalid-output").map((status) =>
    typeof status === "number" ? `HTTP ${status}` : status).join(", ");
  return [validation && `validation: ${validation}`, api && `API: ${api}`].filter(Boolean).join("; ") ||
    (/^Gemini models failed:/u.test(rule) ? "generation failed" : `generation: ${rule}`);
}

function reportMarkdown({ day, feedResults, failedLeans, items, clusters, modelClusters, modelUsed, groupingAttempts = [], batches = [], availableModels = [], chain = [], modelProbes = [], kept, copied, dropped, merges = [], conflictFlags = [], conflictRetries = [], needsReview = [], generationFailures = [], usage, generator, outputCharacters }) {
  const lines = [`# ${day} local dry-run report`, "", `Generated at ${new Date().toISOString()}. No PR, deploy, or current_day change was made.`, "",
    "## Feeds", "", "| Outlet | Feed | Tier | Result | Recent items |", "| --- | --- | --- | --- | ---: |"];
  for (const result of feedResults) lines.push(`| ${result.outlet.name} | ${result.feedUrl} | ${result.outlet.tier} | ${result.status}${result.ok ? "" : " (failed)"} | ${result.items.length} |`);
  lines.push("", `Backup leans activated by primary failures/empty feeds: ${failedLeans.join(", ") || "none"}.`,
    `Recent, deduplicated items considered: ${items.length}.`, "", "## Items per outlet after dedupe", "");
  for (const result of [...new Map(feedResults.map((entry) => [entry.outlet.id, entry.outlet])).values()]) {
    lines.push(`- ${result.name}: ${items.filter((item) => item.outlet_id === result.id).length}`);
  }
  lines.push("", "## Non-English feed items removed", "", "Counts include recent items rejected by language before other item filters.", "", "| Outlet | Items removed |", "| --- | ---: |");
  for (const outlet of [...new Map(feedResults.map((entry) => [entry.outlet.id, entry.outlet])).values()]) {
    lines.push(`| ${outlet.name} | ${feedResults.filter((entry) => entry.outlet.id === outlet.id).reduce((sum, entry) => sum + (entry.nonEnglishDropped ?? 0), 0)} |`);
  }
  lines.push("", "## Syndicated wire items", "", "These items may be sources, but have no lean and do not satisfy a Left/Center/Right slot.", "");
  const wireItems = items.filter((item) => item.wire);
  if (!wireItems.length) lines.push("None.");
  else for (const item of wireItems) lines.push(`- ${item.id}: ${item.outlet} — ${item.title} — ${item.wire} — ${item.url}`);
  lines.push("", "## Gemini models", "", `Available text-generation models: ${availableModels.join(", ") || "fixture run"}.`,
    `Fallback chain: ${chain.join(" → ") || "fixture run"}.`,
    `Startup probes (status only): ${modelProbes.map(({ model, status }) => `${model}: ${status}`).join(", ") || "fixture run"}.`,
    "Output quality may differ between models; compare generated stories before review.",
    "", "## Clusters returned by the model", "", `Selected grouping: ${modelUsed ?? "per-batch"}. Returned: ${(modelClusters ?? clusters).length} clusters (up to 30 requested per batch).`, "");
  lines.push("### Per-batch counts", "");
  for (const batch of batches) lines.push(`- ${batch.batch}: ${batch.itemCount} items, ${batch.returned} returned, ${batch.accepted} accepted; ${batch.error ? `failed (${batch.error})` : batch.model}.`);
  lines.push("");
  for (const attempt of groupingAttempts) lines.push(`- ${attempt.batch ?? "all"} / ${attempt.model}: attempt ${attempt.attempt ?? 1}, HTTP ${attempt.status ?? "unknown"}.`);
  lines.push("", "### Cross-batch and cross-category event merges", "");
  if (!merges.length) lines.push("None.");
  else for (const merge of merges) lines.push(`- Cluster ${merge.fromIndex} (${merge.fromCategory}: ${merge.fromDescription}) merged into cluster ${merge.toIndex} (${merge.toCategory}: ${merge.toDescription}) — ${merge.reason}.`);
  lines.push("");
  for (const cluster of modelClusters ?? clusters) {
    const rejected = dropped.find((entry) => entry.clusterIndex === cluster.clusterIndex);
    const used = kept.some((entry) => entry.cluster?.clusterIndex === cluster.clusterIndex);
    const status = used ? "Used" : rejected ? `Dropped: ${rejected.reason}` : "Dropped during validation";
    lines.push(`### ${cluster.clusterIndex}. ${cluster.eventDescription || "Unspecified event"}`, "",
      `- Category: ${cluster.category}. US political: ${cluster.usPolitical ? "yes" : "no"}. News focus: ${cluster.newsFocus ?? "unclassified"}. Main subject: ${cluster.mainSubject || "none"}. Reason: ${cluster.usPoliticalReason}`,
      `- Status: ${status}.`,
      `- Outlets: ${cluster.articles.map((item) => `${item.outlet}${item.lean ? ` (${item.lean})` : " (no lean)"}`).join(", ") || "none identifiable"}.`,
      ...(cluster.unknownIds?.length ? [`- Unknown item IDs: ${cluster.unknownIds.join(", ")}.`] : []), "");
  }
  if (!clusters.length) lines.push("None returned.", "");
  lines.push("## Chosen stories", "");
  for (const category of CATEGORIES) {
    const stories = kept.filter(({ story }) => story.topics[0] === category);
    lines.push(`### ${category} (${stories.length}/${storyLimit(category)})`, "");
    if (!stories.length) lines.push("No qualifying event was generated.", "");
    for (const { story, articles, cluster, generated, generationModel } of stories) {
    lines.push(`- **${story.headline}** (${story.id}; ${story.lean_comparison ? "three-lean comparison" : "normal story"}; game eligible: ${story.game_eligible === true ? "yes" : "no"})`);
      lines.push(`  - Event: ${cluster?.eventDescription ?? "unavailable"}`);
      if (category === "news_&_society") lines.push(`  - Coverage: ${cluster?.articles.length ?? articles.length} distinct outlets. News focus: ${cluster?.newsFocus ?? "unclassified"}. Main subject: ${cluster?.mainSubject || "none"}.`);
      lines.push(`  - Generation model: ${generationModel ?? "not recorded"}.`);
      lines.push(`  - Neutral headline: ${generated?.neutral_headline ?? "missing"}`);
      lines.push(`  - What happened: ${generated?.what_happened ?? "missing"}`);
      lines.push(`  - What's different: ${generated?.whats_different ?? "not applicable"}`);
      lines.push(`  - Framing strength: ${generated?.framing_strength ?? "not applicable"}. Game eligible: ${story.game_eligible === true ? "yes" : "no"}.`);
      lines.push(`  - More coverage: ${story.more_coverage?.map((link) => `${link.outlet} — ${link.url}`).join("; ") || "none"}.`);
      const flags = conflictFlags.find((entry) => entry.storyId === story.id)?.flags ?? [];
      lines.push("  - Unsupported-context phrase check: passed (limited check; factual grounding still needs human review).");
      lines.push(`  - Conflict-language review flags: ${flags.length ? flags.map(({ field, word }) => `${field}: ${word}`).join(", ") : "none"}.`);
      for (const [index, source] of story.sources.entries()) lines.push(`  - ${source.outlet}${source.bias_label ? ` (${source.bias_label})` : ""}: **${articles[index].title}** — ${source.url}`);
    }
    lines.push("");
  }
  const news = kept.filter(({ story }) => story.topics[0] === "news_&_society");
  const eligibleAlternatives = clusters.filter((cluster) => isNewsAlternative(cluster) && cluster.articles.length >= 2);
  lines.push("## News balance", "",
    `- Published ${news.length} of at most 5 qualifying News stories; the cap is not a target. ${news.length < 5 ? "Remaining candidates did not pass selection or generation checks, or none remained." : "The cap was reached."}`,
    `- US-political stories: ${news.filter(({ cluster }) => cluster.usPolitical).length} of at most 3.`,
    `- International/society stories: ${news.filter(({ cluster }) => isNewsAlternative(cluster)).length}. Qualifying two-outlet candidates: ${eligibleAlternatives.length}.`,
    `- Main-subject limit: ${dropped.filter((entry) => entry.reason?.startsWith("two News stories already feature")).length} candidates skipped.`,
    `- US-political limit: ${dropped.filter((entry) => entry.reason === "three US-political stories already selected").length} candidates skipped.`,
    `- Category quality check: ${dropped.filter((entry) => entry.reason === "sports-specific event assigned to News").length} sports-specific News candidates skipped.`,
    "- News digest order: distinct-outlet coverage, highest first.", "");
  lines.push("## Retained hardcoded stories", "", ...copied.map((item) => `- ${item.category}/${item.input}: unchanged from ${item.from}`),
    "", "## Dropped candidates", "");
  if (!dropped.length) lines.push("None.");
  else for (const item of dropped) lines.push(`- ${item.category}: ${item.title} — ${item.reason}`);
  lines.push("", "## Conflict wording retries", "",
    "A first flagged draft was regenerated once with the conflict rule restated. A second flag removes the story from this dry-run day.", "");
  if (!conflictRetries.length) lines.push("None.");
  else for (const item of conflictRetries) lines.push(`- ${item.category}: ${item.title} — ${item.outcome}.`);
  lines.push("", "## Needs review", "");
  if (!needsReview.length) lines.push("None.");
  else for (const item of needsReview) lines.push(`- ${item.category}: ${item.title} — ${item.reason}.`);
  lines.push("", "## Generation failures", "");
  if (!generationFailures.length) lines.push("None.");
  else for (const item of generationFailures) lines.push(`- ${item.category}: ${item.title} — ${item.reason}.`);
  lines.push("", "## Remaining conflict language flags", "");
  if (!conflictFlags.length) lines.push("None.");
  else for (const item of conflictFlags) {
    const status = kept.some((candidate) => candidate.story.id === item.storyId) ? "retained" : "dropped by other checks";
    lines.push(`- ${item.category}: ${item.title} (${status}) — ${item.flags.map(({ field, word }) => `${field}: ${word}`).join(", ")}.`);
  }
  const promptTokens = Number(usage.promptTokenCount) || 0;
  const outputTokens = Number(usage.candidatesTokenCount) || 0;
  const estimatedGeneratorInput = Math.ceil(kept.reduce((sum, item) => sum + JSON.stringify(buildRequestBody(item.story, { summarySources: item.summarySources })).length, 0) / 4);
  const estimatedGeneratorOutput = Math.ceil(outputCharacters / 4);
  lines.push("", "## Model usage and cost", "",
    `- Selected grouping: ${promptTokens} input tokens, ${outputTokens} output tokens (provider-reported if returned). All attempted models are included in the cost estimate.`,
    `- Story generation: approximately ${estimatedGeneratorInput} input and ${estimatedGeneratorOutput} output tokens from characters ÷ 4; generate.js does not expose provider token counts.`,
    "- Cost is not estimated for mixed-model fallback; check the account's usage dashboard for billed tokens, including retries and thinking tokens.",
    `- Story candidates tried: ${generator.candidateCalls}; generation calls including conflict retries: ${generator.generationCalls}; Gemini HTTP attempts including model retries: ${generator.apiAttempts}.`,
    `- Generator: ${generator.summary}${generator.ok ? "" : " (some outputs failed; later candidates were tried)"}.`, "");
  return lines.join("\n");
}

export async function runDryRun({ day, out, fetchImpl = fetch, groupFn = groupWithGemini, generateFn = generateStoryFile, now = new Date(), outletsOverride } = {}) {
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
  const availableModels = groupFn === groupWithGemini || generateFn === generateStoryFile
    ? await listTextModels(apiKey, { fetchImpl }) : [];
  const { chain, probes: modelProbes } = availableModels.length
    ? await probeModelChain(apiKey, availableModels, { fetchImpl })
    : { chain: PREFERRED_GEMINI_MODELS, probes: [] };
  if (!chain.length) throw new Error("No available Gemini text-generation model in the configured chain");
  const outlets = outletsOverride ?? JSON.parse(await readFile(path.join(ROOT, "content-pipeline", "outlets.json"), "utf8"));
  const { results, items, failedLeans } = await collectFeeds(outlets, { fetchImpl, now });
  let grouped;
  try { grouped = await groupBatches(items, apiKey, { groupFn, fetchImpl, chain }); }
  catch (error) {
    await mkdir(path.resolve(out), { recursive: true });
    const reportPath = path.join(path.resolve(out), `${day}-report.md`);
    const feedRows = results.map((result) => `| ${result.outlet.name} | ${result.feedUrl} | ${result.outlet.tier} | ${result.status} | ${result.items.length} |`).join("\n");
    const message = error instanceof Error ? error.message : "unknown grouping failure";
    await writeFile(reportPath, `# ${day} dry run stopped\n\nNo stories were written. The live day was unchanged.\n\n` +
      `Grouping stopped: ${message}.\n\nAvailable text-generation models: ${availableModels.join(", ") || "none listed"}.\nFallback chain: ${chain.join(" → ")}.\n\n## Feed results\n\n| Outlet | Feed | Tier | HTTP/result | Recent usable items |\n| --- | --- | --- | --- | ---: |\n${feedRows}\n\n` +
      `Recent, deduplicated items considered: ${items.length}. Backup leans activated: ${failedLeans.join(", ") || "none"}.\n`, { flag: "wx" });
    throw new Error(`${message}. Feed report: ${reportPath}`);
  }
  const { clusters, modelClusters, modelUsed, groupingAttempts, batches, usage, groupingDropped = [] } = grouped;
  const deduplicated = mergeDuplicateEvents(clusters);
  const selected = pickStories(deduplicated.clusters, items, { noCap: true, reserveUrls: false });
  const unique = dedupeSelectedStories(selected.chosen);
  const { chosen } = unique;
  const { dropped } = selected;
  dropped.push(...groupingDropped);
  const merges = [...deduplicated.merges, ...unique.merges];
  for (const merge of merges) dropped.push({ clusterIndex: merge.fromIndex, category: merge.fromCategory,
    title: merge.fromDescription, reason: `merged into cluster ${merge.toIndex}` });
  await mkdir(path.dirname(dayFolder), { recursive: true });
  await mkdir(dayFolder); // Fails if a dry run already exists; never overwrite it.
  const copied = await copyRetained(path.join(ROOT, "stories"), dayFolder, Number(day.slice(3)));
  for (const category of RETAINED) if (!copied.some((item) => item.category === category)) throw new Error(`no reviewed ${category} stories available to retain`);
  const retainedFiles = copied.map((item) => path.join(dayFolder, item.category, item.input));
  const kept = [];
  const conflictFlags = [];
  const conflictRetries = [];
  const needsReview = [];
  const generationFailures = [];
  const usedUrls = new Set();
  const counts = new Map();
  let generationCalls = 0;
  let candidateCalls = 0;
  let apiAttempts = 0;
  let failedCalls = 0;
  for (const candidate of chosen) {
    const category = candidate.story.topics[0];
    const limit = storyLimit(category);
    const count = counts.get(category) ?? 0;
    const reason = count >= limit ? `category already has ${limit} generated stories`
      : newsBalanceReason(candidate.cluster, kept) ??
        (candidate.articles.some((article) => usedUrls.has(article.url)) ? "article already used by a generated story"
          : validateCandidate(candidate.story, candidate.articles));
    if (reason) {
      dropped.push({ clusterIndex: candidate.cluster?.clusterIndex, category, title: candidate.story.headline, reason });
      continue;
    }
    const folder = path.join(dayFolder, category);
    await mkdir(folder, { recursive: true });
    const inputPath = path.join(folder, `${String(count + 1).padStart(3, "0")}.json`);
    const written = { ...candidate, inputPath };
    await writeFile(inputPath, `${JSON.stringify(candidate.story, null, 2)}\n`, { flag: "wx" });
    candidateCalls += 1;
    generationCalls += 1;
    let result;
    try { result = await generateFn(inputPath, dayFolder, apiKey, chain, generationCalls, chosen.length, { summarySources: candidate.summarySources }); }
    catch { result = { status: "failed", reason: "generation failed", attempts: 0 }; }
    apiAttempts += result?.attempts ?? 0;
    if (result?.status !== "generated") {
      failedCalls += 1;
      const failure = generationFailureReason(result);
      generationFailures.push({ category, title: candidate.story.headline, reason: failure });
      dropped.push({ clusterIndex: candidate.cluster?.clusterIndex, category, title: candidate.story.headline, reason: failure });
      await rm(inputPath, { force: true });
      await rm(inputPath.replace(/\.json$/, "_output.json"), { force: true });
      continue;
    }
    const firstFlags = await collectConflictReviewFlags([written]);
    if (firstFlags.length) {
      generationCalls += 1;
      let retry;
      try { retry = await generateFn(inputPath, dayFolder, apiKey, chain, generationCalls, chosen.length, { conflictReminder: true, summarySources: candidate.summarySources }); }
      catch { retry = { status: "failed", reason: "regeneration failed", attempts: 0 }; }
      apiAttempts += retry?.attempts ?? 0;
      if (retry?.status !== "generated") {
        failedCalls += 1;
        const reason = `conflict regeneration failed: ${generationFailureReason(retry)}`;
        generationFailures.push({ category, title: candidate.story.headline, reason });
        conflictRetries.push({ category, title: candidate.story.headline, outcome: reason });
        needsReview.push({ category, title: candidate.story.headline, reason });
        dropped.push({ clusterIndex: candidate.cluster?.clusterIndex, category, title: candidate.story.headline, reason });
        await rm(inputPath, { force: true });
        await rm(inputPath.replace(/\.json$/, "_output.json"), { force: true });
        continue;
      }
      const secondFlags = await collectConflictReviewFlags([written]);
      if (secondFlags.length) {
        failedCalls += 1;
        const reason = `conflict wording remained after one regeneration: ${secondFlags[0].flags.map(({ field, word }) => `${field}: ${word}`).join(", ")}`;
        generationFailures.push({ category, title: candidate.story.headline, reason });
        conflictRetries.push({ category, title: candidate.story.headline, outcome: reason });
        needsReview.push({ category, title: candidate.story.headline, reason });
        conflictFlags.push(...secondFlags);
        dropped.push({ clusterIndex: candidate.cluster?.clusterIndex, category, title: candidate.story.headline, reason });
        await rm(inputPath, { force: true });
        await rm(inputPath.replace(/\.json$/, "_output.json"), { force: true });
        continue;
      }
      conflictRetries.push({ category, title: candidate.story.headline, outcome: "cleared on one regeneration" });
    }
    const validated = await dropInvalidStories([written], retainedFiles);
    if (!validated.kept.length) {
      failedCalls += 1;
      dropped.push(...validated.dropped);
      generationFailures.push(...validated.dropped);
      continue;
    }
    const output = JSON.parse(await readFile(inputPath.replace(/\.json$/, "_output.json"), "utf8"));
    written.generationModel = output.generation_model ?? null;
    written.generated = output.generated;
    kept.push(written);
    counts.set(category, count + 1);
    for (const article of candidate.articles) usedUrls.add(article.url);
  }
  const generator = { ok: failedCalls === 0, candidateCalls, generationCalls, apiAttempts,
    summary: `${kept.length} generated, ${failedCalls} failed` };
  let outputCharacters = 0;
  for (const item of kept) {
    const raw = await readFile(item.inputPath.replace(/\.json$/, "_output.json"), "utf8");
    outputCharacters += raw.length;
  }
  await validateWholeFolder(dayFolder, kept);
  const report = reportMarkdown({ day, feedResults: results, failedLeans, items, clusters, modelClusters, modelUsed, groupingAttempts, batches, availableModels, chain, modelProbes, kept, copied, dropped, merges, conflictFlags, conflictRetries, needsReview, generationFailures, usage, generator, outputCharacters });
  const reportPath = path.join(path.resolve(out), `${day}-report.md`);
  await writeFile(reportPath, report, { flag: "wx" });
  return { dayFolder, reportPath, kept, dropped, generator };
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
