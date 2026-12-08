import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFeed, cleanExcerpt, completeDescription, combinedExcerpt, excludedFeedItem, wireReason, nonEnglishReason, fetchOutlet } from "./rss.mjs";
import { parseGrouping, pickStories, mergeDuplicateEvents, dedupeSelectedStories, isThreeLeanPolitical, excerptMatches, copyRetained, dropInvalidStories, capGeneratedStories, writeStories, buildStory } from "./core.mjs";
import { collectFeeds, groupWithGemini, groupBatches, splitGroupingBatch, batchForItem, runDryRun } from "./run.mjs";

const NOW = new Date("2026-12-03T18:00:00.000Z");
function article(id, category, lean, outlet, title = "Senate passes budget plan after long debate") {
  return { id, category, lean, outlet, outlet_id: outlet.toLowerCase().replaceAll(" ", "-"), tier: "primary", title,
    description: `The ${title.toLowerCase()}. Lawmakers met Thursday to discuss the next steps.`,
    url: `https://example.org/${id}`, published: "2026-12-03T12:00:00.000Z", retrieved: NOW.toISOString() };
}
function group(category, item_ids, us_political = false) {
  return { category, event_description: "One specific event reported by multiple outlets", us_political,
    us_political_reason: us_political ? "It concerns a US government decision." : "It is outside US politics.",
    news_focus: us_political ? "us_political" : "other", main_subject: "", item_ids };
}

test("RSS fixture uses description text, recent dates, and canonical URLs", () => {
  const outlet = { id: "fixture", name: "Fixture", category: "technology", tier: "primary", candor_label: null, rating_verified_by_human: false };
  const xml = `<rss><channel><item><title>New chip announced</title><description><![CDATA[<p>A new chip was announced&nbsp;today.</p>]]></description><link>https://example.org/chip?utm_source=rss</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate></item><item><title>Old</title><description>Old details</description><link>https://example.org/old</link><pubDate>Mon, 30 Nov 2026 12:00:00 GMT</pubDate></item></channel></rss>`;
  const items = parseFeed(xml, outlet, NOW.toISOString(), NOW);
  assert.equal(items.length, 1);
  assert.equal(items[0].description, "A new chip was announced today.");
  assert.equal(items[0].excerpt, "New chip announced. A new chip was announced today.");
  assert.equal(items[0].url, "https://example.org/chip");
});

test("feed and item language, URL, and title wording remove non-English items with a count", async () => {
  assert.equal(nonEnglishReason("Colton Herta se aleja de Cadillac", "https://sports.example.org/story", "en-US"), "non-English title wording");
  assert.equal(nonEnglishReason("Isack Hadjar logró en Abu Dhabi su primera pole", "https://sports.example.org/story"), "non-English title wording");
  assert.equal(nonEnglishReason("Hadjar secures pole", "https://espndeportes.espn.com/story"), "non-English URL");
  assert.equal(nonEnglishReason("A match is played", "https://sports.example.org/deportes/story"), "non-English URL");
  assert.equal(nonEnglishReason("World leaders meet", "https://example.org/world", "es"), "declared language es");
  assert.equal(nonEnglishReason("José Ramírez hits a home run", "https://example.org/baseball", "en-US"), null);
  const outlet = { id: "fixture", name: "Fixture", category: "sports_&_gaming", tier: "primary", candor_label: null, rating_verified_by_human: false,
    feed_url: "https://feeds.example/sports" };
  const item = (title, url, language = "") => `<item><title>${title}</title><description>A complete report about the event.</description><link>${url}</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate>${language ? `<dc:language>${language}</dc:language>` : ""}</item>`;
  const xml = `<rss><channel><language>en-US</language>${item("José Ramírez hits a home run", "https://example.org/english")}${item("Colton Herta se aleja de Cadillac", "https://example.org/spanish")}${item("World leaders meet", "https://example.org/item-es", "es")}</channel></rss>`;
  const result = await fetchOutlet(outlet, { now: NOW, fetchImpl: async () => new Response(xml) });
  assert.equal(result.items.length, 1);
  assert.equal(result.nonEnglishDropped, 2);
  const foreign = parseFeed(`<rss><channel><language>fr</language>${item("World leaders meet", "https://example.org/french")}</channel></rss>`, outlet, NOW.toISOString(), NOW);
  assert.equal(foreign.length, 0);
});

