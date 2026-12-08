import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { validateStory } from "../generate.js";
import { canonicalUrl, combinedExcerpt } from "./rss.mjs";

export const CATEGORIES = ["news_&_society", "technology", "sports_&_gaming", "culture_&_entertainment"];
export const RETAINED = ["life_&_wellness", "money_&_career"];

export function normalizeQuote(value) {
  return String(value).normalize("NFKC").replace(/[‘’‚‛]/gu, "'").replace(/[“”„‟]/gu, '"')
    .replace(/[\u00a0\s]+/gu, " ").trim().toLowerCase();
}

export function excerptMatches(excerpt, feedDescription) {
  const needle = normalizeQuote(excerpt);
  return needle.length > 0 && normalizeQuote(feedDescription).includes(needle);
}

const COMMON_EVENT_WORDS = new Set("about after amid among before could first from into more over their there these those under while with news report says today".split(" "));
function eventTerms(value) {
  return new Set(normalizeQuote(value).match(/[a-z0-9]{4,}/gu)?.filter((word) => !COMMON_EVENT_WORDS.has(word)) ?? []);
}

export function oneArticlePerOutlet(articles, eventDescription) {
  const terms = eventTerms(eventDescription);
  const specificity = (article) => {
    const description = eventTerms(article.description);
    const headline = eventTerms(article.title);
    return [...terms].reduce((score, term) => score + (description.has(term) ? 2 : headline.has(term) ? 1 : 0), 0);
  };
  const best = new Map();
  for (const article of articles) {
    const previous = best.get(article.outlet_id);
    if (!previous || specificity(article) > specificity(previous) ||
      (specificity(article) === specificity(previous) && article.description.length > previous.description.length) ||
      (specificity(article) === specificity(previous) && article.description.length === previous.description.length &&
        Date.parse(article.published) > Date.parse(previous.published))) best.set(article.outlet_id, article);
  }
  return [...best.values()];
}

function overlapScore(left, right) {
  const a = eventTerms(left);
  const b = eventTerms(right);
  if (!a.size || !b.size) return 0;
  return [...a].filter((term) => b.has(term)).length / Math.max(a.size, b.size);
}

function selectedEventTerms(value) {
  return new Set([...eventTerms(value)].map((term) =>
    /^renam(?:e|es|ed|ing)$/u.test(term) ? "rename" : term));
}

function selectedEventOverlap(left, right) {
  const a = selectedEventTerms(left);
  const b = selectedEventTerms(right);
  const shared = [...a].filter((term) => b.has(term)).length;
  return { shared, ratio: shared / Math.max(a.size, b.size, 1) };
}

function selectedStoryEventMatch(left, right) {
  const urls = new Set(left.story.sources.map((source) => source.url));
  if (right.story.sources.some((source) => urls.has(source.url))) return "shared source URL";
  const descriptions = selectedEventOverlap(left.cluster?.eventDescription ?? left.story.headline,
    right.cluster?.eventDescription ?? right.story.headline);
  if (descriptions.shared >= 5 && descriptions.ratio >= 0.6) return "matching event key terms";
  const headlines = selectedEventOverlap(left.story.headline, right.story.headline);
  if (headlines.shared >= 4 && headlines.ratio >= 0.75) return "matching headline key terms";
  return null;
}

function categoryFit(candidate) {
  const category = candidate.story.topics[0];
  const event = candidate.cluster?.eventDescription ?? candidate.story.headline;
  if (category === "news_&_society" && /\b(?:president|government|federal|congress|senate|house|court|executive order|governor|administration)\b/iu.test(event)) return 100;
  if (category === "technology" && /\b(?:technology|software|app|chip|ai|device|computer|internet)\b/iu.test(event)) return 50;
  if (category === "sports_&_gaming" && /\b(?:game|match|team|player|league|tournament|championship)\b/iu.test(event)) return 50;
  if (category === "culture_&_entertainment" && /\b(?:film|music|actor|artist|album|concert|show)\b/iu.test(event)) return 50;
  return 0;
}

