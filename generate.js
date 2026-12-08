import { access, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateWithFallback, listTextModels, probeModelChain } from "./gemini-config.js";
import { SYSTEM_INSTRUCTION } from "./system-instruction.js";

const OUTPUT_SUFFIX = "_output.json";

const NEWS_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    what_happened: {
      type: "STRING",
      description: "A concise, neutral summary of supported core facts, up to 3-6 sentences when the material supports that length; never pad."
    },
    neutral_headline: { type: "STRING", description: "Short neutral headline derived only from what_happened and the supplied excerpts." },
    whats_different: {
      type: "STRING",
      description: "A concise comparison grounded only in the supplied words. If framing is essentially the same, say so plainly."
    },
    framing_strength: { type: "INTEGER", minimum: 0, maximum: 2,
      description: "0 = no meaningful framing difference, 1 = some difference, 2 = clear difference." },
    keywords: {
      type: "ARRAY",
      description: "One or two representative verbatim phrases per source. Every phrase must appear exactly in the same source sentence of about 40 words or fewer and in the explanation.",
      items: {
        type: "OBJECT",
        properties: {
          source_name: { type: "STRING" },
          bias_label: { type: "STRING" },
          terms: {
            type: "ARRAY",
            description: "One or two short verbatim phrases that appear together in one source sentence of about 40 words or fewer and in the explanation.",
            items: { type: "STRING" }
          },
          explanation: {
            type: "STRING",
            description: "One concise sentence repeating every listed term and describing only what those words emphasize. Never mention or imply lean, ideology, or intent."
          }
        },
        required: ["source_name", "bias_label", "terms", "explanation"]
      }
    }
  },
  required: ["what_happened", "neutral_headline", "whats_different", "framing_strength", "keywords"]
};

const SUMMARY_SYSTEM_INSTRUCTION =
  "Write a concise neutral summary using only facts, names, titles, numbers, and descriptions explicitly present in the summary material. It may run 3-6 sentences when the material supports that length; never pad. Do not add general-knowledge context or infer motives. Call it a conflict only when sources state incompatible facts about the same thing, such as different numbers, dates, or outcomes. Different focus, additional details, or different wording of the same fact are not conflicts; combine compatible facts. Write a short neutral_headline using only facts in what_happened. Do not mention political leaning or compare source framing.";

const SUMMARY_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    what_happened: {
      type: "STRING",
      description: "A concise neutral summary combining supported facts; 3-6 sentences if the material supports it, never padded."
    },
    neutral_headline: { type: "STRING", description: "Short neutral headline derived only from what_happened and the supplied excerpts." }
  },
  required: ["what_happened", "neutral_headline"]
};


function outputPathFor(inputPath) {
  const parsed = path.parse(inputPath);
  return path.join(parsed.dir, `${parsed.name}${OUTPUT_SUFFIX}`);
}

function usesLeanComparison(story) {
  return story.lean_comparison === true;
}

async function findStoryFiles(folderPath) {
  const entries = await readdir(folderPath, { withFileTypes: true });
  const files = [];

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const entryPath = path.join(folderPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findStoryFiles(entryPath)));
    } else if (
      entry.isFile() &&
      path.extname(entry.name).toLowerCase() === ".json" &&
      !entry.name.toLowerCase().endsWith(OUTPUT_SUFFIX)
    ) {
      files.push(entryPath);
    }
  }

  return files;
}