test("wire credits and URL slugs remove lean eligibility without removing the source", () => {
  assert.equal(wireReason({ url: "https://example.org/ap-budget-vote" }), "AP URL slug");
  assert.equal(wireReason({ url: "https://example.org/story/ap-budget-vote" }), "AP URL slug");
  assert.equal(wireReason({ url: "https://example.org/story/reuters-budget-vote" }), null);
  assert.equal(wireReason({ url: "https://example.org/story", description: "The Associated Press reported the vote." }), "wire credit or description");
  assert.equal(wireReason({ url: "https://example.org/story", credit: "AP" }), null);
  assert.equal(wireReason({ url: "https://example.org/story", credit: "(AP)" }), "wire credit or description");
  assert.equal(wireReason({ url: "https://example.org/story", credit: "(ap)" }), null);
  assert.equal(wireReason({ url: "https://example.org/story", description: "Reuters reported the vote." }), "wire credit or description");
  assert.equal(wireReason({ url: "https://example.org/story", description: "AFP reported the vote." }), "wire credit or description");
  assert.equal(wireReason({ url: "https://example.org/story", description: "This appears in a recap." }), null);
  assert.equal(wireReason({ url: "https://example.org/story" }), null);
  const outlet = { id: "left", name: "Left Outlet", category: "news_&_society", tier: "primary", candor_label: "left", rating_verified_by_human: true };
  const xml = `<rss><channel><item><title>Senate passes budget</title><description>Associated Press reported that the Senate passed a budget.</description><link>https://example.org/ap-budget-vote</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>`;
  const [wire] = parseFeed(xml, outlet, NOW.toISOString(), NOW);
  assert.equal(wire.lean, null);
  assert.ok(wire.wire);
  const cluster = { category: "news_&_society", usPolitical: true, eventDescription: "Senate passes budget",
    articles: [{ ...article("left", "news_&_society", "left", "Left Outlet"), wire: "AP URL slug" },
      article("center", "news_&_society", "center", "Center Outlet"), article("right", "news_&_society", "right", "Right Outlet")] };
  assert.equal(isThreeLeanPolitical(cluster), false);
  const { chosen } = pickStories([cluster], cluster.articles);
  assert.equal(chosen.length, 1);
  assert.equal(chosen[0].story.lean_comparison, false);
  assert.ok(chosen[0].story.sources.every((source) => source.bias_label === undefined));
  assert.ok(chosen[0].story.sources.some((source) => source.outlet === "Left Outlet"));
});

test("real previously flagged titles and URLs are not treated as wire copy", () => {
  const falsePositives = [
    ["The MacRumors Show: Apple's New (RED) Products and Siri AI Problems", "https://www.macrumors.com/2026/12/04/the-macrumors-show-new-red-products"],
    ["Jake Johnson flips Minn. House district after recount — giving Democrats their biggest majority since 1992", "https://nypost.com/2026/12/03/us-news/jake-johnson-flips-minn-house-district-after-recount-giving-democrats-their-biggest-majority-since-1992"],
    ["Nvidia CEO Jensen Huang’s handwritten notes taken during Senate grilling revealed", "https://nypost.com/2026/12/03/us-news/nvidia-ceo-jensen-huangs-handwritten-notes-taken-during-senate-grilling-revealed"],
    ["Ex-Trump adviser John Bolton to be sentenced for sending classified material to relatives", "https://www.washingtontimes.com/news/2026/dec/4/john-bolton-ex-trump-adviser-sentenced-sending-classified-material"],
    ["Planes drop leaflets over Havana calling for free Cuban elections", "https://www.npr.org/2026/12/04/nx-s1-6065247/planes-drop-leaflets-cuba"],
  ];
  for (const [description, url] of falsePositives) {
    assert.equal(wireReason({ url, description, credit: "AP" }), null, url);
  }
});

test("grouping parser accepts event categories across feed sections and rejects invented/repeated IDs", () => {
  const items = [article("a", "technology", null, "A"), article("b", "technology", null, "B")];
  const valid = { clusters: [group("sports_&_gaming", ["a", "b"])] };
  assert.equal(parseGrouping(valid, items)[0].category, "sports_&_gaming");
  assert.throws(() => parseGrouping({ clusters: [group("technology", ["a", "missing"])] }, items));
  assert.throws(() => parseGrouping({ clusters: [...valid.clusters, ...valid.clusters] }, items));
});

test("grouping keeps the most event-specific complete description per outlet and rejects dates outside 48 hours", () => {
  const items = [article("a", "technology", null, "A", "New chip launches"),
    article("b", "sports_&_gaming", null, "B", "The senator speaks"),
    { ...article("c", "technology", null, "A", "Another headline"), description: "This unrelated article has a very long description about something else entirely." },
    { ...article("d", "technology", null, "D"), published: "2026-12-01T10:00:00.000Z" },
    article("e", "technology", null, "E")];
  const dropped = [];
  const clusters = parseGrouping({ clusters: [
    { ...group("technology", ["a", "c", "b"]), event_description: "New chip launches" },
    group("technology", ["d", "e"]),
    group("news_&_society", ["a", "b"])
  ] }, items, { onDropped: (entry) => dropped.push(entry) });
  assert.equal(clusters.length, 1);
  assert.equal(dropped[0].reason, "articles are too far apart in time");
  assert.equal(clusters[0].articles.length, 2);
  assert.equal(clusters[0].articles[0].id, "a");
  assert.equal(clusters[0].articles[1].title, "The senator speaks");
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

test("two feeds per outlet are deduplicated by canonical URL and include 47-hour-old items", async () => {
  const outlets = [{ id: "a", name: "A", category: "news_&_society", tier: "primary", candor_label: "left",
    rating_verified_by_human: true, feed_url: "https://feeds.example/one", second_feed_url: "https://feeds.example/two" }];
  const feed = `<rss><channel><item><title>A story</title><description>One complete description.</description><link>https://example.org/story?utm_source=rss</link><pubDate>Tue, 01 Dec 2026 19:00:00 GMT</pubDate></item></channel></rss>`;
  const calls = [];
  const result = await collectFeeds(outlets, { now: NOW, fetchImpl: async (url) => { calls.push(url); return new Response(feed); } });
  assert.equal(calls.length, 2);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].url, "https://example.org/story");
});