export function dedupeSelectedStories(chosen) {
  const kept = [];
  const merges = [];
  for (const candidate of chosen) {
    const index = kept.findIndex((other) => selectedStoryEventMatch(other, candidate));
    if (index < 0) { kept.push(candidate); continue; }
    const previous = kept[index];
    const reason = selectedStoryEventMatch(previous, candidate);
    const winner = categoryFit(candidate) > categoryFit(previous) ? candidate : previous;
    const loser = winner === candidate ? previous : candidate;
    kept[index] = winner;
    merges.push({ fromIndex: loser.cluster?.clusterIndex, toIndex: winner.cluster?.clusterIndex,
      fromDescription: loser.cluster?.eventDescription ?? loser.story.headline,
      toDescription: winner.cluster?.eventDescription ?? winner.story.headline,
      fromCategory: loser.story.topics[0], toCategory: winner.story.topics[0], reason });
  }
  const position = new Map(chosen.map((candidate, index) => [candidate, index]));
  kept.sort((a, b) => CATEGORIES.indexOf(a.story.topics[0]) - CATEGORIES.indexOf(b.story.topics[0]) ||
    position.get(a) - position.get(b));
  return { chosen: kept, merges };
}

function sameEvent(left, right) {
  const urls = new Set(left.articles.map((article) => article.url));
  if (right.articles.some((article) => urls.has(article.url))) return "shared article URL";
  const outlets = new Set(left.articles.map((article) => article.outlet_id));
  const sharedOutlet = right.articles.some((article) => outlets.has(article.outlet_id));
  const descriptionScore = overlapScore(left.eventDescription, right.eventDescription);
  const sharedHeadlines = left.articles.some((a) => right.articles.some((b) => overlapScore(a.title, b.title) >= 0.72));
  if ((sharedOutlet && descriptionScore >= 0.58 && sharedHeadlines) || descriptionScore >= 0.84) {
    return "matching event descriptions and outlet coverage";
  }
  return null;
}

function eventPriority(cluster) {
  return (cluster.category === "news_&_society" && cluster.usPolitical ? 100 : 0) + cluster.articles.length;
}

export function mergeDuplicateEvents(clusters) {
  const kept = [];
  const merges = [];
  for (const cluster of clusters) {
    const match = kept.find((existing) => sameEvent(existing, cluster));
    if (!match) { kept.push({ ...cluster }); continue; }
    const reason = sameEvent(match, cluster);
    const preferred = eventPriority(cluster) > eventPriority(match) ? cluster : match;
    const other = preferred === cluster ? match : cluster;
    const mergedArticles = oneArticlePerOutlet([...match.articles, ...cluster.articles], preferred.eventDescription);
    const replacement = { ...preferred, articles: mergedArticles };
    kept[kept.indexOf(match)] = replacement;
    merges.push({ fromIndex: other.clusterIndex, toIndex: preferred.clusterIndex,
      fromDescription: other.eventDescription, toDescription: preferred.eventDescription,
      fromCategory: other.category, toCategory: preferred.category, reason });
  }
  return { clusters: kept, merges };
}

