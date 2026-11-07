import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { IconArrowLeft, IconCards, IconCircleCheck, IconRefresh } from "@tabler/icons-react";
import { normaliseReviewKey, type AnkiDeck, type AnkiStatus, type AnkiStudyCard, type AnkiStudyQueue } from "@halolesson/shared";
import { api } from "$lib/api";
import { formatInterval, keyLabel, refreshAnki, setAnkiStatus, tzOffset, useAnkiStatus, useReviewKeys, type ReviewAction } from "$lib/anki";
import { formatRelative } from "$lib/server";
import Button from "../components/Button";

const isWorking = (status: AnkiStatus) => status.busy || status.status === "downloading" || status.status === "syncing";
const blocked = (status: AnkiStatus) => status.status === "conflict" || status.status === "needs_download";

async function startSync() {
  try {
    setAnkiStatus(await api<AnkiStatus>("/api/anki/sync", { method: "POST", body: "{}" }));
  } catch {
    void refreshAnki();
  }
}

function Counts({ counts, className = "" }: { counts: { newCount: number; learnCount: number; reviewCount: number }; className?: string }) {
  return (
    <span className={`flex gap-3 font-black tabular-nums ${className}`}>
      <span className={counts.newCount ? "text-secondary" : "text-hare"} title="New">{counts.newCount}</span>
      <span className={counts.learnCount ? "text-cardinal" : "text-hare"} title="Learning">{counts.learnCount}</span>
      <span className={counts.reviewCount ? "text-accent-deep" : "text-hare"} title="To review">{counts.reviewCount}</span>
    </span>
  );
}

function SyncBar({ status }: { status: AnkiStatus }) {
  const working = isWorking(status);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-bold text-wolf">
      <span>
        {working
          ? "Syncing with Anki…"
          : status.pendingReviews > 0
            ? `${status.pendingReviews} review${status.pendingReviews === 1 ? "" : "s"} waiting to sync`
            : `Synced ${status.syncedAt ? formatRelative(status.syncedAt).replace("Active now", "just now").toLowerCase() : "never"}`}
      </span>
      <Button variant="secondary" className="min-h-9 gap-2 px-3 py-1.5" disabled={working || blocked(status)} onClick={() => void startSync()}>
        <IconRefresh size={17} className={working ? "animate-spin" : ""} aria-hidden="true" />Sync
      </Button>
    </div>
  );
}