test("world feed is fetched under the same outlet and deduplicated with its other feeds", async () => {
  const outlet = { id: "bbc", name: "BBC News", category: "news_&_society", tier: "primary", candor_label: "center",
    rating_verified_by_human: true, feed_url: "https://feeds.example/news", second_feed_url: "https://feeds.example/politics",
    world_feed_url: "https://feeds.example/world" };
  const feed = `<rss><channel><item><title>World event</title><description>World event details.</description><link>https://example.org/world?utm_source=rss</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>`;
  const calls = [];
  const result = await collectFeeds([outlet], { now: NOW, fetchImpl: async (url) => { calls.push(url); return new Response(feed); } });
  assert.deepEqual(calls, [outlet.feed_url, outlet.second_feed_url, outlet.world_feed_url]);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].lean, "center");
});

test("News cap, political cap, alternative story, and main-subject limit", () => {
  const cluster = (number, focus, subject, coverage = 3) => ({ category: "news_&_society", clusterIndex: number,
    eventDescription: `Event ${number}`, usPolitical: focus === "us_political", newsFocus: focus, mainSubject: subject,
    articles: Array.from({ length: coverage }, (_, index) => article(`n${number}-${index}`, "news_&_society",
      focus === "us_political" ? ["left", "center", "right"][index] : null, `Outlet ${number}-${index}`)) });
  const groups = [cluster(1, "us_political", "President A"), cluster(2, "us_political", "President A"),
    cluster(3, "us_political", "President A"), cluster(4, "us_political", "Congress"),
    cluster(5, "us_political", "Senate"), cluster(6, "international", ""),
    cluster(7, "society", ""), cluster(8, "other", "")];
  const { chosen, dropped } = pickStories(groups, groups.flatMap((entry) => entry.articles));
  const news = chosen.filter((entry) => entry.story.topics[0] === "news_&_society");
  assert.equal(news.length, 5);
  assert.equal(news.filter((entry) => entry.cluster.usPolitical).length, 3);
  assert.ok(news.some((entry) => entry.cluster.newsFocus === "international"));
  assert.ok(news.some((entry) => entry.cluster.newsFocus === "society"));
  assert.equal(news.filter((entry) => entry.cluster.mainSubject === "President A").length, 2);
  assert.ok(dropped.some((entry) => entry.reason?.includes("two News stories already feature President A")));
  assert.ok(dropped.some((entry) => entry.reason === "three US-political stories already selected"));
});

test("category screen rejects sports-only incidents from News and government pardons from Culture", () => {
  const sportsDispute = { category: "news_&_society", newsFocus: "society", usPolitical: false,
    eventDescription: "Florida basketball player addresses altercation with teammates",
    articles: [article("sports-a", "sports_&_gaming", null, "Sports A"), article("news-a", "news_&_society", null, "News A")] };
  const pardon = { category: "culture_&_entertainment", eventDescription: "President grants pardon to jazz singer",
    articles: [article("culture-a", "culture_&_entertainment", null, "Culture A"), article("news-b", "news_&_society", null, "News B")] };
  const { chosen, dropped } = pickStories([sportsDispute, pardon], [...sportsDispute.articles, ...pardon.articles]);
  assert.equal(chosen.length, 0);
  assert.deepEqual(dropped.map((entry) => entry.reason), ["sports-specific event assigned to News", "government action assigned to Culture"]);
});

test("summary receives at most eight outlet descriptions while extra links stay outside the three game sources", () => {
  const articles = Array.from({ length: 10 }, (_, index) => article(`coverage-${index}`, "news_&_society", null, `Outlet ${index}`));
  const { story, summarySources } = buildStory({ category: "news_&_society", usPolitical: false,
    eventDescription: "One covered event", articles });
  assert.equal(story.sources.length, 3);
  assert.equal(summarySources.length, 8);
  assert.equal(story.more_coverage.length, 5);
  assert.ok(story.more_coverage.every((link) => !story.sources.some((source) => source.url === link.url)));
  assert.ok(summarySources.every((source) => source.description));
});

