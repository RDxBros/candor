type OrderedStory = { category: string; headline: string; coverage_count?: number };

export function compareStoriesForDigest(a: OrderedStory, b: OrderedStory) {
  return a.category.localeCompare(b.category) ||
    (a.category === "news_&_society" && (a.coverage_count !== undefined || b.coverage_count !== undefined)
      ? (b.coverage_count ?? -1) - (a.coverage_count ?? -1) : 0) ||
    a.headline.localeCompare(b.headline);
}
