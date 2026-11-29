import Link from "next/link";
import { DesignHeader } from "./design-primitives";
import { StreakBadge } from "./streak-badge";
import { HeaderMenu } from "./header-menu";
import styles from "./app-header.module.css";

export function AppHeader({ home = false, interestsHref = "/?edit=1", digest = false, dark = false }: {
  home?: boolean;
  interestsHref?: string;
  digest?: boolean;
  dark?: boolean;
}) {
  return <div className={`${styles.frame} ${dark ? styles.dark : ""}`}>
    <DesignHeader actions={home ? undefined : <>
      <Link className={styles.homeControl} href="/" aria-label="Home">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10H3z" /><path d="M9 20v-7h6v7" /></svg>
        <span>Home</span>
      </Link>
      <span className={styles.streak}><StreakBadge /></span>
      <nav className={styles.desktopLinks} aria-label="Main navigation">
        <Link href="/game/badges">Badges</Link>
        <Link href="/game">Games</Link>
        {digest ? <Link href={interestsHref}>Edit interests</Link> : null}
      </nav>
      <span className={styles.menu}><HeaderMenu interestsHref={interestsHref} /></span>
    </>} />
  </div>;
}
