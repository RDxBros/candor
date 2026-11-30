import { LockIcon } from "./app-icons";
import type { BadgeId } from "../lib/badges";
import styles from "./badge-sticker.module.css";

type StickerId = BadgeId | "know_it_all" | "on_a_roll";

function StickerShape({ id }: { id: StickerId }) {
  if (id === "explorer") return <circle className={styles.shape} cx="50" cy="50" r="42" />;
  if (id === "sharp_eye") return <polygon className={styles.shape} points="50,5 87,27 87,73 50,95 13,73 13,27" />;
  if (id === "know_it_all") return <path className={styles.shape} d="M50 4 60 16 75 9 79 25 94 30 86 45 96 57 82 67 84 83 67 82 55 96 41 83 25 91 21 74 6 67 15 51 5 37 22 30 25 14 42 18Z" />;
  return <rect className={styles.shape} x="8" y="8" width="84" height="84" rx="22" />;
}

function StickerIcon({ id }: { id: StickerId }) {
  if (id === "explorer") return <g className={styles.icon}>
    <circle cx="50" cy="48" r="21" /><path d="M50 22v4m0 44v4M24 48h4m44 0h4" />
    <path d="m61 34-11 13-11 15 15-11z" />
    <circle className={styles.iconDot} cx="50" cy="48" r="3" />
  </g>;
  if (id === "sharp_eye") return <g className={styles.icon}><circle cx="50" cy="50" r="24" /><circle cx="50" cy="50" r="14" /><circle cx="50" cy="50" r="4" /></g>;
  if (id === "know_it_all") return <g className={styles.icon} transform="translate(50 50) scale(.88) translate(-50 -50)"><path d="M42 57c-4-3-6-8-6-13a14 14 0 0 1 28 0c0 5-2 10-6 13-2 2-3 4-3 7H45c0-3-1-5-3-7Z" /><path d="M45 69h10m-8 5h6M47 64V52l-4-4m10 16V52l4-4m-14 0 7 5 7-5" /></g>;
  return <g className={styles.icon}><path d="M53 25 40 50h11l-4 25 17-32H53z" /></g>;
}

export function BadgeSticker({ id, earned, large = false, animate = false, showLock = true, onWiggleEnd }: { id: StickerId; earned: boolean; large?: boolean; animate?: boolean; showLock?: boolean; onWiggleEnd?: () => void }) {
  return <span className={`${styles.sticker} ${large ? styles.large : ""} ${animate ? styles.wiggle : ""}`} data-badge={id} data-earned={earned} aria-hidden="true" onAnimationEnd={onWiggleEnd}>
    <svg viewBox="0 0 100 100" focusable="false">
      {earned ? <g className={styles.shadow} transform="translate(4 4)"><StickerShape id={id} /></g> : null}
      <StickerShape id={id} />
      <StickerIcon id={id} />
    </svg>
    {!earned && showLock ? <span className={styles.lock}><LockIcon /></span> : null}
  </span>;
}