export function parseGrouping(raw, items, { onDropped } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Array.isArray(raw.clusters) || Object.keys(raw).some((key) => key !== "clusters")) {
    throw new Error("invalid grouping response");
  }
  const byId = new Map(items.map((item) => [item.id, item]));
  const seen = new Set();
  const accepted = [];
  for (const [index, cluster] of raw.clusters.entries()) {
    let reason = null;
    if (!cluster || typeof cluster !== "object" || Array.isArray(cluster) ||
      Object.keys(cluster).some((key) => !["category", "event_description", "us_political", "us_political_reason", "news_focus", "main_subject", "item_ids"].includes(key)) ||
      !CATEGORIES.includes(cluster.category) ||
      typeof cluster.event_description !== "string" || !cluster.event_description.trim() || /[\r\n]/u.test(cluster.event_description) ||
      typeof cluster.us_political !== "boolean" ||
      typeof cluster.us_political_reason !== "string" || /[\r\n]/u.test(cluster.us_political_reason) ||
      (cluster.us_political && !cluster.us_political_reason.trim()) ||
      !["us_political", "international", "society", "other"].includes(cluster.news_focus) ||
      typeof cluster.main_subject !== "string" || /[\r\n]/u.test(cluster.main_subject) ||
      (cluster.category === "news_&_society" && cluster.us_political !== (cluster.news_focus === "us_political")) ||
      !Array.isArray(cluster.item_ids) ||
      cluster.item_ids.length < 2 || cluster.item_ids.some((id) => typeof id !== "string" || !byId.has(id) || seen.has(id))) {
      reason = "invalid IDs or cluster shape";
    }
    const articles = reason ? [] : cluster.item_ids.map((id) => byId.get(id));
    if (!reason && !articles.every((article) => Number.isFinite(Date.parse(article.published)))) reason = "invalid published date";
    if (!reason && Math.max(...articles.map((article) => Date.parse(article.published))) - Math.min(...articles.map((article) => Date.parse(article.published))) > 48 * 60 * 60_000) reason = "articles are too far apart in time";
    if (reason) {
      if (!onDropped) throw new Error(`cluster ${index + 1}: ${reason}`);
      onDropped({ clusterIndex: index + 1, category: CATEGORIES.includes(cluster?.category) ? cluster.category : "unknown", title: cluster?.event_description ?? `Cluster ${index + 1}`, reason });
      continue;
    }
    for (const id of cluster.item_ids) seen.add(id);
    accepted.push({ clusterIndex: index + 1, category: cluster.category, eventDescription: cluster.event_description.trim(),
      usPolitical: cluster.us_political, usPoliticalReason: cluster.us_political_reason.trim(),
      newsFocus: cluster.news_focus, mainSubject: cluster.main_subject.trim(),
      articles: oneArticlePerOutlet(articles, cluster.event_description) });
  }
  return accepted;
}

export function checkCluster(cluster) {
  const distinctOutlets = new Set(cluster.articles.map((item) => item.outlet_id));
  if (distinctOutlets.size < 2) return "fewer than two distinct outlets";
  const event = cluster.eventDescription ?? "";
  if (cluster.category === "news_&_society" && cluster.newsFocus === "society" &&
    cluster.articles.some((item) => item.category === "sports_&_gaming") &&
    /\b(?:basketball|football|baseball|soccer|hockey|golf|tennis|formula 1|player|teammates?)\b/iu.test(event) &&
    !/\b(?:law|legislation|policy|public health|education|school|court|criminal charges)\b/iu.test(event)) {
    return "sports-specific event assigned to News";
  }
  if (cluster.category === "culture_&_entertainment" &&
    /\b(?:president|government|federal|congress|court)\b/iu.test(event) &&
    /\b(?:pardon|executive order|law|vote|ruling|sentence)\b/iu.test(event)) {
    return "government action assigned to Culture";
  }
  const times = cluster.articles.map((item) => Date.parse(item.published));
  if (times.some((time) => !Number.isFinite(time)) || Math.max(...times) - Math.min(...times) > 48 * 60 * 60_000) {
    return "articles are too far apart in time";
  }
  return null;
}

export function isThreeLeanPolitical(cluster) {
  return cluster.category === "news_&_society" && cluster.usPolitical === true &&
    ["left", "center", "right"].every((lean) => cluster.articles.some((item) => !item.wire && item.lean === lean));
}

function digest(value) { return createHash("sha256").update(value).digest("hex"); }

export function stableUuid(value) {
  const hex = digest(value).slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = "89ab"[Number.parseInt(hex[16], 16) % 4];
  const joined = hex.join("");
  return `${joined.slice(0, 8)}-${joined.slice(8, 12)}-${joined.slice(12, 16)}-${joined.slice(16, 20)}-${joined.slice(20)}`;
}

function pickArticles(cluster) {
  const recent = [...cluster.articles].sort((a, b) => Date.parse(b.published) - Date.parse(a.published) || a.outlet_id.localeCompare(b.outlet_id));
  if (isThreeLeanPolitical(cluster)) {
    return ["left", "center", "right"].map((lean) => recent.find((item) => !item.wire && item.lean === lean));
  }
  const picked = [];
  for (const item of recent) {
    if (!picked.some((other) => other.outlet_id === item.outlet_id)) picked.push(item);
    if (picked.length === 3) break;
  }
  return picked;
}

