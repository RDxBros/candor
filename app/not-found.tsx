import Link from "next/link";
import { AppHeader } from "../components/app-header";
import styles from "./phase5-fallback.module.css";

export default function NotFound() {
  return (
    <main id="main-content" className={styles.page}>
      <AppHeader />
      <section className={styles.content}>
        <h1>Story not found</h1>
        <p>The story may have moved or may not be part of this day’s digest.</p>
        <Link className={styles.action} href="/">Home</Link>
      </section>
    </main>
  );
}

