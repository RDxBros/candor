import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyFramingStrength,
  buildRequestBody,
  buildUserPrompt,
  conflictReviewFlags,
  extractGenerated,
  usesLeanComparison,
  runBatch,
  validateGeneratedKeywords,
  validateGroundingPhrases,
  validateStory
} from "./generate.js";
import { DEFAULT_GEMINI_MODEL, getGeminiModel } from "./gemini-config.js";
import { SYSTEM_INSTRUCTION } from "./system-instruction.js";

const STORY = {
  id: "good-story",
  topics: ["sports_&_gaming"],
  lean_comparison: false,
  headline: "A test story",
  sources: [
    { source_id: "10000000-0000-4000-8000-000000000001", outlet: "Source A", bias_label: "left", excerpt: "Shared fact and framing A." },
    { source_id: "10000000-0000-4000-8000-000000000002", outlet: "Source B", bias_label: "center", excerpt: "Shared fact and framing B." },
    { source_id: "10000000-0000-4000-8000-000000000003", outlet: "Source C", bias_label: "right", excerpt: "Shared fact and framing C." }
  ]
};

test("Gemini entry points share a supported stable default with an environment override", () => {
  const original = process.env.GEMINI_MODEL;
  try {
    delete process.env.GEMINI_MODEL;
    assert.equal(DEFAULT_GEMINI_MODEL, "gemini-3.1-flash-lite");
    assert.equal(getGeminiModel(), DEFAULT_GEMINI_MODEL);
    process.env.GEMINI_MODEL = "gemini-test-override";
    assert.equal(getGeminiModel(), "gemini-test-override");
  } finally {
    if (original === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = original;
  }
});

test("generation mode and schema branch on lean_comparison", () => {
  const generalBody = buildRequestBody(STORY);
  assert.equal(usesLeanComparison(STORY), false);
  assert.deepEqual(generalBody.generationConfig.responseSchema.required, ["what_happened", "neutral_headline"]);
  assert.equal(buildUserPrompt(STORY).includes("bias_label"), false);

  const technologyStory = { ...STORY, topics: ["technology"] };
  const technologyBody = buildRequestBody(technologyStory);
  assert.equal(usesLeanComparison(technologyStory), false);
  assert.deepEqual(technologyBody.generationConfig.responseSchema.required, ["what_happened", "neutral_headline"]);
  assert.equal(buildUserPrompt(technologyStory).includes("bias_label"), false);

  const newsStory = {
    ...STORY,
    topics: ["news_&_society"],
    lean_comparison: true,
    sources: STORY.sources.map((source, index) => ({
      ...source,
      bias_label: ["left", "center", "right"][index]
    }))
  };
  const newsBody = buildRequestBody(newsStory);
  assert.equal(usesLeanComparison(newsStory), true);
  assert.equal(newsBody.system_instruction.parts[0].text, SYSTEM_INSTRUCTION);
  assert.deepEqual(newsBody.generationConfig.responseSchema.required, [
    "what_happened",
    "neutral_headline",
    "whats_different",
    "framing_strength",
    "keywords"
  ]);
  assert.deepEqual(newsBody.generationConfig.responseSchema.properties.keywords.items.required, [
    "source_name", "bias_label", "terms", "explanation"
  ]);
  assert.match(buildUserPrompt(newsStory), /Every selected term for a source must appear together in one complete source sentence of about 40 words or fewer/);
  assert.match(buildUserPrompt(newsStory), /coverage was largely similar/);
  assert.match(buildUserPrompt(newsStory), /prefer short verbatim terms from that source's headline/);
  assert.match(buildUserPrompt(newsStory), /bias_label: left/);
  assert.match(buildRequestBody(newsStory, { conflictReminder: true }).contents[0].parts[0].text, /REGENERATION CHECK/);
  assert.doesNotMatch(buildRequestBody(newsStory).contents[0].parts[0].text, /REGENERATION CHECK/);
  assert.match(buildUserPrompt(newsStory), /incompatible facts about the same thing/);
  assert.match(buildUserPrompt(newsStory), /Different focus, additional details, or different wording of the same fact are not conflicts/);
  assert.match(newsBody.system_instruction.parts[0].text, /incompatible facts about the same thing/);

  const missingBias = structuredClone(newsStory);
  delete missingBias.sources[0].bias_label;
  assert.throws(() => validateStory(missingBias), /needs a non-empty bias_label/);

  const noComparison = structuredClone(newsStory);
  noComparison.lean_comparison = false;
  noComparison.sources = noComparison.sources.slice(0, 2).map(({ bias_label: _bias, ...source }) => source);
  assert.doesNotThrow(() => validateStory(noComparison));
  assert.deepEqual(buildRequestBody(noComparison).generationConfig.responseSchema.required, ["what_happened", "neutral_headline"]);
  assert.equal(buildUserPrompt(noComparison).includes("bias_label"), false);
  assert.match(buildUserPrompt(noComparison), /incompatible facts about the same thing/);
  assert.match(generalBody.system_instruction.parts[0].text, /incompatible facts about the same thing/);

  const twoSourceGeneralStory = { ...STORY, sources: STORY.sources.slice(0, 2) };
  assert.doesNotThrow(() => validateStory(twoSourceGeneralStory));
  assert.doesNotThrow(() => validateStory(STORY));

  const oneSourceGeneralStory = { ...STORY, sources: STORY.sources.slice(0, 1) };
  assert.throws(() => validateStory(oneSourceGeneralStory), /two or three entries/);

  const fourSourceGeneralStory = {
    ...STORY,
    sources: [...STORY.sources, { source_id: "10000000-0000-4000-8000-000000000004", outlet: "Source D", excerpt: "Another account." }]
  };
  assert.throws(() => validateStory(fourSourceGeneralStory), /two or three entries/);

  const twoSourceNewsStory = { ...newsStory, sources: newsStory.sources.slice(0, 2) };
  assert.throws(() => validateStory(twoSourceNewsStory), /exactly three sources/);

  const duplicateLeanNewsStory = structuredClone(newsStory);
  duplicateLeanNewsStory.sources[1].bias_label = "left";
  assert.throws(() => validateStory(duplicateLeanNewsStory), /exactly one left, one center, and one right/);

  const validGameContent = {
    keywords: newsStory.sources.map((source) => ({
      source_name: source.outlet,
      terms: ["Shared fact"],
      explanation: "“Shared fact” emphasizes the shared detail."
    }))
  };
  assert.doesNotThrow(() => validateGeneratedKeywords(validGameContent, newsStory));
  const leaningExplanation = structuredClone(validGameContent);
  leaningExplanation.keywords[0].explanation = "“Shared fact” reflects left-leaning framing.";
  assert.throws(() => validateGeneratedKeywords(leaningExplanation, newsStory), /implies lean or intent/);
  const intentExplanation = structuredClone(validGameContent);
  intentExplanation.keywords[0].explanation = "“Shared fact” aims to persuade readers.";
  assert.throws(() => validateGeneratedKeywords(intentExplanation, newsStory), /implies lean or intent/);
  const invisibleTerm = structuredClone(validGameContent);
  invisibleTerm.keywords[0].terms = ["not visible"];
  assert.throws(() => validateGeneratedKeywords(invisibleTerm, newsStory), /not visible and explained/);

});

test("richer summary uses extra descriptions while comparison and keywords remain on three main excerpts", () => {
  const news = { ...STORY, lean_comparison: true };
  const summarySources = [{ outlet: "Extra Outlet", description: "Observers discussed the hearing." }];
  const prompt = buildUserPrompt(news, { summarySources });
  assert.match(prompt, /Extra Outlet: Observers discussed the hearing/);
  assert.match(prompt, /ONLY the three main excerpts/);
  assert.doesNotThrow(() => validateGroundingPhrases({ what_happened: "Observers discussed the hearing." }, news, { summarySources }));
  assert.throws(() => validateGroundingPhrases({ whats_different: "Observers discussed the hearing." }, news, { summarySources }), /whats_different/);
  const body = buildRequestBody(news, { summarySources });
  assert.match(body.contents[0].parts[0].text, /Extra Outlet/);
});

test("conflict wording flags apply by generated field, not to game explanations", () => {
  assert.deepEqual(conflictReviewFlags({ what_happened: "The numbers conflict.", whats_different: "The accounts are conflicting and contradict one another.",
    keywords: [{ explanation: "A contradiction is noted." }] }), [
    { field: "what_happened", word: "conflict" },
    { field: "whats_different", word: "conflicting" },
    { field: "whats_different", word: "contradict" }
  ]);
  assert.deepEqual(conflictReviewFlags({ what_happened: "The outlets emphasized different details." }), []);
  assert.deepEqual(conflictReviewFlags({ what_happened: "The sources differ in focus; outlets differ on the date.",
    whats_different: "They disagree about a discrepancy, and later disagreed." }), [
    { field: "what_happened", word: "sources differ" },
    { field: "what_happened", word: "differ on" }
  ]);
  assert.deepEqual(conflictReviewFlags({ whats_different: "The sources differ in focus." }), []);
  assert.deepEqual(conflictReviewFlags({ whats_different: "The accounts are contradictory, not a conflict." }), [
    { field: "whats_different", word: "contradictory" }, { field: "whats_different", word: "conflict" }
  ]);
  // Both discarded day4 drafts recorded only "whats_different: sources differ" after regeneration.
  for (const title of ["Jensen Huang hearing", "Hasan appeal"]) {
    assert.deepEqual(conflictReviewFlags({ whats_different: `${title}: the sources differ in emphasis.` }), []);
  }
});

test("framing strength is validated, legacy stories load, and only rated comparisons become game eligible", () => {
  const comparison = { ...STORY, lean_comparison: true };
  assert.doesNotThrow(() => validateStory(comparison));
  for (const [strength, eligible] of [[0, false], [1, false], [2, true]]) {
    const story = applyFramingStrength(structuredClone(comparison), strength);
    assert.equal(story.framing_strength, strength);
    assert.equal(story.game_eligible, eligible);
    assert.doesNotThrow(() => validateStory(story));
  }
  assert.throws(() => applyFramingStrength(structuredClone(comparison), 3), /invalid framing strength/);
  assert.throws(() => validateStory({ ...comparison, framing_strength: 0, game_eligible: true }), /game_eligible must match/);
});

test("comparison output requires a 0-2 framing rating and plain similarity text for zero", () => {
  const comparison = { ...STORY, lean_comparison: true };
  const keywords = STORY.sources.map((source) => ({ source_name: source.outlet, bias_label: source.bias_label,
    terms: ["Shared fact"], explanation: "“Shared fact” emphasizes the common fact." }));
  const payload = (strength, difference) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({
    what_happened: "A neutral summary.", neutral_headline: "Neutral summary", whats_different: difference, framing_strength: strength, keywords
  }) }] } }] });
  assert.equal(extractGenerated(payload(0, "Coverage was largely similar; details varied."), comparison).framing_strength, 0);
  assert.throws(() => extractGenerated(payload(0, "The sources focused on different details."), comparison), /plainly say coverage is similar/);
  assert.equal(extractGenerated(payload(1, "The sources focused on different details."), comparison).framing_strength, 1);
  assert.throws(() => extractGenerated(payload(3, "The sources differed."), comparison), /expected news comparison fields/);
});