export function buildStory(cluster) {
  const articles = pickArticles(cluster);
  const selectedUrls = new Set(articles.map((article) => article.url));
  const extraArticles = cluster.articles.filter((article) => {
    if (selectedUrls.has(article.url) || !article.description?.trim()) return false;
    try { return new URL(article.url).protocol === "https:"; } catch { return false; }
  }).sort((a, b) => b.description.length - a.description.length || Date.parse(b.published) - Date.parse(a.published));
  const summaryArticles = [...articles];
  for (const article of extraArticles) {
    if (summaryArticles.length >= 8) break;
    if (!summaryArticles.some((item) => item.url === article.url || item.outlet_id === article.outlet_id)) summaryArticles.push(article);
  }
  const moreCoverage = summaryArticles.slice(articles.length, articles.length + 6);
  const id = `feed-${digest(articles.map((article) => article.url).sort().join("|" )).slice(0, 16)}`;
  const newest = articles.reduce((a, b) => Date.parse(a.published) >= Date.parse(b.published) ? a : b);
  const story = {
    id, date: newest.published.slice(0, 10), topics: [cluster.category], headline: newest.title,
    ...(cluster.category === "news_&_society" ? { coverage_count: cluster.articles.length } : {}),
    sources: articles.map((article) => ({
      outlet: article.outlet, excerpt: article.excerpt ?? combinedExcerpt(article.title, article.description), url: article.url,
      source_id: stableUuid(`${id}|${article.outlet_id}|${article.url}`),
      ...(isThreeLeanPolitical(cluster) ? { bias_label: article.lean } : {}),
      feed_provenance: { url: article.url, published: article.published, retrieved: article.retrieved }
    })),
    ...(moreCoverage.length ? { more_coverage: moreCoverage.map((article) => ({ outlet: article.outlet, url: article.url })) } : {}),
    lean_comparison: isThreeLeanPolitical(cluster),
    ...(cluster.category === "news_&_society" ? { game_eligible: false } : {})
  };
  return { story, articles, cluster, summarySources: summaryArticles.map((article) => ({
    outlet: article.outlet, url: article.url, description: article.description ?? ""
  })) };
}

export function storyLimit(category) {
  return category === "sports_&_gaming" || category === "news_&_society" ? 5 : 3;
}

export function newsBalanceReason(cluster, selected) {
  if (cluster.category !== "news_&_society") return null;
  const news = selected.filter((candidate) => candidate.story.topics[0] === "news_&_society");
  const subject = cluster.mainSubject?.trim().toLocaleLowerCase("en-US");
  if (subject && news.filter((candidate) => candidate.cluster.mainSubject?.trim().toLocaleLowerCase("en-US") === subject).length >= 2) {
    return `two News stories already feature ${cluster.mainSubject}`;
  }
  if (cluster.usPolitical && news.filter((candidate) => candidate.cluster.usPolitical).length >= 3) return "three US-political stories already selected";
  return null;
}

export function isNewsAlternative(cluster) {
  return cluster.category === "news_&_society" && ["international", "society"].includes(cluster.newsFocus);
}

export function pickStories(clusters, items, { noCap = false, reserveUrls = true } = {}) {
  const chosen = []; const dropped = [];
  const seenUrls = new Set();
  for (const category of CATEGORIES) {
    const ranked = clusters.filter((cluster) => cluster.category === category)
      .sort((a, b) => (category === "news_&_society" ? Number(isThreeLeanPolitical(b)) - Number(isThreeLeanPolitical(a)) ||
        Number(isNewsAlternative(b)) - Number(isNewsAlternative(a)) : 0) ||
        b.articles.length - a.articles.length ||
        Math.max(...b.articles.map((article) => Date.parse(article.published))) -
        Math.max(...a.articles.map((article) => Date.parse(article.published))));
    let count = 0;
    for (const cluster of ranked) {
      const reason = checkCluster(cluster);
      if (reason) { dropped.push({ clusterIndex: cluster.clusterIndex, category, title: cluster.eventDescription, reason }); continue; }
      const limit = storyLimit(category);
      if (!noCap && count === limit) { dropped.push({ clusterIndex: cluster.clusterIndex, category, title: cluster.eventDescription, reason: `category already has ${limit} stories` }); continue; }
      const balanceReason = !noCap && newsBalanceReason(cluster, chosen);
      if (balanceReason) { dropped.push({ clusterIndex: cluster.clusterIndex, category, title: cluster.eventDescription, reason: balanceReason }); continue; }
      const candidate = buildStory(cluster);
      if (reserveUrls && candidate.articles.some((article) => seenUrls.has(article.url))) {
        dropped.push({ clusterIndex: cluster.clusterIndex, category, title: cluster.eventDescription, reason: "article already used" }); continue;
      }
      if (reserveUrls) for (const article of candidate.articles) seenUrls.add(article.url);
      chosen.push(candidate); count += 1;
    }
  }
  const clusteredUrls = new Set(clusters.flatMap((cluster) => cluster.articles.map((article) => article.url)));
  for (const item of items) if (!clusteredUrls.has(item.url)) dropped.push({ category: item.category, title: item.title, reason: "not in a same-event cluster" });
  return { chosen, dropped };
}

