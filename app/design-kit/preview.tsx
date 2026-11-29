"use client";

import { useState } from "react";
import {
  DesignButton, DesignCard, DesignChip, DesignDialogShell, DesignHeader,
  DesignHeading, DesignKicker, DesignStreakPill
} from "../../components/design-primitives";
import styles from "./preview.module.css";

const states = ["rest", "hover", "pressed", "focus", "disabled"] as const;

function Frame({ width }: { width: 320 | 390 }) {
  const [dialog, setDialog] = useState<"sheet" | "modal" | null>(null);
  return <section className={styles.frame} data-width={width} style={{ width }} aria-label={`${width}px design preview`}>
    <DesignHeader actions={<DesignStreakPill days={2} />} />
    <DesignKicker>Today&apos;s drop</DesignKicker>
    <DesignHeading>Spot the Lean</DesignHeading>
    <p className={styles.copy}>A short line of reading copy at the minimum 16px size.</p>
    <div className={styles.chips}><DesignChip>Neutral</DesignChip><DesignChip tone="reward">Complete</DesignChip><DesignChip tone="dark">New</DesignChip></div>
    <DesignCard>Flat story content stays quiet and easy to read.</DesignCard>
    <DesignCard interactive>Interactive story card →</DesignCard>
    <div className={styles.buttons}>
      <DesignButton>Primary action</DesignButton>
      <DesignButton variant="secondary">Secondary action</DesignButton>
      <DesignButton variant="tertiary">Text action</DesignButton>
    </div>
    <DesignKicker>Primary button shadow</DesignKicker>
    <div className={styles.shadowComparison}>
      <div><span>A · reward shadow</span><DesignButton>Continue</DesignButton></div>
      <div className={styles.noShadow}><span>B · no shadow</span><DesignButton>Continue</DesignButton></div>
      <div className={styles.inkShadow}><span>C · ink shadow + gap</span><DesignButton>Continue</DesignButton></div>
    </div>
    <DesignKicker>Control states</DesignKicker>
    {states.map((state) => <div className={styles.stateRow} key={state}>
      <span>{state}</span>
      <DesignButton previewState={state} disabled={state === "disabled"}>Play</DesignButton>
      <DesignButton variant="secondary" previewState={state} disabled={state === "disabled"}>More</DesignButton>
      <DesignButton variant="tertiary" previewState={state} disabled={state === "disabled"}>Open</DesignButton>
      <DesignCard interactive previewState={state}>Card</DesignCard>
    </div>)}
    <div className={styles.dialogActions}>
      <DesignButton variant="secondary" onClick={() => setDialog("sheet")}>Open sheet</DesignButton>
      <DesignButton variant="secondary" onClick={() => setDialog("modal")}>Open modal</DesignButton>
    </div>
    {dialog ? <DesignDialogShell labelId={`design-dialog-${width}`} kind={dialog} onDismiss={() => setDialog(null)}>
      <DesignKicker>Dialog shell</DesignKicker>
      <DesignHeading level={2} className={styles.dialogHeading}>
        {dialog === "sheet" ? "Bottom sheet" : "Modal"}
      </DesignHeading>
      <p className={styles.copy}>Focus stays inside while open. Escape closes this preview.</p>
      <DesignButton onClick={() => setDialog(null)}>Close</DesignButton>
    </DesignDialogShell> : null}
  </section>;
}

export function DesignKitPreview() {
  return <main id="main-content" className={styles.page}>
    <div className={styles.intro}><h1>Design kit</h1><p>Development preview only. No production route.</p></div>
    <div className={styles.frames}><Frame width={390} /><Frame width={320} /></div>
  </main>;
}
