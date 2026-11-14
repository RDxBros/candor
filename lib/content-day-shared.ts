export const CONTENT_DAY_PATTERN = /^day\d+$/i;

export function selectContentDay(requestedDay: string | null | undefined, currentDay: string, allowOverride: boolean) {
  return allowOverride && requestedDay && CONTENT_DAY_PATTERN.test(requestedDay) ? requestedDay : currentDay;
}

function contentDayNumber(day: string) {
  return CONTENT_DAY_PATTERN.test(day) ? Number(day.slice(3)) : null;
}

export function publishedDaysThrough(dayNames: string[], currentDay: string) {
  const current = contentDayNumber(currentDay);
  if (current === null) return [];
  return dayNames
    .filter((day) => {
      const value = contentDayNumber(day);
      return value !== null && value <= current;
    })
    .sort((a, b) => contentDayNumber(b)! - contentDayNumber(a)!);
}
