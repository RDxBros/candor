export function freezeAvailabilityLine(count: number) {
  if (count <= 0) return null;
  return `${count} ${count === 1 ? "freeze" : "freezes"} available`;
}

export function completionStoryDisplay(readToday: number) {
  const checks = Math.min(Math.max(0, readToday), 12);
  return {
    headline: `${readToday} ${readToday === 1 ? "story" : "stories"} read`,
    checks,
    remaining: Math.max(0, readToday - checks)
  };
}

export function completionDateLabel(dateKey: string) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, day)));
}