test("unsupported context phrases are rejected unless an excerpt supplies them", () => {
  for (const phrase of ["former President", "analysts", "experts say", "observers"]) {
    assert.throws(() => validateGroundingPhrases({ what_happened: `${phrase} discussed the event.` }, STORY), /unsupported context phrase/);
    assert.doesNotThrow(() => validateGroundingPhrases({ what_happened: `${phrase} discussed the event.` },
      { ...STORY, sources: [{ ...STORY.sources[0], excerpt: `${phrase} discussed the event.` }] }));
  }
  assert.throws(() => validateGroundingPhrases({ what_happened: "Okay.", whats_different: "Observers noted a difference." }, STORY), /whats_different/);
});

test("batch generation recurses, skips reviewed output, and continues after malformed input", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "candor-batch-test-"));
  const category = path.join(folder, "category");
  await mkdir(category);

  await writeFile(path.join(category, "good.json"), JSON.stringify(STORY), "utf8");
  await writeFile(
    path.join(category, "api-fail.json"),
    JSON.stringify({ ...STORY, id: "api-fail", sources: STORY.sources.map((source, index) => index === 0 ? { ...source, excerpt: "Trigger API failure. Shared fact and framing A." } : source) }),
    "utf8"
  );
  await writeFile(path.join(category, "bad.json"), "{not-json", "utf8");
  await writeFile(
    path.join(category, "reviewed.json"),
    JSON.stringify({ ...STORY, id: "reviewed-story" }),
    "utf8"
  );
  await writeFile(
    path.join(category, "reviewed_output.json"),
    JSON.stringify({ reviewed_by_human: true, marker: "keep-me" }),
    "utf8"
  );

  const originalFetch = globalThis.fetch;
  const originalChain = process.env.GEMINI_MODEL_CHAIN;
  process.env.GEMINI_MODEL_CHAIN = "gemini-3.1-flash-lite,gemini-3.8-flash";
  let apiCalls = 0;
  globalThis.fetch = async (_url, options) => {
    apiCalls += 1;
    const request = JSON.parse(options.body);
    const prompt = request.contents[0].parts[0].text;
    if (prompt.includes("Trigger API failure")) {
      return new Response(
        JSON.stringify({ error: { status: "UNAVAILABLE", message: "Mock API outage" } }),
        {
          status: 503,
          headers: { "Content-Type": "application/json", "Retry-After": "0" }
        }
      );
    }
    const generated = {
      what_happened: "A neutral summary.",
      neutral_headline: "Neutral summary",
      whats_different: "The sources emphasized different details.",
      keywords: [
        { source_name: "Source A", bias_label: "left", terms: ["term A"] },
        { source_name: "Source B", bias_label: "center", terms: ["term B"] },
        { source_name: "Source C", bias_label: "right", terms: ["term C"] }
      ]
    };
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(generated) }] } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    const totals = await runBatch(folder, "test-key");
    assert.deepEqual(totals, { generated: 1, skipped: 1, failed: 2 });
    assert.equal(apiCalls, 13);

    const output = JSON.parse(await readFile(path.join(category, "good_output.json"), "utf8"));
    assert.equal(output.id, "good-story");
    assert.equal(output.generated.what_happened, "A neutral summary.");
    assert.equal(output.generation_model, "gemini-3.1-flash-lite");
    assert.equal("whats_different" in output.generated, false);
    assert.equal("keywords" in output.generated, false);
    assert.equal(output.reviewed_by_human, false);

    const reviewed = JSON.parse(
      await readFile(path.join(category, "reviewed_output.json"), "utf8")
    );
    assert.equal(reviewed.marker, "keep-me");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalChain === undefined) delete process.env.GEMINI_MODEL_CHAIN;
    else process.env.GEMINI_MODEL_CHAIN = originalChain;
    await rm(folder, { recursive: true, force: true });
  }
});
