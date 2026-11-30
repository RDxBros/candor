import { AppHeader } from "../../../components/app-header";
import { BadgesClient } from "../../../components/badges-client";
import styles from "./badges.module.css";

export default function BadgesPage() {
  return <main id="main-content" className={styles.page}>
    <AppHeader />
    <h1 className={styles.heading}>Badges</h1>
    <BadgesClient />
  </main>;
}
