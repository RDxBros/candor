import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { validateStory } from "../generate.js";
import { canonicalUrl } from "./rss.mjs";

export const CATEGORIES = ["news_&_society", "technology", "sports_&_gaming", "culture_&_entertainment"];
export const RETAINED = ["life_&_wellness", "money_&_career"];
const STOP_WORDS = new Set("about after again amid among before could first from into latest more over says their there these those under while would with trump president news today story report reports".split(" "));

export function normalizeQuote(value) {
  return String(value).normalize("NFKC").replace(/[‘’‚‛]/gu, "'").replace(/[“”„‟]/gu, '"')
    .replace(/[\u00a0\s]+/gu, " ").trim().toLowerCase();
}

export function excerptMatches(excerpt, feedDescription) {
  const needle = normalizeQuote(excerpt);
  return needle.length > 0 && normalizeQuote(feedDescription).includes(needle);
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
      Object.keys(cluster).some((key) => !["category", "item_ids"].includes(key)) ||
      !CATEGORIES.includes(cluster.category) || !Array.isArray(cluster.item_ids) ||
      cluster.item_ids.length < 2 || cluster.item_ids.some((id) => typeof id !== "string" || !byId.has(id) || seen.has(id))) {
      reason = "invalid IDs, category, or cluster shape";
    }
    const articles = reason ? [] : cluster.item_ids.map((id) => byId.get(id));
    if (!reason && articles.some((article) => article.category !== cluster.category)) reason = "cluster crosses categories";
    if (reason) {
      if (!onDropped) throw new Error(`cluster ${index + 1}: ${reason}`);
      onDropped({ category: CATEGORIES.includes(cluster?.category) ? cluster.category : "unknown", title: articles[0]?.title ?? `Cluster ${index + 1}`, reason });
      continue;
    }
    for (const id of cluster.item_ids) seen.add(id);
    accepted.push({ category: cluster.category, articles });
  }
  return accepted;
}

function titleTerms(title) {
  return new Set(normalizeQuote(title).match(/[a-z0-9]{5,}/gu)?.filter((word) => !STOP_WORDS.has(word)) ?? []);
}

function sameEventSignal(articles) {
  const terms = articles.map((article) => titleTerms(article.title));
  return terms.every((left, index) => index === 0 || [...left].some((term) => terms[0].has(term)));
}

export function checkCluster(cluster) {
  const distinctOutlets = new Set(cluster.articles.map((item) => item.outlet_id));
  if (distinctOutlets.size < 2) return "fewer than two distinct outlets";
  if (!sameEventSignal(cluster.articles)) return "headlines have no shared event term";
  const times = cluster.articles.map((item) => Date.parse(item.published));
  if (times.some((time) => !Number.isFinite(time)) || Math.max(...times) - Math.min(...times) > 36 * 60 * 60_000) {
    return "articles are too far apart in time";
  }
  if (cluster.category === "news_&_society") {
    for (const lean of ["left", "center", "right"]) {
      if (!cluster.articles.some((item) => item.lean === lean)) return `no verified ${lean} source`;
    }
  }
  return null;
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
  if (cluster.category === "news_&_society") {
    return ["left", "center", "right"].map((lean) => recent.find((item) => item.lean === lean));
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
  const id = `feed-${digest(articles.map((article) => article.url).sort().join("|" )).slice(0, 16)}`;
  const newest = articles.reduce((a, b) => Date.parse(a.published) >= Date.parse(b.published) ? a : b);
  const story = {
    id, date: newest.published.slice(0, 10), topics: [cluster.category], headline: newest.title,
    sources: articles.map((article) => ({
      outlet: article.outlet, excerpt: article.description, url: article.url,
      source_id: stableUuid(`${id}|${article.outlet_id}|${article.url}`),
      ...(article.lean ? { bias_label: article.lean } : {}),
      feed_provenance: { url: article.url, published: article.published, retrieved: article.retrieved }
    })),
    lean_comparison: cluster.category === "news_&_society",
    ...(cluster.category === "news_&_society" ? { game_eligible: false } : {})
  };
  return { story, articles };
}

export function pickStories(clusters, items) {
  const chosen = []; const dropped = [];
  const seenUrls = new Set();
  for (const category of CATEGORIES) {
    const ranked = clusters.filter((cluster) => cluster.category === category)
      .sort((a, b) => Math.max(...b.articles.map((article) => Date.parse(article.published))) -
        Math.max(...a.articles.map((article) => Date.parse(article.published))));
    let count = 0;
    for (const cluster of ranked) {
      const reason = checkCluster(cluster);
      if (reason) { dropped.push({ category, title: cluster.articles[0].title, reason }); continue; }
      if (count === 3) { dropped.push({ category, title: cluster.articles[0].title, reason: "category already has three stories" }); continue; }
      const candidate = buildStory(cluster);
      if (candidate.articles.some((article) => seenUrls.has(article.url))) {
        dropped.push({ category, title: candidate.story.headline, reason: "article already used" }); continue;
      }
      for (const article of candidate.articles) seenUrls.add(article.url);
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
  if (story.lean_comparison !== (story.topics[0] === "news_&_society")) return "incorrect lean comparison flag";
  if (story.lean_comparison && story.game_eligible !== false) return "News game eligibility must remain false before review";
  const seen = new Set();
  for (const [index, source] of story.sources.entries()) {
    const article = articles[index];
    if (!article || !excerptMatches(source.excerpt, article.description)) return "excerpt absent from feed description";
    if (canonicalUrl(source.url) !== article.url || source.feed_provenance?.url !== article.url) return "source URL does not match feed provenance";
    if (source.bias_label !== undefined && source.bias_label !== article.lean) return "unverified or incorrect lean";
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

export async function dropInvalidStories(written, allInputFiles, generatedRequired = true) {
  const kept = []; const dropped = [];
  const ids = new Set();
  for (const candidate of written) {
    const outputPath = candidate.inputPath.replace(/\.json$/, "_output.json");
    let reason = validateCandidate(candidate.story, candidate.articles);
    if (!reason && ids.has(candidate.story.id)) reason = "duplicate story ID";
    if (!reason && generatedRequired) {
      try {
        const output = JSON.parse(await readFile(outputPath, "utf8"));
        if (output.id !== candidate.story.id || typeof output.generated?.what_happened !== "string" || !output.generated.what_happened.trim()) reason = "invalid generated output";
      } catch { reason = "missing generated output"; }
    }
    if (reason) {
      dropped.push({ category: candidate.story.topics[0], title: candidate.story.headline, reason });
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
      if (output.id !== input.id || typeof output.generated?.what_happened !== "string" || !output.generated.what_happened.trim()) {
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
