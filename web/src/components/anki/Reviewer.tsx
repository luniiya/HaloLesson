import { useEffect, useReducer, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { AnkiStatus, AnkiStudyQueue } from "@halolesson/shared";
import { api } from "$lib/api";
import { blocked, getDecks, isWorking, postAnki, refreshAnki, tzOffset, useReviewKeys } from "$lib/anki";
import { cardAction } from "$lib/ankiAuthor";
import { useAnkiEvents } from "$lib/events";
import { shortcut, initialReview, reviewReducer } from "$lib/ankiReview";
import ReviewToolbar from "./ReviewToolbar";
import AnswerBar from "./AnswerBar";
import ReviewComplete from "./ReviewComplete";
import CardFrame from "./CardFrame";
import ShortcutHelp from "./ShortcutHelp";
import NoteDialog from "./NoteDialog";
import Dialog from "./Dialog";
import { useAudio } from "./useAudio";
import SyncStatus, { SyncWarning } from "./SyncStatus";

export default function Reviewer({ deckId, status }: { deckId: number; status: AnkiStatus }) {
  const [{ queue, ratings, typed, revealed }, dispatch] = useReducer(reviewReducer, initialReview);
  const [dialog, setDialog] = useState("");
  const [failure, setFailure] = useState<{ message: string; retry: () => void }>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const started = useRef(Date.now()),
    shown = useRef(started.current);
  const keys = useReviewKeys(),
    navigate = useNavigate();
  const card = queue?.card ?? null;
  const audio = useAudio(card, revealed);
  const syncing = isWorking(status),
    disabled = blocked(status) || busy;

  async function request(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      await task();
    } catch (err) {
      setFailure({ message: err instanceof Error ? err.message : "Please try again", retry: () => request(task) });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function advance(next: AnkiStudyQueue, rating?: number, undo = false) {
    shown.current = Date.now();
    dispatch({ type: "next", queue: next, rating, undo });
  }
  async function load() {
    advance(await api<AnkiStudyQueue>("/api/anki/decks/" + deckId + "/next?tzOffset=" + tzOffset()));
  }
  useEffect(() => {
    if (syncing) dispatch({ type: "sync" });
  }, [syncing]);
  useEffect(() => {
    void request(load);
  }, [deckId]);
  useEffect(() => {
    if (!queue?.nextLearningAt || card || syncing || failure) return;
    const timer = setTimeout(() => request(load), Math.max(1000, queue.nextLearningAt * 1000 - Date.now() + 200));
    return () => clearTimeout(timer);
  }, [queue, card, syncing, failure]);
  useAnkiEvents(() => {
    void refreshAnki();

    if (lock.current || syncing) return;
    if (!card) {
      if (queue) void request(load);
      return;
    }
    getDecks()
      .then((decks) => {
        const counts = decks.find((d) => d.id === deckId);
        if (counts && !lock.current) dispatch({ type: "refresh", counts });
      })
      .catch(() => {});
  });
  function grade(rating: number) {
    if (!card || disabled || !revealed) return;
    const data = { deckId, cardId: card.cardId, reps: card.reps, rating, takenMs: Date.now() - shown.current, tzOffset: tzOffset() };
    void request(async () => {
      const { next } = await postAnki<{ next: AnkiStudyQueue }>("answer", data);
      advance(next, rating);
    });
  }
  function run(action: string | number) {
    if (typeof action === "number") return grade(action);
    if (action === "Back to decks") return navigate("/flashcards");
    if (action === "Shortcuts") return setDialog(action);
    if (action === "Undo" && queue?.canUndo && !disabled)
      return void request(async () => {
        const result = await postAnki<{ next: AnkiStudyQueue } | AnkiStudyQueue>("undo", { deckId, tzOffset: tzOffset() });
        advance("next" in result ? result.next : result, undefined, true);
      });
    if (!card) return;
    if (action === "show") return dispatch({ type: "show" });
    if (action === "Replay audio") return audio.replay();
    if (disabled) return;
    if (action === "Edit note" || action === "Flag") return setDialog(action);
    const kind = action.startsWith("flag") ? "flag" : action === "Bury card" ? "bury" : action === "Suspend card" ? "suspend" : null;
    if (!kind) return;
    setDialog("");
    const flag = kind === "flag" ? Number(action.slice(4)) : undefined;
    void request(async () => {
      if (await cardAction(card.cardId, kind, flag)) dispatch({ type: "change" });

      if (flag !== undefined && flag !== card.flag) dispatch({ type: "flag", flag });
      else if (flag === undefined)
        try {
          await load();
        } catch (e) {
          setFailure({ message: String(e), retry: () => request(load) });
        }
    });
  }
  function key(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      document.querySelector("dialog[open], [role=menu]") ||
      (event.target as Element)?.closest?.("input,textarea,select,[contenteditable]")
    )
      return;
    if (event.target instanceof HTMLElement && event.target.closest("button:focus-visible, a:focus-visible") && event.key === "Enter") {
      if (event.repeat) event.preventDefault();
      return;
    }
    const action = shortcut(event.key, event.ctrlKey || event.metaKey, keys, revealed);
    if (!action) return;
    event.preventDefault();
    if (!event.repeat) run(action);
  }
  useEffect(() => {
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const close = () => setDialog("");
  return (
    <section className="practice-shell flex min-h-[calc(100dvh-4rem)] flex-col gap-4 pb-28 md:min-h-dvh md:pb-6">
      <ReviewToolbar queue={queue} studied={ratings.length} run={run} disabled={disabled} audio={audio.available} />
      <SyncWarning status={status} />
      <SyncStatus compact status={status} />
      {failure && (
        <p role="alert" className="notice-error">
          {failure.message}{" "}
          <button disabled={disabled} className="underline" onClick={failure.retry}>
            Retry
          </button>
        </p>
      )}
      {!queue && !failure && <div className="h-72 animate-pulse rounded-2xl bg-eel" aria-label="Loading card" />}
      {queue && !card && <ReviewComplete queue={queue} ratings={ratings} started={started.current} />}
      {card && (
        <>
          <CardFrame card={card} reveal={revealed} typed={revealed ? typed : ""} onKey={key} play={audio.single} />
          {audio.error && (
            <button className="notice-error" onClick={audio.replay}>
              {audio.error}
            </button>
          )}
          <AnswerBar
            card={card}
            revealed={revealed}
            disabled={disabled}
            grade={grade}
            show={() => run("show")}
            typed={typed}
            type={(value) => dispatch({ type: "type", value })}
          />
          {dialog === "Edit note" && <NoteDialog noteId={card.noteId} deck={card.deckName} close={close} saved={() => request(load)} />}
          {dialog === "Flag" && (
            <Dialog title="Flag card" close={close}>
              <div className="grid grid-cols-2 gap-2">
                {["Clear", "Red", "Orange", "Green", "Blue", "Pink", "Turquoise", "Purple"].map((name, i) => (
                  <button
                    key={name}
                    className={"button " + (card.flag === i ? "button-primary" : "button-secondary")}
                    onClick={() => run("flag" + i)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </Dialog>
          )}
        </>
      )}
      {dialog === "Shortcuts" && <ShortcutHelp close={close} />}
    </section>
  );
}
