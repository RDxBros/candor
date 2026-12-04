import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFeed } from "./rss.mjs";
import { parseGrouping, pickStories, excerptMatches, copyRetained, dropInvalidStories, writeStories } from "./core.mjs";
import { collectFeeds, runDryRun } from "./run.mjs";

const NOW = new Date("2026-12-03T18:00:00.000Z");
function article(id, category, lean, outlet, title = "Senate passes budget plan after long debate") {
  return { id, category, lean, outlet, outlet_id: outlet.toLowerCase().replaceAll(" ", "-"), tier: "primary", title,
    description: `The ${title.toLowerCase()}. Lawmakers met Thursday to discuss the next steps.`,
    url: `https://example.org/${id}`, published: "2026-12-03T12:00:00.000Z", retrieved: NOW.toISOString() };
}

test("RSS fixture uses description text, recent dates, and canonical URLs", () => {
  const outlet = { id: "fixture", name: "Fixture", category: "technology", tier: "primary", candor_label: null, rating_verified_by_human: false };
  const xml = `<rss><channel><item><title>New chip announced</title><description><![CDATA[<p>A new chip was announced&nbsp;today.</p>]]></description><link>https://example.org/chip?utm_source=rss</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate></item><item><title>Old</title><description>Old details</description><link>https://example.org/old</link><pubDate>Mon, 30 Nov 2026 12:00:00 GMT</pubDate></item></channel></rss>`;
  const items = parseFeed(xml, outlet, NOW.toISOString(), NOW);
  assert.equal(items.length, 1);
  assert.equal(items[0].description, "A new chip was announced today.");
  assert.equal(items[0].url, "https://example.org/chip");
});

test("grouping parser rejects invented IDs, wrong category, and repeated IDs", () => {
  const items = [article("a", "technology", null, "A"), article("b", "technology", null, "B")];
  const valid = { clusters: [{ category: "technology", item_ids: ["a", "b"] }] };
  assert.equal(parseGrouping(valid, items).length, 1);
  assert.throws(() => parseGrouping({ clusters: [{ category: "technology", item_ids: ["a", "missing"] }] }, items));
  assert.throws(() => parseGrouping({ clusters: [{ category: "sports_&_gaming", item_ids: ["a", "b"] }] }, items));
  assert.throws(() => parseGrouping({ clusters: [...valid.clusters, ...valid.clusters] }, items));
});

test("semantic grouping failure drops only the bad cluster", () => {
  const items = [article("a", "technology", null, "A"), article("b", "technology", null, "B"), article("c", "sports_&_gaming", null, "C")];
  const dropped = [];
  const clusters = parseGrouping({ clusters: [
    { category: "technology", item_ids: ["a", "c"] },
    { category: "technology", item_ids: ["a", "b"] }
  ] }, items, { onDropped: (entry) => dropped.push(entry) });
  assert.equal(clusters.length, 1);
  assert.equal(dropped[0].reason, "cluster crosses categories");
});

test("backup feed is fetched only after a primary feed of its lean fails", async () => {
  const outlets = [
    { id: "primary", name: "Primary", category: "news_&_society", tier: "primary", candor_label: "left", rating_verified_by_human: true, feed_url: "https://feeds.example/primary" },
    { id: "backup", name: "Backup", category: "news_&_society", tier: "backup", candor_label: "left", rating_verified_by_human: true, feed_url: "https://feeds.example/backup" }
  ];
  const feed = `<rss><channel><item><title>Senate passes budget plan</title><description>Senators approved the plan.</description><link>https://example.org/news</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>`;
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url); return new Response(feed, { status: url.endsWith("primary") ? 503 : 200 }); };
  const failed = await collectFeeds(outlets, { fetchImpl, now: NOW });
  assert.deepEqual(calls, outlets.map((outlet) => outlet.feed_url));
  assert.equal(failed.items.length, 1);
  calls.length = 0;
  const healthy = await collectFeeds(outlets, { fetchImpl: async (url) => { calls.push(url); return new Response(feed); }, now: NOW });
  assert.deepEqual(calls, [outlets[0].feed_url]);
  assert.equal(healthy.items.length, 1);
});