test("political News prefers three verified leans, with two-outlet fallback; other News uses two outlets", () => {
  const left = article("l", "news_&_society", "left", "Left");
  const center = article("c", "news_&_society", "center", "Center");
  const right = article("r", "news_&_society", "right", "Right");
  const techA = article("t1", "technology", null, "A");
  const techB = article("t2", "technology", null, "B");
  const groups = [
    { category: "news_&_society", usPolitical: true, articles: [left, center, right] },
    { category: "news_&_society", usPolitical: true, articles: [article("l2", "news_&_society", "left", "Left2"), article("c2", "news_&_society", "center", "Center2")] },
    { category: "news_&_society", usPolitical: false, articles: [article("n1", "technology", null, "N1"), article("n2", "technology", null, "N2")] },
    { category: "technology", articles: [techA, techB] },
    { category: "technology", articles: [techA, { ...techB, outlet_id: techA.outlet_id }] }
  ];
  const { chosen, dropped } = pickStories(groups, groups.flatMap((entry) => entry.articles));
  assert.equal(chosen.length, 4);
  assert.deepEqual(chosen[0].story.sources.map((source) => source.bias_label), ["left", "center", "right"]);
  assert.equal(chosen[0].story.game_eligible, false);
  assert.equal(chosen[1].story.lean_comparison, false);
  assert.equal(chosen[2].story.lean_comparison, false);
  assert.ok(chosen[1].story.sources.every((source) => source.bias_label === undefined));
  assert.ok(dropped.some((entry) => entry.reason === "fewer than two distinct outlets"));
});

test("excerpt matching normalizes whitespace and curly quotes, but rejects invented text", () => {
  assert.equal(excerptMatches('A “new” plan is here.', 'A  "new"\nplan is here.'), true);
  assert.equal(excerptMatches("An invented sentence.", "A real description."), false);
});

test("trailing feed truncation and publisher markers are removed before matching", () => {
  for (const marker of [" […]", " [...]", " …", " Continue reading", " The post A story appeared first on Publisher."]) {
    assert.equal(cleanExcerpt(`A complete sentence.${marker}`), "A complete sentence.");
  }
  assert.equal(cleanExcerpt("A complete sentence. […] Continue reading"), "A complete sentence.");
  assert.equal(excerptMatches("A complete sentence.", cleanExcerpt("A complete sentence. […]")), true);
});

test("excerpts include each outlet headline and only complete description sentences", () => {
  assert.equal(completeDescription("Rep. Jones met a U.S. official. A Ph.D. student testified. The meeting then"),
    "Rep. Jones met a U.S. official. A Ph.D. student testified.");
  assert.equal(completeDescription("Sen. Lee spoke on Jan. 4. The next point"), "Sen. Lee spoke on Jan. 4.");
  assert.equal(completeDescription("An analyst previews Chiefs vs."), "");
  assert.equal(combinedExcerpt("Rep. Jones speaks", "Rep. Jones met a U.S. official."),
    "Rep. Jones speaks. Rep. Jones met a U.S. official.");
  assert.equal(excerptMatches("Rep. Jones speaks. Rep. Jones met a U.S. official.",
    combinedExcerpt("Rep. Jones speaks", "Rep. Jones met a U.S. official.")), true);
});

test("MLB title-only feed items remain usable while other empty-description items do not", () => {
  const xml = `<rss><channel><item><title>MLB announces new schedule</title><link>https://example.org/mlb</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>`;
  const outlet = { id: "mlb", name: "MLB.com", category: "sports_&_gaming", tier: "primary", candor_label: null, rating_verified_by_human: false };
  assert.equal(parseFeed(xml, outlet, NOW.toISOString(), NOW)[0].excerpt, "MLB announces new schedule");
  assert.equal(parseFeed(xml, { ...outlet, id: "other" }, NOW.toISOString(), NOW).length, 0);
});

test("live blogs, roundups, sports betting and preview items are excluded before grouping", () => {
  for (const title of ["Live updates: a vote", "What to know today", "Morning news brief", "Open thread", "Daily quiz"]) {
    assert.ok(excludedFeedItem(title, "https://example.org/story", "news_&_society"));
  }
  for (const title of ["Rams odds and picks", "Fantasy football", "How to watch the game", "Mock draft", "Power rankings", "Best bets"]) {
    assert.ok(excludedFeedItem(title, "https://example.org/story", "sports_&_gaming"));
  }
  assert.equal(excludedFeedItem("Rams beat the Chiefs", "https://example.org/game", "sports_&_gaming"), null);
});

test("videos, newsletters, opinion pages, and multi-topic titles are excluded", () => {
  const base = "https://example.org";
  for (const url of ["/video/story", "/videos/story", "/newsletter/daily", "/up-first/story", "/opinion/story", "/analysis/story"]) {
    assert.ok(excludedFeedItem("A direct report", `${base}${url}`, "news_&_society"));
  }
  for (const title of ["Budget vote; team result", "Budget vote And, team result", "Budget vote, Plus another story", "Budget vote and other politics news"]) {
    assert.ok(excludedFeedItem(title, `${base}/story`, "news_&_society"));
  }
  assert.equal(excludedFeedItem("Disney Plus announces a series", `${base}/story`, "culture_&_entertainment"), null);
});

