export function showLeanMetadata(leanComparison: boolean, sources: Array<{ bias_label?: string }>) {
  return leanComparison && sources.some((source) => ["left", "center", "right"].includes(source.bias_label?.toLowerCase() ?? ""));
}
