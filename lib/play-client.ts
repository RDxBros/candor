import type { Lean } from "./lean-game-pool";

export type PlayStoredRound = {
  answers: Lean[];
  completed: boolean;
  score: number;
  completedAt?: string;
  activeIndex?: number | null;
  changesCount?: number;
};

export const PLAY_REF_PATTERN = /^[a-z0-9_-]{1,32}$/;

export function sanitizePlayRef(value: string | null | undefined) {
  return value && PLAY_REF_PATTERN.test(value) ? value : "direct";
}

export function playRoundStorageKey(round: number) {
  return `candor:play:round:${round}`;
}

export function normalizeStoredRound(value: unknown): PlayStoredRound | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const answers = Array.isArray(candidate.answers) ? candidate.answers : [];
  if (!answers.every((answer) => answer === "left" || answer === "center" || answer === "right") || answers.length > 3) return null;
  const completed = candidate.completed === true;
  const score = Number(candidate.score);
  if (!Number.isInteger(score) || score < 0 || score > 3 || (completed && answers.length !== 3)) return null;
  const candidateIndex = candidate.activeIndex;
  const activeIndex = completed ? null
    : candidateIndex === null && answers.length === 3 ? null
    : Number.isInteger(candidateIndex) && Number(candidateIndex) >= 0
      && Number(candidateIndex) <= Math.min(answers.length, 2) ? Number(candidateIndex)
      : answers.length === 3 ? null : answers.length;
  const changesCount = Number.isInteger(candidate.changesCount) && Number(candidate.changesCount) >= 0 && Number(candidate.changesCount) <= 10_000
    ? Number(candidate.changesCount) : 0;
  return {
    answers: answers as Lean[], completed, score: completed ? score : 0,
    completedAt: completed && typeof candidate.completedAt === "string" ? candidate.completedAt : undefined,
    activeIndex, changesCount
  };
}

export function recordPlayChoice(state: PlayStoredRound, index: number, answer: Lean): PlayStoredRound {
  if (state.completed || !Number.isInteger(index) || index < 0 || index > 2 || index > state.answers.length) return state;
  const answers = [...state.answers];
  const changed = index < answers.length && answers[index] !== answer;
  answers[index] = answer;
  return {
    ...state, answers, score: 0, completed: false, completedAt: undefined,
    activeIndex: answers.length === 3 ? null : answers.length,
    changesCount: Math.min(10000, (state.changesCount ?? 0) + Number(changed))
  };
}

export function lockPlayRound(state: PlayStoredRound, correctLeans: Lean[], now = new Date()): PlayStoredRound {
  if (state.completed || state.answers.length !== 3 || correctLeans.length !== 3) return state;
  return {
    ...state, completed: true, activeIndex: null,
    score: state.answers.reduce((total, answer, index) => total + Number(answer === correctLeans[index]), 0),
    completedAt: now.toISOString()
  };
}

export function buildPlayShareText(round: number, answers: Lean[], correctLeans: Lean[], origin: string) {
  const grid = correctLeans.map((lean, index) => answers[index] === lean ? "⬛" : "⬜").join("");
  const score = correctLeans.reduce((total, lean, index) => total + Number(answers[index] === lean), 0);
  return `Spot the Lean #${round} ${grid} ${score}/3\n${origin.replace(/\/$/, "")}/play?ref=share`;
}

export function playResultMarks(answers: Lean[], correctLeans: Lean[]) {
  return correctLeans.map((lean, index) => ({ lean, correct: answers[index] === lean }));
}

export function playStreakLabel(round: number, streak: number) {
  return round === 1 ? "Day 1" : `${streak}-day streak`;
}

export function initialPlayScreen(state: PlayStoredRound) {
  return state.completed ? "result" : state.answers.length === 3 && state.activeIndex == null ? "review" : state.answers.length ? "round" : "landing";
}

export function formatPlayCountdown(nextRound: number, target: number, now: number) {
  const secondsLeft = Math.max(0, Math.ceil((target - now) / 1_000));
  const hours = Math.floor(secondsLeft / 3_600);
  const minutes = Math.floor((secondsLeft % 3_600) / 60);
  const seconds = secondsLeft % 60;
  return `Round #${nextRound} drops in ${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.`;
}

export function consecutivePlayStreak(completedRounds: number[], currentRound: number) {
  const complete = new Set(completedRounds);
  let streak = 0;
  for (let round = currentRound; round >= 1 && complete.has(round); round -= 1) streak += 1;
  return streak;
}

export function daysBetween(firstIsoDate: string, currentIsoDate: string) {
  const first = Date.parse(`${firstIsoDate}T00:00:00Z`);
  const current = Date.parse(`${currentIsoDate}T00:00:00Z`);
  if (!Number.isFinite(first) || !Number.isFinite(current)) return 0;
  return Math.max(0, Math.floor((current - first) / 86_400_000));
}
