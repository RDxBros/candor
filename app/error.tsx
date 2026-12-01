"use client";

import { AppHeader } from "../components/app-header";
import styles from "./phase5-fallback.module.css";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main id="main-content" className={styles.page}>
    <AppHeader />
    <section className={styles.content} role="alert">
      <h1>Something went wrong</h1>
      <p>Candor could not load this page right now. Please try again.</p>
      <button className={styles.action} type="button" onClick={reset}>Try again</button>
    </section>
  </main>;
}