function validateStory(story) {
  if (!story || typeof story !== "object" || Array.isArray(story)) {
    throw new Error("the file must contain a JSON object");
  }
  if (typeof story.headline !== "string" || !story.headline.trim()) {
    throw new Error("headline must be a non-empty string");
  }
  if (!Array.isArray(story.topics) || !story.topics.every((topic) => typeof topic === "string")) {
    throw new Error("topics must be an array of strings");
  }
  if (!Array.isArray(story.sources) || story.sources.length < 2 || story.sources.length > 3) {
    throw new Error("sources must contain two or three entries");
  }
  if (story.more_coverage !== undefined) {
    if (!Array.isArray(story.more_coverage) || story.more_coverage.length > 6) throw new Error("more_coverage must have at most six entries");
    const urls = new Set(story.sources.map((source) => source.url));
    for (const entry of story.more_coverage) {
      if (!entry || typeof entry.outlet !== "string" || !entry.outlet.trim() || typeof entry.url !== "string") throw new Error("invalid more_coverage entry");
      let url;
      try { url = new URL(entry.url); } catch { throw new Error("invalid more_coverage URL"); }
      if (url.protocol !== "https:" || urls.has(url.toString())) throw new Error("more_coverage needs a unique HTTPS URL outside main sources");
      urls.add(url.toString());
    }
  }
  if (story.coverage_count !== undefined && (!Number.isSafeInteger(story.coverage_count) || story.coverage_count < story.sources.length)) {
    throw new Error("coverage_count must be at least the number of main sources");
  }
  if (typeof story.lean_comparison !== "boolean") {
    throw new Error("lean_comparison must be true or false");
  }
  if (usesLeanComparison(story) && story.sources.length !== 3) {
    throw new Error("lean comparison stories must contain exactly three sources");
  }
  if (story.framing_strength !== undefined &&
    (!Number.isInteger(story.framing_strength) || story.framing_strength < 0 || story.framing_strength > 2)) {
    throw new Error("framing_strength must be 0, 1, or 2 when present");
  }
  if (story.framing_strength !== undefined && story.game_eligible !== (usesLeanComparison(story) && story.framing_strength === 2)) {
    throw new Error("game_eligible must match framing_strength when rated");
  }

  const sourceIds = new Set();
  story.sources.forEach((source, index) => {
    if (typeof source.source_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(source.source_id)) {
      throw new Error(`source ${index + 1} needs a valid source_id`);
    }
    if (sourceIds.has(source.source_id)) throw new Error("source_id values must be unique within a story");
    sourceIds.add(source.source_id);
    const sourceName = source?.source_name || source?.outlet;
    if (typeof sourceName !== "string" || !sourceName.trim()) {
      throw new Error(`source ${index + 1} needs a non-empty outlet or source_name`);
    }
    if (typeof source.excerpt !== "string" || !source.excerpt.trim()) {
      throw new Error(`source ${index + 1} needs a non-empty excerpt`);
    }
    if (source.bias_label != null && typeof source.bias_label !== "string") {
      throw new Error(`source ${index + 1} bias_label must be a string when present`);
    }
    if (
      usesLeanComparison(story) &&
      (typeof source.bias_label !== "string" || !source.bias_label.trim())
    ) {
      throw new Error(
        `source ${index + 1} needs a non-empty bias_label when lean_comparison is true`
      );
    }
  });

  if (usesLeanComparison(story)) {
    const labels = story.sources.map((source) => source.bias_label.trim().toLowerCase());
    const requiredLabels = ["left", "center", "right"];
    if (
      new Set(labels).size !== requiredLabels.length ||
      !requiredLabels.every((label) => labels.includes(label))
    ) {
      throw new Error(
        "lean comparison stories must include exactly one left, one center, and one right source"
      );
    }
  }
}

async function ensureSourceIds(story, inputPath) {
  if (!story || typeof story !== "object" || !Array.isArray(story.sources)) return false;
  let changed = false;
  for (const source of story.sources) {
    if (typeof source.source_id !== "string" || !source.source_id.trim()) {
      source.source_id = randomUUID();
      changed = true;
    }
  }
  if (changed) await writeFile(inputPath, `${JSON.stringify(story, null, 2)}\n`, "utf8");
  return changed;
}

