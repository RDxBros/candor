export type MoreCoverageLink = { outlet: string; url: string };

export function normalizeMoreCoverage(value: unknown, mainSources: { url?: string }[]): MoreCoverageLink[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set(mainSources.flatMap((source) => {
    if (!source.url) return [];
    try { return [new URL(source.url).toString()]; } catch { return []; }
  }));
  const links: MoreCoverageLink[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const { outlet, url } = entry as Record<string, unknown>;
    if (typeof outlet !== "string" || !outlet.trim() || typeof url !== "string") continue;
    let normalized: string;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:") continue;
      normalized = parsed.toString();
    } catch { continue; }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    links.push({ outlet: outlet.trim(), url: normalized });
    if (links.length === 6) break;
  }
  return links;
}
