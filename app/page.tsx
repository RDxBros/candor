import { InterestPicker } from "../components/interest-picker";
import { resolveContentDay } from "../lib/content-day";
import { getStories } from "../lib/stories";
import { topicLabel } from "../lib/topics";
import { HomeGate } from "../components/home-gate";
import { AppHeader } from "../components/app-header";
import styles from "../components/phase2.module.css";

type SearchParams = Promise<{ day?: string | string[]; edit?: string | string[] }>;

export default async function InterestPage({ searchParams }: { searchParams: SearchParams }) {
  const query = await searchParams;
  const requestedDay = Array.isArray(query.day) ? query.day[0] : query.day;
  const editing = (Array.isArray(query.edit) ? query.edit[0] : query.edit) === "1";
  const landingContent = editing ? null : await getStories(requestedDay);
  const day = landingContent?.day ?? await resolveContentDay(requestedDay);
  const chosenStory = landingContent?.stories.find((story) => story.category !== "news_&_society") ?? landingContent?.stories[0];
  const heroStory = chosenStory ? { headline: chosenStory.headline, topic: topicLabel(chosenStory.category) } : null;
  const interestsHref = day === "day1" ? "/?edit=1" : `/?day=${day}&edit=1`;

  return (
    <HomeGate day={day} editing={editing} heroStory={heroStory}>
      <main id="main-content" className={`screen interest-screen ${styles.interests}`}>
      <AppHeader interestsHref={interestsHref} />
      <section className="intro-block">
        <h1>Build your feed</h1>
        <p>Choose at least two interests.</p>
      </section>
      <InterestPicker day={day} />
      </main>
    </HomeGate>
  );
}

