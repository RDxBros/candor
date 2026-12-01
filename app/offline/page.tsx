import { AppHeader } from "../../components/app-header";
import { OfflineDigestLink } from "../../components/offline-digest-link";
import styles from "../phase5-fallback.module.css";

export default function OfflinePage() {
  return (
    <main id="main-content" className={styles.page}>
      <AppHeader />
      <section className={styles.content}>
        <h1>You’re offline</h1>
        <p>Stories you’ve already opened remain available. Reconnect to refresh today’s digest.</p>
        <OfflineDigestLink />
      </section>
    </main>
  );
}