function buildUserPrompt(story, { summarySources = [] } = {}) {
  const leanComparison = usesLeanComparison(story);
  const sources = story.sources
    .map((source, index) => {
      const sourceName = source.source_name || source.outlet;
      const biasLine = leanComparison
        ? `\nbias_label: ${source.bias_label}`
        : "";
      return `Source ${index + 1}\nsource_name: ${sourceName}${biasLine}\nexcerpt:\n${source.excerpt}`;
    })
    .join("\n\n---\n\n");
  const summaryMaterial = summarySources.length
    ? `Summary material from up to eight distinct outlets. Use these descriptions, together with the three main excerpts, ONLY for what_happened and neutral_headline. Do not use these extra descriptions for whats_different, framing_strength, keywords, or the game:\n${summarySources.map((item, index) => `${index + 1}. ${item.outlet}: ${item.description}`).join("\n")}\n\n`
    : "";

  if (leanComparison) {
    return `${summaryMaterial}Compare the THREE MAIN SOURCE excerpts below about one story. Every fact, name, title, number, and description in what_happened must be supported by the summary material or main excerpts. Every claim in whats_different must be supported by ONLY the three main excerpts. what_happened may be 3-6 sentences when facts support that length; never pad. Do not add general-knowledge context, job titles, reactions, or analyst commentary. Call it a conflict only when sources state incompatible facts about the same thing, such as different numbers, dates, or outcomes; describe that discrepancy without choosing a side. Different focus, additional details, or different wording of the same fact are not conflicts; describe different emphasis or combine compatible facts. Write a short neutral_headline using only facts in what_happened. If the sources frame the event essentially the same way, whats_different must say plainly that coverage was largely similar and identify only supported detail differences; never invent framing. Set framing_strength to 0 for no meaningful difference, 1 for some, or 2 for clear difference. For each keywords item, prefer short verbatim terms from that source's headline when they carry the framing. Every selected term for a source must appear together in one complete source sentence of about 40 words or fewer, and must also appear verbatim in the explanation. The explanation must quote every selected term and describe only what those words emphasize; it must not mention or imply the outlet's lean, ideology, or intent. The bias_label is metadata to copy into the output, never evidence of framing.\n\n${sources}`;
  }

  return `${summaryMaterial}Every fact, name, title, number, and description in what_happened must be supported by the supplied summary material or main excerpts. It may be 3-6 sentences when facts support that length; never pad. Do not add context from general knowledge, job titles, reactions, or analyst commentary. Call it a conflict only when sources state incompatible facts about the same thing, such as different numbers, dates, or outcomes; describe that discrepancy without choosing a side. Different focus, additional details, or different wording of the same fact are not conflicts; combine compatible facts. Write a short neutral_headline using only facts in what_happened.\n\n${sources}`;
}

