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

export function parseFeed(xml, outlet, retrievedAt, now = new Date()) {
  if (typeof xml !== "string" || !/<(?:rss|feed|rdf:RDF)\b/i.test(xml)) throw new Error("not an RSS or Atom feed");
  const atom = /<feed\b/i.test(xml) && !/<rss\b/i.test(xml);
  const blocks = [...xml.matchAll(atom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  const cutoff = now.getTime() - 36 * 60 * 60 * 1000;
  const items = [];
  for (const [, block] of blocks.slice(0, 120)) {
    const title = feedText(tag(block, "title"));
    const description = feedText(atom ? tag(block, "summary") || tag(block, "content") : tag(block, "description"));
    const url = canonicalUrl(atom ? atomLink(block) : feedText(tag(block, "link")));
    const rawDate = feedText(atom ? tag(block, "published") || tag(block, "updated") : tag(block, "pubDate") || tag(block, "dc:date"));
    const published = Date.parse(rawDate);
    if (!url || !title || !description || !Number.isFinite(published) || published < cutoff || published > now.getTime() + 5 * 60_000) continue;
    items.push({ outlet_id: outlet.id, outlet: outlet.name, category: outlet.category, tier: outlet.tier,
      lean: outlet.rating_verified_by_human ? outlet.candor_label : null,
      title, description, url, published: new Date(published).toISOString(), retrieved: retrievedAt });
  }
  return items;
}

export async function fetchOutlet(outlet, { fetchImpl = fetch, now = new Date(), timeoutMs = 12_000 } = {}) {
  const retrievedAt = now.toISOString();
  try {
    const response = await fetchImpl(outlet.feed_url, { signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/rss+xml, application/atom+xml, text/xml, */*", "user-agent": "CandorFeedCheck/1.0", "cache-control": "no-cache" } });
    if (!response.ok) return { outlet, ok: false, status: response.status, items: [] };
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > 3_000_000) return { outlet, ok: false, status: "too-large", items: [] };
    const xml = await response.text();
    if (xml.length > 3_000_000) return { outlet, ok: false, status: "too-large", items: [] };
    const items = parseFeed(xml, outlet, retrievedAt, now);
    return { outlet, ok: true, status: response.status, items };
  } catch { return { outlet, ok: false, status: "fetch-failed", items: [] }; }
}

export function dedupeItems(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}
