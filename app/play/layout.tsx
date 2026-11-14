import type { Metadata } from "next";
import styles from "./play.module.css";

export const metadata: Metadata = {
  title: "Spot the Lean | Candor",
  description: "One story. Three outlets."
};

export default function PlayLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className={styles.playRoot}>{children}</div>;
}
