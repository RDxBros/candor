import { normalizeMoreCoverage } from "./more-coverage.ts";
import type { GeneratedContent, Story } from "./stories.ts";
import type { TopicValue } from "./topics.ts";

type StoryFile = Omit<Story, "category" | "generated">;

export function hydrateStoryData(raw: StoryFile, category: TopicValue, generated: GeneratedContent | null, fallbackId: string): Story {
  return {
    id: raw.id?.trim() || fallbackId,
    date: raw.date,
    topics: Array.isArray(raw.topics) ? raw.topics : [],
    lean_comparison: raw.lean_comparison === true,
    game_eligible: typeof raw.game_eligible === "boolean" ? raw.game_eligible : undefined,
    framing_strength: [0, 1, 2].includes(raw.framing_strength as number) ? raw.framing_strength : undefined,
    headline: generated?.neutral_headline ?? raw.headline,
    sources: raw.sources,
    ...(raw.more_coverage === undefined ? {} : { more_coverage: normalizeMoreCoverage(raw.more_coverage, raw.sources) }),
    ...(Number.isSafeInteger(raw.coverage_count) && raw.coverage_count! >= raw.sources.length ? { coverage_count: raw.coverage_count } : {}),
    category,
    generated
  };
}
