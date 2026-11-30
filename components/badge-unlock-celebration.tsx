"use client";

import { useEffect } from "react";
import { BADGE_DEFINITIONS, type BadgeId } from "../lib/badges";
import { DesignDialogShell } from "./design-primitives";
import { BadgeSticker } from "./badge-sticker";
import styles from "./badge-unlock-celebration.module.css";

export function BadgeUnlockCelebration({ badgeId, onDismiss, autoDismissMs = 5_000 }: {
  badgeId: BadgeId;
  onDismiss: () => void;
  autoDismissMs?: number | null;
}) {
  const definition = BADGE_DEFINITIONS[badgeId];
  useEffect(() => {
    if (!autoDismissMs) return;
    const timer = window.setTimeout(onDismiss, autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [autoDismissMs, onDismiss]);

  useEffect(() => {
    if (typeof navigator.vibrate !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setTimeout(() => { try { navigator.vibrate(10); } catch { /* Vibration is optional. */ } }, 480);
    return () => window.clearTimeout(timer);
  }, []);

  return <DesignDialogShell kind="modal" labelId="badge-unlock-title" descriptionId="badge-unlock-description" onDismiss={onDismiss} className={styles.modalShell} backdropClassName={styles.modalBackdrop}>
    <div className={styles.content} role="status" aria-live="polite">
      <div className={styles.visual} aria-hidden="true">
        <span className={styles.ring} />
        <span className={styles.lockedSticker}><BadgeSticker id={badgeId} earned={false} large showLock={false} /></span>
        <span className={styles.earnedSticker}><BadgeSticker id={badgeId} earned large /></span>
        <svg className={styles.padlock} viewBox="0 0 64 70" focusable="false">
          <g className={styles.padlockBody}>
            <path className={styles.shackle} d="M17 30V19a15 15 0 0 1 30 0v11" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
            <rect x="8" y="29" width="48" height="37" rx="9" fill="var(--candor-reward)" stroke="currentColor" strokeWidth="3" />
            <circle cx="32" cy="45" r="4" fill="currentColor" /><path d="M32 48v7" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          </g>
        </svg>
        <span className={styles.tag}>New badge</span>
      </div>
      <h2 id="badge-unlock-title">{definition.name}</h2>
      <p id="badge-unlock-description">{definition.shortDescription}</p>
      <button type="button" className={styles.dismiss} onClick={onDismiss}>Got it</button>
    </div>
  </DesignDialogShell>;
}
