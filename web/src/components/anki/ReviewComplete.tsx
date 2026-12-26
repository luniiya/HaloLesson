import { useEffect, useState } from "react";
import { Link } from "react-router";
import { IconCircleCheck } from "@tabler/icons-react";
import type { AnkiStudyQueue } from "@halolesson/shared";
export default function ReviewComplete({ queue, ratings, started }: { queue: AnkiStudyQueue; ratings: number[]; started: number }) {
  const [end] = useState(Date.now);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!queue.nextLearningAt) return;
    const timer = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(timer);
  }, [queue.nextLearningAt]);
  const seconds = Math.round((end - started) / 1000);
  return (
    <section className="settings-card flex flex-col items-center gap-4 py-12 text-center font-bold text-wolf">
      <IconCircleCheck size={52} className="text-accent" />
      <h2 className="text-2xl font-black text-ink">
        {queue.nextLearningAt
          ? "Next card in " + Math.max(1, Math.ceil((queue.nextLearningAt - now / 1000) / 60)) + " min"
          : queue.skipped
            ? "No more cards available here"
            : "Done for today"}
      </h2>
      {!!ratings.length && (
        <p>
          {ratings.length} studied · {Math.floor(seconds / 60)}m {seconds % 60}s ·{" "}
          {Math.round((100 * ratings.filter((n) => n === 1).length) / ratings.length)}% Again
        </p>
      )}
      {!!queue.skipped && <p>Open Anki to prepare {queue.skipped} skipped cards for FSRS.</p>}
      <Link to="/flashcards" className="button button-primary">
        Back to decks
      </Link>
    </section>
  );
}
