"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { localDateKey, readReadingStats, type ReadingStats } from "../lib/client-storage";
import { completionDateLabel, completionStoryDisplay, freezeAvailabilityLine } from "../lib/completion-presentation";
import { AppHeader } from "./app-header";
import { CheckIcon } from "./app-icons";
import { track } from "../lib/analytics";
import styles from "./completion.module.css";

type CompletionClientProps = {
  day: string;
  topics: string;
  requiredStoryIds: string[];
  extraCount: number;
  extrasAlreadyIncluded: boolean;
};

export function CompletionClient({ day, topics, requiredStoryIds, extraCount, extrasAlreadyIncluded }: CompletionClientProps) {
  const router = useRouter();
  const [stats, setStats] = useState<ReadingStats | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    const refreshStats = () => {
      const next = readReadingStats();
      const readIds = next.readByDate[localDateKey()] ?? [];
      if (!requiredStoryIds.every((id) => readIds.includes(id))) {
        const params = new URLSearchParams({ topics });
        if (day !== "day1") params.set("day", day);
        if (extrasAlreadyIncluded) params.set("extra", "1");
        router.replace(`/digest?${params.toString()}`);
        return;
      }
      setStats(next);
    };
    refreshStats();
    window.addEventListener("candor:reading-updated", refreshStats);
    return () => window.removeEventListener("candor:reading-updated", refreshStats);
  }, [day, extrasAlreadyIncluded, requiredStoryIds, router, topics]);

  const todayKey = localDateKey();
  const readToday = stats?.readByDate[todayKey]?.length ?? 0;
  const storyDisplay = completionStoryDisplay(readToday);
  const interestsHref = day === "day1" ? "/?edit=1" : `/?day=${day}&edit=1`;
  const freezeLine = freezeAvailabilityLine(stats?.freezesAvailable ?? 0);
  function unlockExtras() {
    track("extend_tapped", { confirmed: true });
    const params = new URLSearchParams({ topics, extra: "1" });
    if (day !== "day1") params.set("day", day);
    router.push(`/digest?${params.toString()}`);
  }

  if (!stats) return <main id="main-content" className={`screen ${styles.completion}`}>
    <AppHeader interestsHref={interestsHref} dark />
    <section className={styles.content}><p className={styles.loading}>Checking today’s progress…</p></section>
  </main>;

  return (
    <main id="main-content" className={`screen ${styles.completion}`}>
      <AppHeader interestsHref={interestsHref} dark />
      <div className={styles.content}>
        <h1 className={styles.title}>You&apos;re caught up.</h1>

        <section className={styles.dropCard} aria-label="Today's drop">
          <div className={styles.cardTop}>
            <span>Today&apos;s drop</span>
            <time dateTime={todayKey}>{completionDateLabel(todayKey)}</time>
          </div>
          <p className={styles.storyCount}>{storyDisplay.headline}</p>
          <div className={styles.checks} aria-hidden="true">
            {Array.from({ length: storyDisplay.checks }, (_, index) => (
              <span className={styles.checkTile} style={{ animationDelay: `${260 + index * 50}ms` }} key={index}><CheckIcon /></span>
            ))}
            {storyDisplay.remaining > 0 ? <span className={styles.moreCount}>+{storyDisplay.remaining}</span> : null}
          </div>
          <div className={styles.cardBottom}>
            <div className={styles.streakGroup}>
              <span className={styles.streakPill}>
                <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M11.8 1.5 4.5 10h5l-1.3 8.5 7.3-9h-5l1.3-8Z" /></svg>
                {stats.streak}-day streak
              </span>
              {freezeLine ? <span className={styles.freezeLine}>{freezeLine}</span> : null}
            </div>
            <span className={styles.allTime}>{Math.max(stats.totalStoriesRead, readToday)} all-time</span>
          </div>
        </section>

        <div className={styles.actions}>
          <Link className={styles.primaryAction} href="/game">Play today&apos;s games</Link>
          {!extrasAlreadyIncluded && extraCount > 0 ? (
            <section>
              {!confirming ? (
                <button className={styles.secondaryAction} type="button" onClick={() => { track("extend_tapped", { confirmed: false }); setConfirming(true); }}>
                  Read up to {Math.min(5, extraCount)} more
                </button>
              ) : (
                <div className={styles.confirm} role="group" aria-label="Confirm extra stories">
                  <p>These are outside your selected interests. Add them to today’s reading?</p>
                  <button className={styles.confirmAction} type="button" onClick={unlockExtras}>Yes, show me more</button>
                  <button className={styles.cancelAction} type="button" onClick={() => setConfirming(false)}>Not today</button>
                </div>
              )}
            </section>
          ) : null}
          <Link className={styles.tertiaryAction} href="/?edit=1">Adjust tomorrow&apos;s interests</Link>
        </div>
      </div>
    </main>
  );
}
