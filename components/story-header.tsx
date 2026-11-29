import Link from "next/link";
import { BackIcon } from "./app-icons";
import { AppHeader } from "./app-header";
import styles from "./phase3.module.css";

export function StoryHeader({ digestHref, interestsHref }: { digestHref: string; interestsHref: string }) {
  return (
    <>
      <AppHeader interestsHref={interestsHref} />
      <nav className={styles.storyBackNav} aria-label="Back to digest">
        <Link className={styles.digestBack} href={digestHref} aria-label="Back to daily digest">
          <BackIcon />
          <span>Digest</span>
        </Link>
      </nav>
    </>
  );
}
