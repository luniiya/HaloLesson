import { useParams } from "react-router";
import { useAnkiStatus, useAutoSync } from "$lib/anki";
import Reviewer from "../components/anki/Reviewer";
import DeckTree from "../components/anki/DeckTree";
import AnkiEmptyState from "../components/anki/AnkiEmptyState";

export default function FlashcardsPage() {
  const status = useAnkiStatus();
  const { deckId } = useParams();
  useAutoSync(status);
  if (status?.ready && status.linked && deckId) return <Reviewer key={deckId} deckId={Number(deckId)} status={status} />;
  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 pb-32 pt-8 sm:px-8 md:pb-16 md:pt-10">
      <header>
        <p className="mb-1 text-xs font-black uppercase tracking-[0.16em] text-accent-deep">Anki</p>
        <h1 className="text-[2rem] font-black leading-tight tracking-tight sm:text-4xl">Flashcards</h1>
      </header>
      {!status ? (
        <div className="h-64 animate-pulse rounded-2xl bg-eel" aria-label="Loading" />
      ) : status.linked && status.ready ? (
        <DeckTree status={status} />
      ) : (
        <AnkiEmptyState status={status} />
      )}
    </div>
  );
}
