type ExcerptSource = { excerpt: string; feed_provenance?: unknown };

function sentences(value: string) {
  const abbreviations: string[] = [];
  const protectedText = value.replace(/\b(?:U\.S\.|U\.N\.|Gov\.|Rep\.|Sen\.|Dr\.|Mr\.|Mrs\.|Ms\.|Ph\.D\.|Jan\.|Feb\.|Mar\.|Apr\.|Jun\.|Jul\.|Aug\.|Sep\.|Sept\.|Oct\.|Nov\.|Dec\.)/gu,
    (abbreviation) => {
      abbreviations.push(abbreviation);
      return `ZZABBR${abbreviations.length - 1}ZZ`;
    });
  return [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(protectedText)]
    .map(({ segment }) => segment.trim().replace(/ZZABBR(\d+)ZZ/gu, (_, index: string) => abbreviations[Number(index)] ?? ""))
    .filter(Boolean);
}

export function gameCardPassage(source: ExcerptSource, keywordSentence: string) {
  const parts = sentences(source.excerpt.trim());
  if (source.feed_provenance) {
    // Pipeline excerpts are the feed headline followed by the description.
    return parts.slice(1).join(" ").trim();
  }

  // Older excerpts contain entire articles, not feed descriptions. Use the
  // explained sentence, adding the article lead when that sentence depends on
  // context, rather than putting hundreds of words into a draggable card.
  const match = parts.findIndex((part) => part.toLocaleLowerCase().includes(keywordSentence.trim().toLocaleLowerCase()));
  if (match < 0) return parts[0] ?? "";
  const clue = parts[match];
  const words = clue.match(/[\p{L}\p{N}]+/gu) ?? [];
  const needsLead = words.length < 15 || /^(?:he|she|they|it|this|that|these|those)\b|^[“"']/iu.test(clue);
  return needsLead && match > 0 ? `${parts[0]} ${clue}` : clue;
}

export function gamePassageQuality(passage: string, terms: string[] = []): "too-short" | "unclear-subject" | "missing-clue" | null {
  const words = passage.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) ?? [];
  if (words.length < 15) return "too-short";
  // A sentence that only points back to an unnamed "he", "they", or "it"
  // cannot stand alone. A named actor later in the passage supplies context.
  const first = words[0];
  if (!first) return "too-short";
  if (["he", "she", "they", "it", "this", "that", "these", "those"].includes(first.toLocaleLowerCase()) &&
    !/\b[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?\b/u.test(passage.slice(first.length))) return "unclear-subject";
  if (terms.some((term) => !passage.toLocaleLowerCase().includes(term.toLocaleLowerCase()))) return "missing-clue";
  return null;
}

export function gameStoryTitle(neutralHeadline: string | undefined, headline: string) {
  return neutralHeadline?.trim() || headline;
}