test("same event across batches merges into US politics, while a reaction remains separate", () => {
  const hearing = { clusterIndex: 1, category: "technology", usPolitical: false,
    eventDescription: "Jensen Huang testifies at Senate hearing on Nvidia chip export controls",
    articles: [article("tech-a", "technology", null, "Tech A", "Jensen Huang testifies at Senate hearing"), article("tech-b", "technology", null, "Tech B", "Nvidia chip export hearing begins")] };
  const news = { clusterIndex: 2, category: "news_&_society", usPolitical: true,
    eventDescription: "Jensen Huang testifies at Senate hearing on Nvidia chip export controls",
    articles: [article("news-a", "news_&_society", "left", "News A", "Jensen Huang testifies at Senate hearing"), article("news-b", "news_&_society", "center", "News B", "Nvidia chip export hearing begins")] };
  const reaction = { clusterIndex: 3, category: "news_&_society", usPolitical: true,
    eventDescription: "President comments on Jensen Huang after Senate hearing",
    articles: [article("reaction-a", "news_&_society", "left", "News A", "President comments on Jensen Huang"), article("reaction-b", "news_&_society", "right", "News B", "President reacts to Huang hearing")] };
  const result = mergeDuplicateEvents([hearing, news, reaction]);
  assert.equal(result.clusters.length, 2);
  assert.equal(result.clusters[0].category, "news_&_society");
  assert.equal(result.clusters[0].articles.length, 4);
  assert.deepEqual(result.merges.map((merge) => [merge.fromIndex, merge.toIndex]), [[1, 2]]);
});

test("selected John Wayne government story stays in News and Culture backfills", () => {
  const news = { clusterIndex: 1, category: "news_&_society", usPolitical: true,
    eventDescription: "President Trump renames San Bernardino National Forest and Santiago Peak after John Wayne",
    articles: [article("wayne-left", "news_&_society", "left", "News Left", "Trump renames California landmarks for John Wayne"),
      article("wayne-center", "news_&_society", "center", "News Center", "Trump renames San Bernardino forest"),
      article("wayne-right", "news_&_society", "right", "News Right", "Trump renames Santiago Peak")] };
  const culture = { clusterIndex: 2, category: "culture_&_entertainment", usPolitical: false,
    eventDescription: "Donald Trump signs an order to rename San Bernardino National Forest after John Wayne",
    articles: [article("wayne-culture-a", "culture_&_entertainment", null, "Culture A", "Trump signs John Wayne forest order"),
      article("wayne-culture-b", "culture_&_entertainment", null, "Culture B", "John Wayne forest order signed")] };
  const alternate = { clusterIndex: 3, category: "culture_&_entertainment", usPolitical: false,
    eventDescription: "Film festival opens with three new films",
    articles: [article("film-a", "culture_&_entertainment", null, "Culture C", "Film festival opens"),
      article("film-b", "culture_&_entertainment", null, "Culture D", "Three films open festival")] };
  const { chosen } = pickStories([news, culture, alternate], [news, culture, alternate].flatMap((entry) => entry.articles), { noCap: true, reserveUrls: false });
  const result = dedupeSelectedStories(chosen);
  assert.deepEqual(result.chosen.map((entry) => entry.cluster.clusterIndex), [1, 3]);
  assert.deepEqual(result.merges.map((entry) => [entry.fromIndex, entry.toIndex, entry.fromCategory, entry.toCategory]),
    [[2, 1, "culture_&_entertainment", "news_&_society"]]);
  assert.equal(result.merges[0].reason, "matching event key terms");
});

test("selected stories sharing a source URL merge across categories even with different headlines", () => {
  const news = { clusterIndex: 1, category: "news_&_society", usPolitical: true,
    eventDescription: "Federal agency announces a new rule",
    articles: [article("shared", "news_&_society", null, "Outlet A"), article("news-other", "news_&_society", null, "Outlet B")] };
  const technology = { clusterIndex: 2, category: "technology", usPolitical: false,
    eventDescription: "A software policy update is published",
    articles: [article("shared", "technology", null, "Outlet A"), article("tech-other", "technology", null, "Outlet C")] };
  const { chosen } = pickStories([news, technology], [...news.articles, ...technology.articles], { noCap: true, reserveUrls: false });
  const result = dedupeSelectedStories(chosen);
  assert.equal(result.chosen.length, 1);
  assert.equal(result.chosen[0].story.topics[0], "news_&_society");
  assert.equal(result.merges[0].reason, "shared source URL");
});

test("same-category Hadjar pole stories merge despite distinct source URLs", () => {
  const pole = { clusterIndex: 1, category: "sports_&_gaming", usPolitical: false,
    eventDescription: "Isack Hadjar secures his first career Formula 1 pole position at the Abu Dhabi Grand Prix",
    articles: [article("hadjar-bbc", "sports_&_gaming", null, "BBC Sport", "Hadjar takes maiden F1 pole in Abu Dhabi"),
      article("hadjar-sky", "sports_&_gaming", null, "Sky Sports", "Hadjar claims maiden F1 pole at Abu Dhabi GP")] };
  const reaction = { clusterIndex: 2, category: "sports_&_gaming", usPolitical: false,
    eventDescription: "Lewis Hamilton comments on Isack Hadjar taking pole position at the Abu Dhabi Grand Prix",
    articles: [article("hadjar-yahoo", "sports_&_gaming", null, "Yahoo Sports", "Hamilton ecstatic for Hadjar after Abu Dhabi pole"),
      article("hadjar-bbc-reaction", "sports_&_gaming", null, "BBC Sport", "Hamilton ecstatic for Hadjar after Abu Dhabi pole")] };
  const { chosen } = pickStories([pole, reaction], [...pole.articles, ...reaction.articles], { noCap: true, reserveUrls: false });
  const result = dedupeSelectedStories(chosen);
  assert.equal(result.chosen.length, 1);
  assert.equal(result.chosen[0].cluster.clusterIndex, 1);
  assert.equal(result.merges[0].reason, "matching event key terms");
});