export function validateCandidate(story, articles) {
  try { validateStory(story); } catch { return "existing story validation failed"; }
  if (!CATEGORIES.includes(story.topics[0])) return "unexpected category";
  if (story.sources.length !== articles.length) return "source count mismatch";
  if (story.lean_comparison && (story.topics[0] !== "news_&_society" ||
    !["left", "center", "right"].every((lean) => story.sources.some((source) => source.bias_label === lean)))) return "incorrect lean comparison flag";
  if (!story.lean_comparison && story.sources.some((source) => source.bias_label !== undefined)) return "non-political story has a lean label";
  if (story.framing_strength !== undefined && story.game_eligible !== (story.lean_comparison && story.framing_strength === 2)) return "incorrect game eligibility for framing strength";
  if (story.framing_strength === undefined && story.game_eligible === true) return "unrated story is game eligible";
  const seen = new Set();
  for (const [index, source] of story.sources.entries()) {
    const article = articles[index];
    if (!article || !excerptMatches(source.excerpt, article.excerpt ?? combinedExcerpt(article.title, article.description))) return "excerpt absent from combined feed text";
    if (canonicalUrl(source.url) !== article.url || source.feed_provenance?.url !== article.url) return "source URL does not match feed provenance";
    if (source.bias_label !== undefined && (article.wire || source.bias_label !== article.lean || !story.lean_comparison)) return "wire or unverified source has a lean label";
    if (seen.has(source.outlet.toLowerCase())) return "duplicate outlet";
    seen.add(source.outlet.toLowerCase());
  }
  return null;
}

export async function writeStories(dayFolder, candidates) {
  const written = [];
  for (const category of CATEGORIES) {
    const list = candidates.filter(({ story }) => story.topics[0] === category);
    if (!list.length) continue;
    const categoryFolder = path.join(dayFolder, category);
    await mkdir(categoryFolder, { recursive: true });
    for (const [index, candidate] of list.entries()) {
      const inputPath = path.join(categoryFolder, `${String(index + 1).padStart(3, "0")}.json`);
      await writeFile(inputPath, `${JSON.stringify(candidate.story, null, 2)}\n`, { flag: "wx" });
      written.push({ ...candidate, inputPath });
    }
  }
  return written;
}

