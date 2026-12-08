"use client";

import { useRef, useState, type PointerEvent } from "react";
import { DesignDialogShell } from "./design-primitives";
import { LEAN_RATING_EXPLANATION, LEAN_RATING_QUESTION, LEAN_RATING_URL } from "../lib/lean-rating-copy";
import styles from "./lean-rating-info.module.css";

export function LeanRatingInfo({ dark = false }: { dark?: boolean }) {
  const [open, setOpen] = useState(false);
  const touchStart = useRef<number | null>(null);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    touchStart.current = event.pointerType === "touch" ? event.clientY : null;
  }
  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (touchStart.current !== null && event.clientY - touchStart.current > 80) setOpen(false);
    touchStart.current = null;
  }

  return <>
    <button className={`${styles.trigger} ${dark ? styles.dark : ""}`} type="button" onClick={() => setOpen(true)}>
      <span className={styles.question} aria-hidden="true">?</span>{LEAN_RATING_QUESTION}
    </button>
    {open ? <DesignDialogShell labelId="lean-rating-title" descriptionId="lean-rating-description" onDismiss={() => setOpen(false)}>
      <div className={styles.sheet} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => { touchStart.current = null; }}>
        <span className={styles.handle} aria-hidden="true" />
        <button className={styles.close} type="button" aria-label="Close lean ratings explanation" onClick={() => setOpen(false)}>×</button>
        <h2 id="lean-rating-title">{LEAN_RATING_QUESTION}</h2>
        <p id="lean-rating-description">{LEAN_RATING_EXPLANATION}</p>
        <a href={LEAN_RATING_URL} target="_blank" rel="noopener noreferrer">See AllSides Media Bias Ratings™ ↗</a>
      </div>
    </DesignDialogShell> : null}
  </>;
}