test("batch assignment uses feed section and event keywords", async () => {
  assert.equal(batchForItem({ title: "Senate votes on bill", description: "", category: "news_&_society" }), "us_politics_news");
  assert.equal(batchForItem({ title: "Chiefs win NFL game", description: "", category: "news_&_society" }), "sports");
  const items = [article("a", "sports_&_gaming", null, "A", "NFL game concludes"), article("b", "sports_&_gaming", null, "B", "NFL game concludes")];
  const grouped = await groupBatches(items, "test", { groupFn: async (batch) => ({ clusters: [{ category: "sports_&_gaming", articles: batch, clusterIndex: 1 }], modelClusters: [{ category: "sports_&_gaming", articles: batch, clusterIndex: 1 }], usage: {} }) });
  assert.equal(grouped.batches.find((batch) => batch.batch === "sports").returned, 1);
});

test("grouping batches over 60 split into balanced chunks and retain chunk names", () => {
  assert.deepEqual(splitGroupingBatch("other_news", Array(60).fill(0)).map((chunk) => chunk.items.length), [60]);
  assert.deepEqual(splitGroupingBatch("other_news", Array(61).fill(0)).map((chunk) => chunk.items.length), [31, 30]);
  assert.deepEqual(splitGroupingBatch("other_news", Array(120).fill(0)).map((chunk) => chunk.items.length), [60, 60]);
  const chunks = splitGroupingBatch("other_news", Array.from({ length: 251 }, (_, index) => index));
  assert.deepEqual(chunks.map((chunk) => chunk.items.length), [51, 50, 50, 50, 50]);
  assert.deepEqual(chunks.flatMap((chunk) => chunk.items), Array.from({ length: 251 }, (_, index) => index));
  assert.deepEqual(chunks.map((chunk) => chunk.batch), ["other_news 1/5", "other_news 2/5", "other_news 3/5", "other_news 4/5", "other_news 5/5"]);
});

test("grouping runs each oversized other_news chunk and reports it separately", async () => {
  const items = Array.from({ length: 121 }, (_, index) => article(`local-${index}`, "news_&_society", null, `Outlet ${index}`, "Local event"));
  const calls = [];
  const result = await groupBatches(items, "test", { groupFn: async (chunk) => {
    calls.push(chunk.length);
    return { clusters: [], modelClusters: [], usage: {}, modelUsed: "fixture" };
  } });
  assert.deepEqual(calls, [41, 40, 40]);
  assert.deepEqual(result.batches.filter((batch) => batch.batch.startsWith("other_news")).map((batch) => batch.batch),
    ["other_news 1/3", "other_news 2/3", "other_news 3/3"]);
});

test("sports selects up to five two-outlet events while other categories remain at three", () => {
  const groups = Array.from({ length: 6 }, (_, i) => ({ category: "sports_&_gaming", usPolitical: false,
    articles: [article(`s${i}a`, "sports_&_gaming", null, `Sports A${i}`), article(`s${i}b`, "sports_&_gaming", null, `Sports B${i}`)] }));
  const result = pickStories(groups, groups.flatMap((group) => group.articles));
  assert.equal(result.chosen.length, 5);
  assert.equal(result.dropped[0].reason, "category already has 5 stories");
});

test("grouping retries a 503 and falls back to the next available model", async () => {
  const items = Array.from({ length: 44 }, (_, index) => article(`item-${index + 1}`, "news_&_society", null, `Outlet ${index + 1}`));
  const raw = (count) => ({ item_tags: items.map((item) => ({ item_id: item.id, kind: "report" })),
    clusters: Array.from({ length: count }, (_, index) =>
      group("news_&_society", [`item-${index * 2 + 1}`, `item-${index * 2 + 2}`], true)) });
  const response = (count) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(raw(count)) }] } }],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 30 } }), { status: 200 });
  const seen = [];
  const result = await groupWithGemini(items, "test-key", { fetchImpl: async (url, options) => {
    seen.push({ url, config: JSON.parse(options.body).generationConfig });
    return seen.length === 1 ? new Response("{}", { status: 503, headers: { "Retry-After": "0" } }) : response(4);
  }, chain: ["gemini-3.1-flash-lite", "gemini-3.8-flash"], sleep: async () => {} });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].config.maxOutputTokens, 16_000);
  assert.equal(result.modelUsed, "gemini-3.1-flash-lite");
  assert.equal(result.modelClusters.length, 4);
  const fallback = await groupWithGemini(items, "test-key", { fetchImpl: async (url) =>
    url.includes("gemini-3.1-flash-lite") ? new Response("{}", { status: 503, headers: { "Retry-After": "0" } }) : response(4),
    chain: ["gemini-3.1-flash-lite", "gemini-3.8-flash"], sleep: async () => {} });
  assert.equal(fallback.modelUsed, "gemini-3.8-flash");
  assert.equal(fallback.groupingAttempts.length, 6);
});