export async function copyRetained(repoStoriesFolder, dayFolder, dayNumber) {
  const dayFolders = (await readdir(repoStoriesFolder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && /^day[0-9]+$/.test(entry.name) && Number(entry.name.slice(3)) < dayNumber)
    .sort((a, b) => Number(b.name.slice(3)) - Number(a.name.slice(3)));
  const copied = [];
  for (const category of RETAINED) {
    for (const day of dayFolders) {
      const categoryFolder = path.join(repoStoriesFolder, day.name, category);
      const names = await readdir(categoryFolder).catch(() => []);
      const pairs = [];
      for (const name of names.filter((value) => /^\d+\.json$/.test(value)).sort()) {
        const outputName = name.replace(/\.json$/, "_output.json");
        if (!names.includes(outputName)) continue;
        const output = JSON.parse(await readFile(path.join(categoryFolder, outputName), "utf8"));
        if (output.reviewed_by_human === true) pairs.push([name, outputName]);
      }
      if (!pairs.length) continue;
      const target = path.join(dayFolder, category);
      await mkdir(target, { recursive: true });
      for (const [input, output] of pairs) {
        await copyFile(path.join(categoryFolder, input), path.join(target, input));
        await copyFile(path.join(categoryFolder, output), path.join(target, output));
        copied.push({ category, from: day.name, input });
      }
      break;
    }
  }
  return copied;
}

export async function dropInvalidStories(written, allInputFiles, generatedRequired = true, failureReasons = new Map()) {
  const kept = []; const dropped = [];
  const ids = new Set();
  for (const candidate of written) {
    const outputPath = candidate.inputPath.replace(/\.json$/, "_output.json");
    candidate.story = JSON.parse(await readFile(candidate.inputPath, "utf8"));
    let reason = validateCandidate(candidate.story, candidate.articles);
    if (!reason && ids.has(candidate.story.id)) reason = "duplicate story ID";
    if (!reason && generatedRequired) {
      try {
        const output = JSON.parse(await readFile(outputPath, "utf8"));
        if (output.id !== candidate.story.id || typeof output.generated?.what_happened !== "string" || !output.generated.what_happened.trim() ||
          typeof output.generated?.neutral_headline !== "string" || !output.generated.neutral_headline.trim()) reason = "invalid generated output";
        if (!reason && candidate.story.lean_comparison &&
          (output.generated?.framing_strength !== candidate.story.framing_strength ||
            ![0, 1, 2].includes(candidate.story.framing_strength))) reason = "missing or inconsistent framing strength";
      } catch { reason = failureReasons.get(candidate.inputPath) ?? "missing generated output"; }
    }
    if (reason) {
      dropped.push({ clusterIndex: candidate.cluster?.clusterIndex, category: candidate.story.topics[0], title: candidate.story.headline, reason });
      await rm(candidate.inputPath, { force: true });
      await rm(outputPath, { force: true });
    } else { ids.add(candidate.story.id); kept.push(candidate); }
  }
  for (const inputPath of allInputFiles) {
    const raw = JSON.parse(await readFile(inputPath, "utf8"));
    if (ids.has(raw.id)) throw new Error("duplicate ID between retained and new stories");
    ids.add(raw.id);
  }
  return { kept, dropped };
}

export async function capGeneratedStories(kept) {
  const selected = []; const dropped = []; const counts = new Map();
  for (const candidate of kept) {
    const category = candidate.story.topics[0];
    const limit = storyLimit(category);
    const count = counts.get(category) ?? 0;
    if (count < limit) {
      selected.push(candidate); counts.set(category, count + 1);
    } else {
      dropped.push({ clusterIndex: candidate.cluster?.clusterIndex, category, title: candidate.story.headline, reason: `category already has ${limit} generated stories` });
      await rm(candidate.inputPath, { force: true });
      await rm(candidate.inputPath.replace(/\.json$/, "_output.json"), { force: true });
    }
  }
  return { kept: selected, dropped };
}

export async function validateWholeFolder(dayFolder, newStories) {
  const byId = new Map(newStories.map((candidate) => [candidate.story.id, candidate]));
  const seen = new Set();
  let newCount = 0;
  for (const category of [...CATEGORIES, ...RETAINED]) {
    const folder = path.join(dayFolder, category);
    for (const name of (await readdir(folder).catch(() => [])).filter((value) => /^\d+\.json$/.test(value))) {
      const input = JSON.parse(await readFile(path.join(folder, name), "utf8"));
      validateStory(input);
      if (input.topics?.[0] !== category || seen.has(input.id)) throw new Error("folder category or story ID is invalid");
      seen.add(input.id);
      const output = JSON.parse(await readFile(path.join(folder, name.replace(/\.json$/, "_output.json")), "utf8"));
      if (output.id !== input.id || typeof output.generated?.what_happened !== "string" || !output.generated.what_happened.trim() ||
        (byId.has(input.id) && (typeof output.generated?.neutral_headline !== "string" || !output.generated.neutral_headline.trim()))) {
        throw new Error("missing or invalid generated output");
      }
      if (byId.has(input.id)) {
        const candidate = byId.get(input.id);
        const reason = validateCandidate(input, candidate.articles);
        if (reason) throw new Error(`final feed validation failed: ${reason}`);
        newCount += 1;
      } else if (output.reviewed_by_human !== true) throw new Error("retained story is not reviewed");
    }
  }
  if (newCount !== newStories.length) throw new Error("final new-story count mismatch");
  return { total: seen.size, newCount };
}