function DeckList({ status }: { status: AnkiStatus }) {
  const [decks, setDecks] = useState<AnkiDeck[] | null>(null);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const ready = status.ready && !isWorking(status);

  useEffect(() => {
    if (!ready) return;
    api<AnkiDeck[]>(`/api/anki/decks?tzOffset=${tzOffset()}`)
      .then((list) => {
        setDecks(list);
        setError("");
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load your decks"));
  }, [ready, status.syncedAt, status.downloadedAt]);

  // Reviews done earlier (maybe on another visit) go to Anki on their own.
  const autoSynced = useRef(false);
  useEffect(() => {
    if (autoSynced.current || !status.ready || isWorking(status) || blocked(status) || status.status === "error") return;
    if (status.pendingReviews > 0) {
      autoSynced.current = true;
      void startSync();
    }
  }, [status]);

  if (!status.ready) {
    return (
      <div className="settings-card flex flex-col items-center gap-3 py-12 text-center">
        <IconRefresh size={32} className="animate-spin text-secondary" aria-hidden="true" />
        <p className="font-extrabold">Downloading your Anki collection…</p>
        <p className="text-sm font-semibold text-wolf">Large collections can take a minute.</p>
        {status.error && <p role="alert" className="notice-error">{status.error}</p>}
      </div>
    );
  }
  if (error) return <p role="alert" className="notice-error">{error}</p>;
  if (!decks) return <div className="h-64 animate-pulse rounded-2xl bg-eel" aria-label="Loading decks" />;
  if (!decks.length) return <p className="rounded-xl bg-eel px-4 py-3.5 text-sm font-semibold text-wolf">Your Anki collection has no decks to study here.</p>;

  return (
    <div className="overflow-hidden rounded-2xl border-2 border-swan">
      <div className="flex items-center justify-between border-b-2 border-swan bg-eel px-4 py-2.5 text-xs font-black uppercase tracking-wider text-wolf">
        <span>Deck</span>
        <span className="flex gap-3"><span className="text-secondary">New</span><span className="text-cardinal">Learn</span><span className="text-accent-deep">Due</span></span>
      </div>
      <ul className="divide-y-2 divide-swan">
        {decks.map((deck) => {
          const name = deck.name.split("::").at(-1);
          const empty = !deck.newCount && !deck.learnCount && !deck.reviewCount;
          return (
            <li key={deck.id}>
              <button
                type="button"
                onClick={() => navigate(`/flashcards/${deck.id}`)}
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-eel"
                style={{ paddingLeft: `${1 + deck.depth * 1.25}rem` }}
              >
                <span className={`min-w-0 flex-1 truncate font-extrabold ${empty ? "text-wolf" : ""}`}>{name}</span>
                <Counts counts={deck} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// The card, in a frame that runs no scripts. Same origin only so its height can be measured.
function CardFrame({ html, label }: { html: string; label: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const [height, setHeight] = useState(240);
  const measure = useCallback(() => {
    const body = frame.current?.contentDocument?.body;
    if (!body) return;
    const fit = () => setHeight(Math.max(240, Math.ceil(body.getBoundingClientRect().height)));
    fit();
    observer.current?.disconnect();
    observer.current = new ResizeObserver(fit);
    observer.current.observe(body);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return (
    <iframe
      ref={frame}
      title={label}
      sandbox="allow-same-origin"
      srcDoc={html}
      onLoad={measure}
      className="block w-full rounded-2xl border-2 border-swan bg-surface"
      style={{ height }}
    />
  );
}

const BUTTONS: Array<{ rating: number; action: ReviewAction; label: string; className: string }> = [
  { rating: 1, action: "again", label: "Again", className: "border-cardinal text-cardinal" },
  { rating: 2, action: "hard", label: "Hard", className: "border-wolf text-wolf" },
  { rating: 3, action: "good", label: "Good", className: "border-accent text-accent-deep" },
  { rating: 4, action: "easy", label: "Easy", className: "border-secondary text-secondary" },
];

function Reviewer({ deckId, status }: { deckId: string; status: AnkiStatus }) {
  const [queue, setQueue] = useState<AnkiStudyQueue | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState("");
  const [answering, setAnswering] = useState(false);
  const [studied, setStudied] = useState(0);
  const shownAt = useRef(Date.now());
  const keys = useReviewKeys();
  const working = isWorking(status);

  const load = useCallback(async () => {
    try {
      const dark = document.documentElement.classList.contains("dark");
      const next = await api<AnkiStudyQueue>(`/api/anki/decks/${encodeURIComponent(deckId)}/next?tzOffset=${tzOffset()}&dark=${dark ? 1 : 0}`);
      setQueue(next);
      setRevealed(false);
      setError("");
      shownAt.current = Date.now();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the next card");
    }
  }, [deckId]);

  useEffect(() => {
    if (!working) void load();
  }, [load, working, status.downloadedAt]);

  const card: AnkiStudyCard | null = queue?.card ?? null;
  const done = queue !== null && card === null;

  // Finished the deck: send the reviews to Anki right away.
  useEffect(() => {
    if (done && studied > 0) void startSync();
  }, [done, studied]);

  const answer = useCallback(async (rating: number) => {
    if (!card || answering) return;
    setAnswering(true);
    try {
      const result = await api<{ pendingReviews: number; leeched: boolean }>("/api/anki/answer", {
        method: "POST",
        body: JSON.stringify({ cardId: card.cardId, rating, reps: card.reps, takenMs: Date.now() - shownAt.current, tzOffset: tzOffset() }),
      });
      setStudied((count) => count + 1);
      setAnkiStatus({ ...status, pendingReviews: result.pendingReviews });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save your answer");
    } finally {
      setAnswering(false);
    }
  }, [card, answering, load, status]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!card || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]")) return;
      const key = normaliseReviewKey(event.key);
      if (!revealed) {
        if (key === keys.show) {
          event.preventDefault();
          setRevealed(true);
        }
        return;
      }
      const button = BUTTONS.find((entry) => keys[entry.action] === key);
      // Like Anki, the show-answer key answers Good once the answer is up.
      const rating = button?.rating ?? (key === keys.show ? 3 : null);
      if (rating) {
        event.preventDefault();
        void answer(rating);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card, revealed, answer, keys]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/flashcards" className="button button-ghost gap-2 px-3"><IconArrowLeft size={19} aria-hidden="true" />Decks</Link>
        {queue && <Counts counts={queue.counts} className="text-lg" />}
      </div>
      {queue && <h1 className="text-2xl font-black tracking-tight">{queue.deckName.split("::").join(" › ")}</h1>}
      {blocked(status) && <p role="alert" className="notice-error">{status.error ?? "Download your Anki collection again in Settings › Anki."} <Link to="/settings/anki" className="underline">Open Anki settings</Link></p>}
      {error && <p role="alert" className="notice-error">{error}</p>}
      {working && <p role="status" className="notice-success">Syncing with Anki… you can keep going in a moment.</p>}
      {!queue && !error && <div className="h-72 animate-pulse rounded-2xl bg-eel" aria-label="Loading card" />}
      {done && (
        <div className="settings-card flex flex-col items-center gap-3 py-12 text-center">
          <IconCircleCheck size={44} className="text-accent" aria-hidden="true" />
          <p className="text-xl font-black">Done for today</p>
          <p className="text-sm font-semibold text-wolf">
            {studied > 0 ? `You studied ${studied} card${studied === 1 ? "" : "s"}. ` : ""}
            {queue.skipped > 0 ? `${queue.skipped} card${queue.skipped === 1 ? " needs" : "s need"} Anki to prepare it for FSRS first; open Anki once to study ${queue.skipped === 1 ? "it" : "them"}.` : "Nothing else is due in this deck."}
          </p>
          <Link to="/flashcards" className="button button-secondary mt-2">Back to decks</Link>
        </div>
      )}
      {card && (
        <>
          <CardFrame key={`${card.cardId}-${card.reps}-${revealed}`} html={revealed ? card.answerHtml : card.questionHtml} label={revealed ? "Answer" : "Question"} />
          <div className="sticky bottom-20 z-10 rounded-2xl bg-surface/95 py-2 backdrop-blur md:bottom-4">
            {!revealed ? (
              <Button className="w-full" onClick={() => setRevealed(true)} disabled={working}>Show answer<kbd className="ml-2 hidden rounded-md bg-white/20 px-1.5 py-0.5 text-[11px] md:inline">{keyLabel(keys.show)}</kbd></Button>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                {BUTTONS.map(({ rating, action, label, className }) => (
                  <button
                    key={rating}
                    type="button"
                    disabled={answering || working || blocked(status)}
                    onClick={() => void answer(rating)}
                    className={`flex flex-col items-center rounded-xl border-2 bg-surface px-1 py-2 font-black uppercase tracking-wide shadow-[0_3px_0_var(--color-swan)] transition active:translate-y-0.5 active:shadow-none disabled:opacity-50 ${className}`}
                  >
                    <span className="text-[11px] font-bold normal-case tracking-normal text-wolf">{formatInterval(card.intervals[rating - 1]!)}</span>
                    <span className="text-sm">{label}</span>
                    <kbd className="hidden text-[10px] font-bold text-hare md:block">{keyLabel(keys[action])}</kbd>
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="hidden text-center text-xs font-semibold text-hare md:block"><Link to="/settings/anki#keys" className="hover:text-wolf">Change keys</Link></p>
        </>
      )}
    </div>
  );
}

export default function FlashcardsPage() {
  const status = useAnkiStatus();
  const { deckId } = useParams();

  return (
    <div className="mx-auto max-w-3xl px-5 pb-28 pt-8 sm:px-8 md:pb-16 md:pt-10">
      {!deckId && (
        <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 text-xs font-black uppercase tracking-[0.16em] text-accent-deep">Anki</p>
            <h1 className="text-[2rem] font-black leading-tight tracking-tight sm:text-4xl">Flashcards</h1>
          </div>
          {status?.linked && <SyncBar status={status} />}
        </header>
      )}
      {!status && <div className="h-64 animate-pulse rounded-2xl bg-eel" aria-label="Loading" />}
      {status && !status.linked && (
        <div className="settings-card flex flex-col items-center gap-3 py-12 text-center">
          <IconCards size={40} className="text-secondary" aria-hidden="true" />
          <p className="text-xl font-black">Link your Anki account</p>
          <p className="max-w-md text-sm font-semibold text-wolf">Sign in with AnkiWeb or your own sync server to study your decks here.</p>
          <Link to="/settings/anki" className="button button-primary mt-2">Open Anki settings</Link>
        </div>
      )}
      {status?.linked && (deckId ? <Reviewer deckId={deckId} status={status} /> : <DeckList status={status} />)}
    </div>
  );
}
