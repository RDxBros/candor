"use client";

import { Bricolage_Grotesque } from "next/font/google";
import { AppHeader } from "../components/app-header";
import styles from "./phase5-fallback.module.css";
import "./design-tokens.css";
import "./globals.css";

const bricolage = Bricolage_Grotesque({ subsets: ["latin"], weight: "variable", axes: ["opsz"], variable: "--font-play", fallback: ["Arial Rounded MT Bold", "Trebuchet MS", "Arial"], display: "swap" });

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <html lang="en"><body className={bricolage.variable}><main className={styles.page} role="alert">
    <AppHeader />
    <section className={styles.content}>
      <h1>Candor is unavailable</h1>
      <p>We could not load the app right now. Please try again in a moment.</p>
      <button className={styles.action} type="button" onClick={reset}>Try again</button>
    </section>
  </main></body></html>;
}
