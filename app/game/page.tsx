import Link from "next/link";
import { AppHeader } from "../../components/app-header";
import { GameLogo } from "../../components/game-logo";
import { SpotLeanPreview } from "../../components/spot-lean-preview";
import { FactOpinionPreview } from "../../components/fact-opinion-preview";
import { GAME_HUB_COPY, orderedGameCatalog } from "../../lib/game-catalog";
import styles from "./game-hub.module.css";

export default function GamesPage() {
  return (
    <main id="main-content" className={`screen game-screen ${styles.hub}`}>
      <AppHeader />

      <section className={styles.intro}>
        <h1>{GAME_HUB_COPY.title}</h1>
      </section>
      <section className={styles.portal} aria-labelledby="game-portal-heading">
        <h2 id="game-portal-heading" className="sr-only">Available games</h2>
        <div className={styles.grid}>
          {orderedGameCatalog().map((game) => {
            const available = game.status === "available" && Boolean(game.href);
            if (!available) return <div key={game.id} className={`${styles.card} ${styles.soon}`} aria-disabled="true">
              <span className={styles.soonCopy}>
                <span className={styles.cardName}>{game.name}</span>
                <span className={styles.description}>{game.description}</span>
              </span>
              <span className={styles.soonChip}>Coming soon</span>
            </div>;
            const content = <>
              <span className={styles.cardTop}>
                <span className={styles.cardName}>{game.name}</span>
                <span className={styles.logo}><GameLogo gameId={game.id} /></span>
              </span>
              <span className={styles.description}>{game.description}</span>
              <div className={styles.preview}>
                {game.id === "spot-the-lean" ? <SpotLeanPreview /> : <FactOpinionPreview compact />}
              </div>
              <span className={styles.playAction}>Play</span>
            </>;
            return <Link key={game.id} className={`${styles.card} ${styles.live}`} data-game={game.id} href={game.href!}>{content}</Link>;
          })}
        </div>
      </section>
    </main>
  );
}
