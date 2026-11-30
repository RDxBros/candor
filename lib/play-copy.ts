export const PLAY_SCORE_LINES = [
  "Tricky one.",
  "They're sneaky.",
  "Sharp eye.",
  "Bullseye."
] as const;

export const PLAY_FINAL_ROUND_MESSAGE = "New rounds coming soon";

export const FACT_OPINION_SCORE_THRESHOLDS = { bullseye: 100, sharpEye: 67, sneaky: 34 } as const;

export function factOpinionScoreLine(correct: number, total: number) {
  const percentage = total > 0 ? Math.round(correct / total * 100) : 0;
  if (percentage >= FACT_OPINION_SCORE_THRESHOLDS.bullseye) return PLAY_SCORE_LINES[3];
  if (percentage >= FACT_OPINION_SCORE_THRESHOLDS.sharpEye) return PLAY_SCORE_LINES[2];
  if (percentage >= FACT_OPINION_SCORE_THRESHOLDS.sneaky) return PLAY_SCORE_LINES[1];
  return PLAY_SCORE_LINES[0];
}
