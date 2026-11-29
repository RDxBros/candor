"use client";

import { type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { STORAGE_KEYS } from "../lib/client-storage";
import { LANDING_COPY } from "../lib/landing-copy";
import { track } from "../lib/analytics";
import { DesignButton, DesignHeader, DesignHeading } from "./design-primitives";
import styles from "./phase2.module.css";

type LandingStory = { headline: string; topic: string } | null;

function LandingHero({ story }: { story: LandingStory }) {
  return <div className={styles.landingHero} aria-hidden="true">
    <div className={`${styles.heroGameCard} ${styles.heroFactCard}`}><span>Fact or Opinion</span></div>
    <div className={`${styles.heroGameCard} ${styles.heroSpotCard}`}><span>Spot the Lean</span></div>
    <div className={styles.heroFrontCard}>
      {story ? <><span className={styles.heroTopicChip}>{story.topic}</span><strong className={styles.heroStoryTitle}>{story.headline}</strong></>
        : <strong className={styles.heroStoryTitle}>Today&apos;s story</strong>}
    </div>
    <span className={styles.heroSticker}>New today</span>
  </div>;
}

export function HomeGate({ day, editing, heroStory, children }: { day: string; editing: boolean; heroStory: LandingStory; children: ReactNode }) {
  const router = useRouter();
  const [showLanding, setShowLanding] = useState(false);

  useEffect(() => {
    if (!showLanding) return;
    track("landing_viewed");
    track("screen_viewed", { screen: "landing" });
  }, [showLanding]);

  useLayoutEffect(() => {
    if (editing) return;

    try {
      const topics = JSON.parse(localStorage.getItem(STORAGE_KEYS.topics) ?? "[]");
      if (Array.isArray(topics) && topics.length >= 2) {
        const params = new URLSearchParams({ topics: topics.join(",") });
        if (day !== "day1") params.set("day", day);
        router.replace(`/digest?${params.toString()}`);
        return;
      }
      const lastDigest = localStorage.getItem("candor:last-digest-url");
      if (lastDigest && /^\/digest(?:\?|$)/.test(lastDigest)) {
        router.replace(lastDigest);
        return;
      }
    } catch {
      // If storage is unavailable, keep onboarding usable for this visit.
    }

    setShowLanding(true);
  }, [day, editing, router]);

  function getStarted() {
    const params = new URLSearchParams({ edit: "1" });
    if (day !== "day1") params.set("day", day);
    router.push(`/?${params.toString()}`);
  }

  if (editing) return children;
  if (!showLanding) return <main id="main-content" className={styles.landingLoading} aria-busy="true">
    <div className={styles.landingHeader}><DesignHeader /></div>
    <div className={styles.landingBody} aria-hidden="true">
      <span className={styles.loadingHeadline} />
      <LandingHero story={heroStory} />
      <div className={styles.loadingSteps}><span /><span /><span /></div>
      <div className={styles.landingFooter}><span className={styles.loadingAction} /><span className={styles.loadingFinePrint} /></div>
    </div>
  </main>;

  return (
    <main id="main-content" className={styles.landing}>
      <div className={styles.landingHeader}><DesignHeader /></div>
      <section className={styles.landingBody} aria-labelledby="home-title">
        <DesignHeading id="home-title" className={styles.landingHeadline}>
          <span className={styles.landingHeadlinePrimary}>{LANDING_COPY.headlinePrimary}</span>
          <span className={styles.landingHeadlineSecondary}>{LANDING_COPY.headlineSecondary}</span>
        </DesignHeading>
        <LandingHero story={heroStory} />
        <ol className={styles.landingSteps}>
          {LANDING_COPY.steps.map((step, index) => <li key={step}><span>{index + 1}</span>{step}</li>)}
        </ol>
        <div className={styles.landingFooter}>
          <DesignButton className={styles.landingAction} type="button" onClick={getStarted}>{LANDING_COPY.primaryAction} <span aria-hidden="true">→</span></DesignButton>
          <p className={styles.landingSupport}>{LANDING_COPY.supportingLine}</p>
        </div>
      </section>
    </main>
  );
}