test("grouping permits only model-tagged reports as sources", async () => {
  const items = [article("a", "technology", null, "Outlet A"), article("b", "technology", null, "Outlet B"),
    article("c", "technology", null, "Outlet C")];
  const raw = { item_tags: [{ item_id: "a", kind: "report" }, { item_id: "b", kind: "report" },
    { item_id: "c", kind: "opinion" }], clusters: [group("technology", ["a", "b", "c"])] };
  const result = await groupWithGemini(items, "test-key", { chain: ["gemini-3.1-flash-lite"],
    fetchImpl: async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(raw) }] } }] }), { status: 200 }) });
  assert.deepEqual(result.clusters[0].articles.map((item) => item.id), ["a", "b"]);
  assert.equal(result.modelClusters[0].articles.length, 2);
});

test("one exhausted grouping batch is reported while another batch can succeed", async () => {
  const sports = [article("sport-a", "sports_&_gaming", null, "Sports A", "NFL game"), article("sport-b", "sports_&_gaming", null, "Sports B", "NFL game")];
  const tech = [article("tech-a", "technology", null, "Tech A", "Software release"), article("tech-b", "technology", null, "Tech B", "Software release")];
  let calls = 0;
  const result = await groupBatches([...sports, ...tech], "test", { chain: ["gemini-3.1-flash-lite", "gemini-3.8-flash"],
    fetchImpl: async (_url, options) => {
      calls += 1;
      const prompt = JSON.parse(options.body).contents[0].parts[0].text;
      if (prompt.includes("Sports A")) return new Response("{}", { status: 503, headers: { "Retry-After": "0" } });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ item_tags: tech.map((item) => ({ item_id: item.id, kind: "report" })), clusters: [group("technology", ["tech-a", "tech-b"], false)] }) }] } }] }), { status: 200 });
    } });
  assert.equal(result.batches.find((batch) => batch.batch === "sports").error.includes("503"), true);
  assert.equal(result.clusters.length, 1);
  assert.equal(calls, 11);
});

