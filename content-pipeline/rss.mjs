const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };

export function decodeEntities(value) {
  return value.replace(/&(#(?:x[0-9a-f]+|[0-9]+)|[a-z]+);/gi, (match, entity) => {
    if (entity.startsWith("#")) {
      const hex = entity[1]?.toLowerCase() === "x";
      const number = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isInteger(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function feedText(value) {
  const withoutCdata = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  const withoutMarkup = withoutCdata.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(decodeEntities(withoutMarkup)).replace(/\s+/gu, " ").trim();
}

export function cleanExcerpt(value) {
  let cleaned = String(value).trim();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const previous = cleaned;
    cleaned = cleaned.replace(/\s*The post\s+.+?\s+appeared first on\s+.+?\.?\s*$/iu, "");
    cleaned = cleaned.replace(/\s*(?:Continue reading\.?|\[\.\.\.\]|\[…\]|…|\.\.\.)\s*$/iu, "").trim();
    if (cleaned === previous) break;
  }
  return cleaned.trim();
}

const ABBREVIATION_END = /\b(?:Rep|Sen|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|Dr|Mr|Mrs|Ms|Prof|Ph\.D|U\.S|U\.K|vs)\.$/iu;

export function completeDescription(value) {
  const cleaned = cleanExcerpt(value);
  const complete = [];
  let pending = "";
  for (const { segment } of new Intl.Segmenter("en", { granularity: "sentence" }).segment(cleaned)) {
    pending += segment;
    const sentence = pending.trim();
    if (/[.!?]["'’”)]?$/u.test(sentence) && !ABBREVIATION_END.test(sentence)) {
      complete.push(sentence);
      pending = "";
    }
  }
  return complete.join(" ");
}

export function combinedExcerpt(title, description) {
  const headline = String(title).trim();
  return description ? `${headline.replace(/[.!?]+$/u, "")}. ${description}` : headline;
}

export function wireReason({ url = "", description = "", credit = "" }) {
  let pathname = "";
  try { pathname = new URL(url).pathname.toLowerCase(); } catch { /* Invalid URLs are rejected by canonicalUrl. */ }
  if (/(?:^|\/)ap-[^/]*/u.test(pathname)) return "AP URL slug";
  const attribution = `${description} ${credit}`;
  if (/\b(?:Associated Press|Reuters|AFP)\b/iu.test(attribution) || /\(AP\)/u.test(attribution)) {
    return "wire credit or description";
  }
  return null;
}

function tag(block, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return block.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i"))?.[1] ?? "";
}

function atomLink(block) {
  const tags = [...block.matchAll(/<link\b([^>]*?)\/?\s*>/gi)];
  const alternate = tags.find((match) => !/\brel\s*=\s*["'](?!alternate)[^"']+["']/i.test(match[1]));
  return alternate?.[1].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
}

export function canonicalUrl(value) {
  try {
    const url = new URL(decodeEntities(value.trim()));
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_|^fbclid$|^gclid$|^ref$|^output$|^cmpid$/i.test(key)) url.searchParams.delete(key);
    }
    url.hostname = url.hostname.toLowerCase();
    url.pathname = url.pathname.replace(/\/+$/u, "") || "/";
    return url.toString();
  } catch { return null; }
}

const ROUNDUP = /\b(?:live[\s/-]+updates?|live[\s/-]+blogs?|morning[\s/-]+news[\s/-]+brief|what[\s/-]+to[\s/-]+know|quiz|open[\s/-]+thread)\b/iu;
const SPORTS_EXCLUDE = /\b(?:predictions?|odds|picks?|parlay|best[\s/-]+bets?|dfs|fantasy|how[\s/-]+to[\s/-]+watch|mock[\s/-]+draft|power[\s/-]+rankings?|betting)\b/iu;
const NON_REPORT_PATH = /(?:\/videos?(?:\/|$)|newsletter|up-first|\/opinion(?:\/|$)|\/analysis(?:\/|$))/iu;
const MULTI_TOPIC_TITLE = /;|\bAnd,\s|(?:^|[.:,]\s*)Plus\b|\band other\b.{0,60}\bnews\b/iu;

export function excludedFeedItem(title, url, category, description = "") {
  const pathname = new URL(url).pathname;
  const path = pathname.replace(/[-_]+/gu, " ");
  if (NON_REPORT_PATH.test(pathname)) return "video, newsletter, opinion, or analysis page";
  if (MULTI_TOPIC_TITLE.test(title)) return "multi-topic roundup title";
  if (ROUNDUP.test(`${title} ${path}`)) return "live blog or roundup";
  if (category === "sports_&_gaming" && SPORTS_EXCLUDE.test(`${title} ${path}`)) return "sports betting, fantasy, or preview";
  if (/\b(?:also in today's news|in other news|here are the top stories)\b/iu.test(description)) return "multiple unrelated topics";
  return null;
}

export function parseFeed(xml, outlet, retrievedAt, now = new Date()) {
  if (typeof xml !== "string" || !/<(?:rss|feed|rdf:RDF)\b/i.test(xml)) throw new Error("not an RSS or Atom feed");
  const atom = /<feed\b/i.test(xml) && !/<rss\b/i.test(xml);
  const blocks = [...xml.matchAll(atom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  const cutoff = now.getTime() - 48 * 60 * 60 * 1000;
  const items = [];
  for (const [, block] of blocks.slice(0, 120)) {
    const title = feedText(tag(block, "title"));
    const description = completeDescription(feedText(atom ? tag(block, "summary") || tag(block, "content") : tag(block, "description")));
    const credit = feedText(tag(block, "dc:creator") || tag(block, "author") || tag(block, "source"));
    const url = canonicalUrl(atom ? atomLink(block) : feedText(tag(block, "link")));
    const rawDate = feedText(atom ? tag(block, "published") || tag(block, "updated") : tag(block, "pubDate") || tag(block, "dc:date"));
    const published = Date.parse(rawDate);
    if (!url || !title || (!description && outlet.id !== "mlb") || !Number.isFinite(published) || published < cutoff || published > now.getTime() + 5 * 60_000) continue;
    if (excludedFeedItem(title, url, outlet.category, description)) continue;
    const wire = wireReason({ url, description, credit });
    items.push({ outlet_id: outlet.id, outlet: outlet.name, category: outlet.category, tier: outlet.tier,
      lean: !wire && outlet.rating_verified_by_human ? outlet.candor_label : null, wire,
      title, description, excerpt: combinedExcerpt(title, description), url, published: new Date(published).toISOString(), retrieved: retrievedAt });
  }
  return items;
}

export async function fetchOutlet(outlet, { fetchImpl = fetch, now = new Date(), timeoutMs = 12_000, feedUrl = outlet.feed_url } = {}) {
  const retrievedAt = now.toISOString();
  try {
    const response = await fetchImpl(feedUrl, { signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/rss+xml, application/atom+xml, text/xml, */*", "user-agent": "CandorFeedCheck/1.0", "cache-control": "no-cache" } });
    if (!response.ok) return { outlet, feedUrl, ok: false, status: response.status, items: [] };
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > 3_000_000) return { outlet, feedUrl, ok: false, status: "too-large", items: [] };
    const xml = await response.text();
    if (xml.length > 3_000_000) return { outlet, feedUrl, ok: false, status: "too-large", items: [] };
    const items = parseFeed(xml, outlet, retrievedAt, now);
    return { outlet, feedUrl, ok: true, status: response.status, items };
  } catch { return { outlet, feedUrl, ok: false, status: "fetch-failed", items: [] }; }
}

export function dedupeItems(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}
