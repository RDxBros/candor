"use client";

import { useEffect, useState } from "react";
import { getOrCreateAnonymousId } from "../lib/client-storage";
import { ExternalIcon } from "./app-icons";
import { BadgeUnlockCelebration } from "./badge-unlock-celebration";
import { analyticsContext } from "../lib/analytics";
import { BADGE_DEFINITIONS, type BadgeId } from "../lib/badges";

const BADGE_EVENT = "candor:badge-earned";

export function TrackedSourceLink({ href, outlet, lean, storyId, sourceId, day, track, compact = false }: {
  href: string;
  outlet: string;
  lean?: string;
  storyId: string;
  sourceId: string;
  day: string;
  track: boolean;
  compact?: boolean;
}) {
  function recordClick() {
    if (!track) return;
    const anonymousId = getOrCreateAnonymousId();
    if (!anonymousId) return;
    void fetch("/api/source-link-clicks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anonymous_id: anonymousId, story_id: storyId, source_id: sourceId, day, analytics: analyticsContext() }),
      keepalive: true
    }).then(async (response) => {
      if (!response.ok) throw new Error(`Source click failed with ${response.status}`);
      const payload = await response.json() as { newlyEarned?: { badge_id?: string } | null };
      if (payload.newlyEarned?.badge_id === "explorer") window.dispatchEvent(new CustomEvent(BADGE_EVENT, { detail: { badgeId: "explorer" } }));
    }).catch((error) => console.error("Unable to record source click:", error));
  }

  return <a className={`source-link${compact ? " source-link-compact" : ""}`} href={href} target="_blank" rel="noopener noreferrer" onClick={recordClick} aria-label={`Visit ${outlet} article (opens in a new tab)`}>
    <span className="source-link-identity">
      {lean ? <span className="lean-label" data-lean={lean.toLowerCase()}>{lean}</span> : null}
      <strong>{outlet}</strong>
    </span>
    <span className="source-link-action">{compact ? null : "Read original"} <ExternalIcon /></span>
  </a>;
}

export function BadgeToastHost() {
  const [visible, setVisible] = useState<BadgeId | null>(null);
  useEffect(() => {
    let pendingWhileHidden: BadgeId | null = null;
    const show = (event: Event) => {
      const badgeId = (event as CustomEvent<{ badgeId?: BadgeId }>).detail?.badgeId;
      if (!badgeId || !BADGE_DEFINITIONS[badgeId]) return;
      if (document.hidden) {
        pendingWhileHidden = badgeId;
        return;
      }
      setVisible(badgeId);
    };
    const showWhenVisible = () => {
      if (!document.hidden && pendingWhileHidden) {
        setVisible(pendingWhileHidden);
        pendingWhileHidden = null;
      }
    };
    window.addEventListener(BADGE_EVENT, show);
    document.addEventListener("visibilitychange", showWhenVisible);
    return () => {
      window.removeEventListener(BADGE_EVENT, show);
      document.removeEventListener("visibilitychange", showWhenVisible);
    };
  }, []);
  return visible ? <BadgeUnlockCelebration badgeId={visible} onDismiss={() => setVisible(null)} /> : null;
}