function buildRequestBody(story, { conflictReminder = false, summarySources = [] } = {}) {
  const leanComparison = usesLeanComparison(story);
  const reminder = conflictReminder
    ? "\n\nREGENERATION CHECK: The previous draft used conflict wording. Only call sources conflicting or contradictory if they give incompatible numbers, dates, or outcomes for the same thing. A date and its equivalent relative time, different focus, added details, and paraphrases are compatible. Combine compatible facts or describe emphasis without conflict terminology."
    : "";
  return {
    system_instruction: {
      parts: [{ text: leanComparison ? SYSTEM_INSTRUCTION : SUMMARY_SYSTEM_INSTRUCTION }]
    },
    contents: [{ role: "user", parts: [{ text: buildUserPrompt(story, { summarySources }) + reminder }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: leanComparison ? NEWS_RESPONSE_SCHEMA : SUMMARY_RESPONSE_SCHEMA
    }
  };
}

function validateGeneratedKeywords(generated, story) {
  if (!Array.isArray(generated.keywords) || generated.keywords.length !== story.sources.length) {
    throw new Error("Gemini output must include one keywords item for every source");
  }
  for (const source of story.sources) {
    const sourceName = source.source_name || source.outlet;
    const item = generated.keywords.find((keyword) =>
      typeof keyword?.source_name === "string" && keyword.source_name.trim().toLowerCase() === sourceName.trim().toLowerCase()
    );
    if (!item || !Array.isArray(item.terms) || item.terms.length < 1 || item.terms.length > 2 ||
      typeof item.explanation !== "string" || !item.explanation.trim()) {
      throw new Error(`Gemini game content is incomplete for ${sourceName}`);
    }
    if (/\b(?:left[- ]leaning|right[- ]leaning|(?:left|right|center)[- ]framing|centrist|liberal|conservative|ideolog(?:y|ical)|political (?:lean|bias)|outlet(?:'s)? lean|intends? to|aims? to|seeks? to|tries? to|trying to|designed to)\b/iu.test(item.explanation)) {
      throw new Error(`Gemini explanation implies lean or intent for ${sourceName}`);
    }
    for (const term of item.terms) {
      if (typeof term !== "string" || !term.trim() ||
        !source.excerpt.toLowerCase().includes(term.trim().toLowerCase()) ||
        !item.explanation.toLowerCase().includes(term.trim().toLowerCase())) {
        throw new Error(`Gemini game term ${JSON.stringify(term)} is not visible and explained for ${sourceName}`);
      }
    }
    const terms = item.terms.map((term) => term.trim().toLowerCase());
    const snippet = typeof source.game_snippet === "string" && source.game_snippet.trim()
      ? source.game_snippet.trim()
      : [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(source.excerpt)]
        .map(({ segment }) => segment.trim())
        .find((sentence) => terms.every((term) => sentence.toLowerCase().includes(term)));
    if (!snippet || snippet.split(/\s+/u).filter(Boolean).length > 40 ||
      !terms.every((term) => snippet.toLowerCase().includes(term))) {
      throw new Error(`Gemini game terms for ${sourceName} must fit together in one complete source sentence of 40 words or fewer`);
    }
  }
}

const UNSUPPORTED_CONTEXT = /\b(?:former\s+President|analysts|experts\s+say|observers)\b/giu;
const SUMMARY_CONFLICT_WORD = /\b(?:conflict(?:s|ed|ing)?|contradict\w*|sources\s+differ|differ\s+on|disagree(?:s|d|ing|ment)?|discrepanc(?:y|ies))\b/giu;
const COMPARISON_CONFLICT_WORD = /\b(?:conflict|conflicting|contradict|contradictory)\b/giu;

function conflictReviewFlags(generated) {
  const flags = [];
  for (const [field, pattern] of [["what_happened", SUMMARY_CONFLICT_WORD], ["whats_different", COMPARISON_CONFLICT_WORD]]) {
    for (const match of String(generated?.[field] ?? "").matchAll(pattern)) {
      flags.push({ field, word: match[0].toLowerCase() });
    }
  }
  return flags;
}

function validateGroundingPhrases(generated, story, { summarySources = [] } = {}) {
  const mainExcerpts = story.sources.map((source) => source.excerpt).join(" ").toLowerCase().replace(/\s+/gu, " ");
  const summaryExcerpts = `${mainExcerpts} ${summarySources.map((source) => source.description).join(" ")}`.toLowerCase().replace(/\s+/gu, " ");
  for (const field of ["what_happened", "whats_different", "neutral_headline"]) {
    for (const match of String(generated[field] ?? "").matchAll(UNSUPPORTED_CONTEXT)) {
      const excerpts = field === "whats_different" ? mainExcerpts : summaryExcerpts;
      if (!excerpts.includes(match[0].toLowerCase().replace(/\s+/gu, " "))) {
        throw new Error(`unsupported context phrase in ${field}: ${match[0]}`);
      }
    }
  }
}

function extractGenerated(payload, story, options = {}) {
  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || "")
    .join("")
    .trim();

  if (!text) {
    const reason = payload.promptFeedback?.blockReason || "No text candidate returned";
    throw new Error(`Gemini returned no usable output: ${reason}`);
  }

  let generated;
  try {
    generated = JSON.parse(text);
  } catch {
    throw new Error("Gemini returned text that was not valid JSON");
  }

  if (typeof generated.what_happened !== "string" || typeof generated.neutral_headline !== "string" || !generated.neutral_headline.trim()) {
    throw new Error("Gemini output did not match the expected generated fields");
  }

  if (!usesLeanComparison(story)) {
    validateGroundingPhrases(generated, story, options);
    return { what_happened: generated.what_happened, neutral_headline: generated.neutral_headline.trim() };
  }

  if (
    typeof generated.whats_different !== "string" ||
    !Number.isInteger(generated.framing_strength) || generated.framing_strength < 0 || generated.framing_strength > 2 ||
    !Array.isArray(generated.keywords)
  ) {
    throw new Error("Gemini output did not match the expected news comparison fields");
  }
  if (generated.framing_strength === 0 && !/\b(?:similar|alike|same|no (?:clear|meaningful) difference|little difference)\b/iu.test(generated.whats_different)) {
    throw new Error("framing_strength 0 must plainly say coverage is similar");
  }
  validateGroundingPhrases(generated, story, options);
  validateGeneratedKeywords(generated, story);
  return {
    what_happened: generated.what_happened,
    neutral_headline: generated.neutral_headline.trim(),
    whats_different: generated.whats_different,
    framing_strength: generated.framing_strength,
    keywords: generated.keywords
  };
}

function applyFramingStrength(story, strength) {
  if (!usesLeanComparison(story)) return story;
  if (!Number.isInteger(strength) || strength < 0 || strength > 2) throw new Error("invalid framing strength");
  story.framing_strength = strength;
  story.game_eligible = strength === 2;
  validateStory(story);
  return story;
}

async function generateStory(story, apiKey, chain, onAttempt, options) {
  const result = await generateWithFallback(buildRequestBody(story, options), apiKey, chain, {
    validatePayload: (payload) => extractGenerated(payload, story, options),
    onAttempt: ({ model, attempt, status }) => {
      console.log(`  Gemini model=${model} attempt=${attempt} status=${status}`);
      onAttempt?.();
    }
  });
  return { generated: result.value, model: result.model };
}

async function hasReviewedOutput(outputPath) {
  try {
    await access(outputPath);
  } catch {
    return false;
  }

  try {
    const output = JSON.parse(await readFile(outputPath, "utf8"));
    return output.reviewed_by_human === true;
  } catch (error) {
    console.warn(`  Warning: existing output is unreadable and will be replaced on success: ${error.message}`);
    return false;
  }
}

async function processFile(inputPath, rootFolder, apiKey, chain, position, total, options = {}) {
  const relativePath = path.relative(rootFolder, inputPath);
  const outputPath = outputPathFor(inputPath);
  let attempts = 0;
  console.log(`[${position}/${total}] ${relativePath}`);

  try {
    const story = JSON.parse(await readFile(inputPath, "utf8"));
    if (await ensureSourceIds(story, inputPath)) console.log("  Added permanent source IDs.");
    validateStory(story);
    if (await hasReviewedOutput(outputPath)) {
      console.log("  Skipped: paired output is already human-reviewed.");
      return { status: "skipped", attempts };
    }
    const mode = usesLeanComparison(story) ? "lean comparison" : "neutral summary";
    console.log(`  Generating ${mode}...`);
    const { generated, model } = await generateStory(story, apiKey, chain, () => { attempts += 1; }, options);
    if (usesLeanComparison(story)) {
      applyFramingStrength(story, generated.framing_strength);
      await writeFile(inputPath, `${JSON.stringify(story, null, 2)}\n`, "utf8");
    }
    const output = {
      id: story.id ?? path.parse(inputPath).name,
      generated,
      generation_model: model,
      reviewed_by_human: false
    };
    await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");
    console.log(`  Saved: ${path.relative(rootFolder, outputPath)} | model=${model}`);
    return { status: "generated", attempts };
  } catch (error) {
    if (/^unsupported context phrase in (?:what_happened|whats_different|neutral_headline): /u.test(error.message)) {
      console.log(`GROUNDING_REJECTED ${relativePath} | ${error.message}`);
    }
    console.error(`  Failed: ${error.message}`);
    return { status: "failed", reason: error.message, validationRule: error.validationRule,
      failures: error.failures, attempts };
  }
}

async function generateStoryFile(inputPath, rootFolder, apiKey, chain, position = 1, total = 1, options = {}) {
  return processFile(inputPath, rootFolder, apiKey, chain, position, total, options);
}

async function runBatch(folderPath, apiKey) {
  const rootFolder = path.resolve(folderPath);
  const folderStats = await stat(rootFolder).catch(() => null);
  if (!folderStats?.isDirectory()) {
    throw new Error(`Not a readable folder: ${rootFolder}`);
  }
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set. See README.md for PowerShell setup.");
  }

  const available = process.env.GEMINI_MODEL_CHAIN
    ? process.env.GEMINI_MODEL_CHAIN.split(",").map((model) => model.trim()).filter(Boolean)
    : await listTextModels(apiKey);
  const chain = (await probeModelChain(apiKey, available)).chain;
  if (!chain.length) throw new Error("No available Gemini text-generation model in the configured chain");
  const files = await findStoryFiles(rootFolder);
  console.log(`Found ${files.length} story file${files.length === 1 ? "" : "s"} in ${rootFolder}.`);

  const totals = { generated: 0, skipped: 0, failed: 0 };
  for (const [index, inputPath] of files.entries()) {
    const result = await processFile(inputPath, rootFolder, apiKey, chain, index + 1, files.length);
    totals[result.status] += 1;
  }

  console.log(`Done: ${totals.generated} generated, ${totals.skipped} skipped, ${totals.failed} failed.`);
  return totals;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    throw new Error("Usage: node generate.js <day-folder>");
  }

  const totals = await runBatch(args[0], process.env.GEMINI_API_KEY);
  if (totals.failed > 0) process.exitCode = 1;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  });
}

export {
  applyFramingStrength,
  buildRequestBody,
  buildUserPrompt,
  conflictReviewFlags,
  extractGenerated,
  findStoryFiles,
  generateStoryFile,
  usesLeanComparison,
  outputPathFor,
  runBatch,
  validateGeneratedKeywords,
  validateGroundingPhrases,
  validateStory
};
