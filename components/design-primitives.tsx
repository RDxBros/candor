"use client";

import Link from "next/link";
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { Modal } from "./modal";
import styles from "./design-primitives.module.css";

type PreviewState = "rest" | "hover" | "pressed" | "focus" | "disabled";
type ButtonVariant = "primary" | "secondary" | "tertiary";

export function DesignButton({ variant = "primary", previewState, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  previewState?: PreviewState;
}) {
  return <button {...props} data-preview-state={previewState} className={`${styles.button} ${styles[variant]} ${className}`} />;
}

export function DesignCard({ children, interactive = false, href, className = "", previewState, ...props }: HTMLAttributes<HTMLElement> & {
  interactive?: boolean;
  href?: string;
  previewState?: PreviewState;
}) {
  const classes = `${styles.card} ${interactive ? styles.interactiveCard : styles.flatCard} ${className}`;
  if (interactive && href) return <Link href={href} className={classes} data-preview-state={previewState}>{children}</Link>;
  if (interactive) return <button type="button" className={classes} data-preview-state={previewState} disabled={previewState === "disabled"} onClick={props.onClick}>{children}</button>;
  return <article {...props} className={classes}>{children}</article>;
}

export function DesignChip({ children, tone = "neutral", className = "" }: {
  children: ReactNode;
  tone?: "neutral" | "reward" | "dark";
  className?: string;
}) {
  return <span className={`${styles.chip} ${styles[tone]} ${className}`}>{children}</span>;
}

export function DesignHeader({ actions, href = "/", label = "Candor" }: { actions?: ReactNode; href?: string; label?: string }) {
  return <header className={styles.header}>
    <Link href={href} className={styles.wordmark} aria-label={`${label} home`}>{label}</Link>
    <div className={styles.headerActions}>{actions}</div>
  </header>;
}

export function DesignStreakPill({ days }: { days: number }) {
  return <span className={styles.streakPill} aria-label={`${days} day streak`}><span aria-hidden="true">ϟ</span>{days === 1 ? "Day 1" : `${days}-day streak`}</span>;
}

export function DesignKicker({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`${styles.kicker} ${className}`}>{children}</p>;
}

export function DesignHeading({ children, level = 1, className = "", id }: { children: ReactNode; level?: 1 | 2 | 3; className?: string; id?: string }) {
  const Tag = `h${level}` as const;
  return <Tag id={id} className={`${styles.heading} ${className}`}>{children}</Tag>;
}

export function DesignDialogShell({ children, labelId, descriptionId, onDismiss, kind = "sheet", className = "", backdropClassName = "" }: {
  children: ReactNode;
  labelId: string;
  descriptionId?: string;
  onDismiss?: () => void;
  kind?: "sheet" | "modal";
  className?: string;
  backdropClassName?: string;
}) {
  return <Modal labelId={labelId} descriptionId={descriptionId} onDismiss={onDismiss} className={`${styles.dialog} ${kind === "sheet" ? styles.sheet : styles.modal} ${className}`} backdropClassName={`${kind === "modal" ? styles.centerBackdrop : ""} ${backdropClassName}`}>
    {children}
  </Modal>;
}