test("News needs verified Left, Center and Right; other categories need two outlets", () => {
  const left = article("l", "news_&_society", "left", "Left");
  const center = article("c", "news_&_society", "center", "Center");
  const right = article("r", "news_&_society", "right", "Right");
  const techA = article("t1", "technology", null, "A");
  const techB = article("t2", "technology", null, "B");
  const groups = [
    { category: "news_&_society", articles: [left, center, right] },
    { category: "news_&_society", articles: [left, center] },
    { category: "technology", articles: [techA, techB] },
    { category: "technology", articles: [techA, { ...techB, outlet_id: techA.outlet_id }] }
  ];
  const { chosen, dropped } = pickStories(groups, [left, center, right, techA, techB]);
  assert.equal(chosen.length, 2);
  assert.deepEqual(chosen[0].story.sources.map((source) => source.bias_label), ["left", "center", "right"]);
  assert.equal(chosen[0].story.game_eligible, false);
  assert.equal(chosen[1].story.lean_comparison, false);
  assert.ok(dropped.some((entry) => entry.reason === "no verified right source"));
  assert.ok(dropped.some((entry) => entry.reason === "fewer than two distinct outlets"));
});

test("excerpt matching normalizes whitespace and curly quotes, but rejects invented text", () => {
  assert.equal(excerptMatches('A “new” plan is here.', 'A  "new"\nplan is here.'), true);
  assert.equal(excerptMatches("An invented sentence.", "A real description."), false);
});

test("reviewed retained category pairs are copied unchanged", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "candor-retained-test-"));
  try {
    const repo = path.resolve("stories");
    const copied = await copyRetained(repo, temp, 3);
    assert.ok(copied.some((item) => item.category === "life_&_wellness"));
    assert.ok(copied.some((item) => item.category === "money_&_career"));
    for (const item of copied) for (const name of [item.input, item.input.replace(/\.json$/, "_output.json")]) {
      const original = await readFile(path.join(repo, item.from, item.category, name));
      const result = await readFile(path.join(temp, item.category, name));
      assert.deepEqual(result, original);
    }
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test("invalid generated story is dropped while a valid one remains", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "candor-dropped-test-"));
  try {
    const groups = [
      { category: "technology", articles: [article("t1", "technology", null, "A"), article("t2", "technology", null, "B")] },
      { category: "sports_&_gaming", articles: [article("s1", "sports_&_gaming", null, "C"), article("s2", "sports_&_gaming", null, "D")] }
    ];
    const { chosen } = pickStories(groups, groups.flatMap((group) => group.articles));
    const written = await writeStories(temp, chosen);
    await writeFile(written[0].inputPath.replace(/\.json$/, "_output.json"), JSON.stringify({ id: written[0].story.id, generated: { what_happened: "Okay." } }));
    const result = await dropInvalidStories(written, []);
    assert.equal(result.kept.length, 1);
    assert.equal(result.dropped[0].reason, "missing generated output");
    assert.equal((await readdir(path.dirname(written[1].inputPath))).includes(path.basename(written[1].inputPath)), false);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test("fixture-only dry run writes locally, retains old stories, and makes a report", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "candor-pipeline-test-"));
  const outlets = [
    { id: "left", name: "Left", category: "news_&_society", tier: "primary", candor_label: "left", rating_verified_by_human: true, feed_url: "https://feeds.example/left" },
    { id: "center", name: "Center", category: "news_&_society", tier: "primary", candor_label: "center", rating_verified_by_human: true, feed_url: "https://feeds.example/center" },
    { id: "right", name: "Right", category: "news_&_society", tier: "primary", candor_label: "right", rating_verified_by_human: true, feed_url: "https://feeds.example/right" }
  ];
  const fetchImpl = async (url) => new Response(`<rss><channel><item><title>Senate passes budget plan after long debate</title><description>Lawmakers approved a budget plan during a Senate vote.</description><link>https://example.org/${url.split("/").at(-1)}</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>`, { status: 200 });
  try {
    const result = await runDryRun({ day: "day3", out: temp, now: NOW, outletsOverride: outlets, fetchImpl,
      groupFn: async (items) => ({ clusters: parseGrouping({ clusters: [{ category: "news_&_society", item_ids: items.map((item) => item.id) }] }, items), usage: {} }),
      generateFn: async (dayFolder) => {
        const folder = path.join(dayFolder, "news_&_society");
        const input = JSON.parse(await readFile(path.join(folder, "001.json"), "utf8"));
        await writeFile(path.join(folder, "001_output.json"), JSON.stringify({ id: input.id, generated: { what_happened: "A budget plan passed." }, reviewed_by_human: false }));
        return { ok: true, summary: "fixture generator" };
      } });
    assert.equal(result.kept.length, 1);
    assert.ok((await readFile(result.reportPath, "utf8")).includes("Senate passes budget"));
    assert.ok((await readdir(path.join(result.dayFolder, "life_&_wellness"))).length > 0);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
