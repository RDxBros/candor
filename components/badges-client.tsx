"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { BADGE_DEFINITIONS, type BadgeId } from "../lib/badges";
import { BADGES_EMPTY_COPY } from "../lib/badge-copy";
import { getOrCreateAnonymousId } from "../lib/client-storage";
import { BadgeSticker } from "./badge-sticker";
import { DesignDialogShell } from "./design-primitives";
import styles from "../app/game/badges/badges.module.css";

type Payload = {
  badges: Array<{ badge_id: BadgeId; earned_at: string }>;
  explorer: { completed: string[]; remaining: string[]; qualifies: boolean };
};

function title(value: string) { return value.charAt(0).toUpperCase() + value.slice(1); }
function earnedDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
}

export function BadgesClient() {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [selected, setSelected] = useState<BadgeId | null>(null);
  const [wiggling, setWiggling] = useState<BadgeId[]>([]);
  const touchStart = useRef<number | null>(null);
  useEffect(() => {
    const anonymousId = getOrCreateAnonymousId();
    if (!anonymousId) return;
    void fetch(`/api/badges?anonymous_id=${encodeURIComponent(anonymousId)}`, { cache: "no-store" })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error(`Badges failed with ${response.status}`)))
      .then(setPayload)
      .catch((error) => console.error("Unable to load badges:", error));
  }, []);
  useEffect(() => {
    if (!payload) return;
    const unseen: BadgeId[] = [];
    for (const badge of payload.badges) {
      const key = `candor:badge-seen:${badge.badge_id}:${badge.earned_at}`;
      try {
        if (localStorage.getItem(key) === "1") continue;
        localStorage.setItem(key, "1");
        unseen.push(badge.badge_id);
      } catch { /* If storage is unavailable, skip the wiggle. */ }
    }
    setWiggling(unseen);
  }, [payload]);

  const ids = Object.keys(BADGE_DEFINITIONS) as BadgeId[];
  const earnedIds = new Set(payload?.badges.map((badge) => badge.badge_id) ?? []);
  const orderedIds = [...ids.filter((id) => earnedIds.has(id)), ...ids.filter((id) => !earnedIds.has(id))];
  const selectedDefinition = selected ? BADGE_DEFINITIONS[selected] : null;
  const selectedEarned = payload?.badges.find((badge) => badge.badge_id === selected);

  function progress(id: BadgeId) {
    const definition = BADGE_DEFINITIONS[id];
    if (id !== "explorer" || !payload) return definition.requirementText;
    const done = payload.explorer.completed.map(title);
    const remaining = payload.explorer.remaining.map(title);
    return done.length ? `${done.join(" and ")} done${remaining.length ? `, ${remaining.join(" and ")} to go` : ""}.` : definition.requirementText;
  }
  function onSheetPointerDown(event: PointerEvent<HTMLDivElement>) {
    touchStart.current = event.pointerType === "touch" ? event.clientY : null;
  }
  function onSheetPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (touchStart.current !== null && event.clientY - touchStart.current > 80) setSelected(null);
    touchStart.current = null;
  }

  return <>
    <div className={styles.progressBlock}>
      <p>{earnedIds.size} of {ids.length} earned</p>
      <div className={styles.progressTrack} role="progressbar" aria-label="Badges earned" aria-valuemin={0} aria-valuemax={ids.length} aria-valuenow={earnedIds.size}>
        <span style={{ width: `${earnedIds.size / ids.length * 100}%` }} />
      </div>
      {payload && earnedIds.size === 0 ? <p className={styles.emptyCopy}>{BADGES_EMPTY_COPY}</p> : null}
    </div>
    <div className={styles.grid} data-three-columns={ids.length >= 6}>
      {orderedIds.map((id) => {
        const definition = BADGE_DEFINITIONS[id];
        const earned = payload?.badges.find((badge) => badge.badge_id === id);
        return <button type="button" key={id} className={styles.cell} aria-label={`${definition.name}, ${earned ? "earned" : "locked"}`} onClick={() => setSelected(id)}>
          <BadgeSticker id={id} earned={Boolean(earned)} animate={wiggling.includes(id)} onWiggleEnd={() => setWiggling((current) => current.filter((value) => value !== id))} />
          <strong className={earned ? styles.earnedName : styles.lockedName}>{definition.name}</strong>
        </button>;
      })}
    </div>
    {selected && selectedDefinition ? <DesignDialogShell labelId="badge-details-title" onDismiss={() => setSelected(null)}>
      <div className={styles.sheetContent} onPointerDown={onSheetPointerDown} onPointerUp={onSheetPointerUp} onPointerCancel={() => { touchStart.current = null; }}>
        <span className={styles.sheetHandle} aria-hidden="true" />
        <button type="button" className={styles.close} aria-label="Close badge details" onClick={() => setSelected(null)}>×</button>
        <BadgeSticker id={selected} earned={Boolean(selectedEarned)} large />
        <h2 id="badge-details-title">{selectedDefinition.name}</h2>
        <p className={styles.status}>{selectedEarned ? `Earned on ${earnedDate(selectedEarned.earned_at)}` : "Locked"}</p>
        <p>{selectedEarned ? selectedDefinition.shortDescription : progress(selected)}</p>
        {!selectedEarned && selected === "explorer" && progress(selected) !== selectedDefinition.requirementText ? <p>{selectedDefinition.requirementText}</p> : null}
      </div>
    </DesignDialogShell> : null}
  </>;
}