test("all exhausted grouping batches stop the run", async () => {
  const items = [article("a", "sports_&_gaming", null, "A", "NFL game"), article("b", "sports_&_gaming", null, "B", "NFL game")];
  let calls = 0;
  await assert.rejects(() => groupBatches(items, "test", { chain: ["gemini-3.1-flash-lite", "gemini-3.8-flash"], fetchImpl: async () => {
    calls += 1;
    return new Response("{}", { status: 503, headers: { "Retry-After": "0" } });
  } }), /all grouping batches failed/);
  assert.equal(calls, 10);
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
    await writeFile(written[0].inputPath.replace(/\.json$/, "_output.json"), JSON.stringify({ id: written[0].story.id, generated: { what_happened: "Okay.", neutral_headline: "Okay" } }));
    const result = await dropInvalidStories(written, []);
    assert.equal(result.kept.length, 1);
    assert.equal(result.dropped[0].reason, "missing generated output");
    assert.equal((await readdir(path.dirname(written[1].inputPath))).includes(path.basename(written[1].inputPath)), false);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test("a failed candidate is removed and the next ranked story backfills the cap", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "candor-backfill-test-"));
  try {
    const groups = Array.from({ length: 5 }, (_, index) => ({ category: "technology", eventDescription: `Technology event ${index}`,
      articles: [article(`a${index}`, "technology", null, `A${index}`), article(`b${index}`, "technology", null, `B${index}`)] }));
    const { chosen } = pickStories(groups, groups.flatMap((entry) => entry.articles), { noCap: true });
    const written = await writeStories(temp, chosen);
    for (const candidate of written.slice(1)) await writeFile(candidate.inputPath.replace(/\.json$/, "_output.json"),
      JSON.stringify({ id: candidate.story.id, generated: { what_happened: "Okay.", neutral_headline: "Okay" } }));
    const validated = await dropInvalidStories(written, []);
    const capped = await capGeneratedStories(validated.kept);
    assert.equal(capped.kept.length, 3);
    assert.equal(validated.dropped[0].reason, "missing generated output");
    assert.equal(capped.dropped.length, 1);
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
      groupFn: async (items) => ({ clusters: parseGrouping({ clusters: [group("news_&_society", items.map((item) => item.id), true)] }, items), usage: {} }),
      generateFn: async (inputPath, _dayFolder, _apiKey, _chain, _position, _total, options) => {
        const input = JSON.parse(await readFile(inputPath, "utf8"));
        input.framing_strength = 2;
        input.game_eligible = true;
        await writeFile(inputPath, JSON.stringify(input));
        await writeFile(inputPath.replace(/\.json$/, "_output.json"), JSON.stringify({ id: input.id, generated: { what_happened: options?.conflictReminder ? "The budget plan passed." : "The sources differ on the numbers.", neutral_headline: "Senate passes budget plan", framing_strength: 2 }, reviewed_by_human: false }));
        return { status: "generated", attempts: 1 };
      } });
    assert.equal(result.kept.length, 1);
    const report = await readFile(result.reportPath, "utf8");
    assert.ok(report.includes("Senate passes budget"));
    assert.match(report, /## Conflict wording retries[\s\S]*cleared on one regeneration/);
    assert.match(report, /Story candidates tried: 1; generation calls including conflict retries: 2; Gemini HTTP attempts including model retries: 2/);
    assert.match(report, /Neutral headline: Senate passes budget plan/);
    assert.match(report, /## Non-English feed items removed[\s\S]*\| Left \| 0 \|/);
    assert.ok((await readdir(path.join(result.dayFolder, "life_&_wellness"))).length > 0);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test("dry run generates only until the cap and backfills a failed candidate", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "candor-backfill-run-"));
  const outlets = ["a", "b"].map((id) => ({ id, name: `Outlet ${id}`, category: "technology", tier: "primary",
    rating_verified_by_human: false, feed_url: `https://feeds.example/${id}` }));
  const names = ["Quartz", "Marble", "Copper", "Cobalt", "Silver"];
  const fetchImpl = async (url) => {
    const outlet = url.split("/").at(-1);
    return new Response(`<rss><channel>${names.map((name, index) => `<item><title>${name} chip ships</title><description>${name} chip shipped on Thursday.</description><link>https://example.org/${name.toLowerCase()}-${outlet}</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate></item>`).join("")}</channel></rss>`, { status: 200 });
  };
  let calls = 0;
  try {
    const result = await runDryRun({ day: "day3", out: temp, now: NOW, outletsOverride: outlets, fetchImpl,
      groupFn: async (items) => ({ clusters: parseGrouping({ clusters: names.map((name) => ({ ...group("technology",
        items.filter((item) => item.title.startsWith(name)).map((item) => item.id)), event_description: `${name} chip ships` })) }, items), usage: {} }),
      generateFn: async (inputPath) => {
        calls += 1;
        if (calls === 1) return { status: "failed", reason: "Gemini models failed: fixture HTTP 503", failures: [{ model: "fixture", status: 503 }], attempts: 2 };
        const input = JSON.parse(await readFile(inputPath, "utf8"));
        await writeFile(inputPath.replace(/\.json$/, "_output.json"), JSON.stringify({ id: input.id,
          generated: { neutral_headline: input.headline, what_happened: "A chip shipped." }, reviewed_by_human: false }));
        return { status: "generated", attempts: 1 };
      } });
    assert.equal(calls, 4);
    assert.equal(result.kept.length, 3);
    assert.deepEqual((await readdir(path.join(result.dayFolder, "technology"))).filter((name) => name.endsWith("_output.json")).length, 3);
    const report = await readFile(result.reportPath, "utf8");
    assert.match(report, /Story candidates tried: 4; generation calls including conflict retries: 4; Gemini HTTP attempts including model retries: 5/);
    assert.match(report, /technology \(3\/3\)/);
    assert.match(report, /## Generation failures[\s\S]*Quartz chip ships — API: HTTP 503/);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test("a second conflict flag excludes the story and lists it under needs review", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "candor-conflict-run-"));
  const outlets = ["a", "b"].map((id) => ({ id, name: `Outlet ${id}`, category: "technology", tier: "primary",
    rating_verified_by_human: false, feed_url: `https://feeds.example/${id}` }));
  let calls = 0;
  try {
    const result = await runDryRun({ day: "day3", out: temp, now: NOW, outletsOverride: outlets,
      fetchImpl: async (url) => new Response(`<rss><channel><item><title>New chip ships</title><description>The new chip shipped Thursday.</description><link>https://example.org/${url.split("/").at(-1)}</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>`, { status: 200 }),
      groupFn: async (items) => ({ clusters: parseGrouping({ clusters: [group("technology", items.map((item) => item.id))] }, items), usage: {} }),
      generateFn: async (inputPath, _folder, _key, _chain, _position, _total, options) => {
        calls += 1;
        if (calls === 2) assert.equal(options.conflictReminder, true);
        const input = JSON.parse(await readFile(inputPath, "utf8"));
        await writeFile(inputPath.replace(/\.json$/, "_output.json"), JSON.stringify({ id: input.id,
          generated: { neutral_headline: "New chip ships", what_happened: "The accounts conflict." }, reviewed_by_human: false }));
        return { status: "generated", attempts: 1 };
      } });
    assert.equal(calls, 2);
    assert.equal(result.kept.length, 0);
    assert.deepEqual((await readdir(path.join(result.dayFolder, "technology"))).filter((name) => name.endsWith(".json")), []);
    const report = await readFile(result.reportPath, "utf8");
    assert.match(report, /## Needs review[\s\S]*conflict wording remained after one regeneration/);
    assert.match(report, /Story candidates tried: 1; generation calls including conflict retries: 2/);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
