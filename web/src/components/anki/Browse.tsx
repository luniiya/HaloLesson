import { useEffect, useState } from "react";
import type { AnkiDeck } from "@halolesson/shared";
import { api } from "$lib/api";
import { postAnki } from "$lib/anki";
import { notesInfo, cardAction, type NoteInfo } from "$lib/ankiAuthor";
import Button from "../Button";
import Dialog from "./Dialog";
import DeckPicker from "./DeckPicker";

const size = 25;
export default function Browse({
  decks,
  version,
  refresh,
  edit,
}: {
  decks: AnkiDeck[];
  version: number;
  refresh: () => void;
  edit: (id: number, deck: string) => void;
}) {
  const [query, setQuery] = useState(""),
    [page, setPage] = useState(0);
  const [notes, setNotes] = useState<NoteInfo[]>();
  const [more, setMore] = useState(false),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(""),
    [move, setMove] = useState<number>();
  const [target, setTarget] = useState("");
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, limit: String(size + 1), offset: String(page * size) });
        const { noteIds } = await api<{ noteIds: number[] }>("/api/anki/notes?" + params);
        if (!live) return;
        const result = noteIds.length ? await notesInfo(noteIds.slice(0, size)) : [];
        if (live) {
          setNotes(result);
          setMore(noteIds.length > size);
          setError("");
        }
      } catch (err) {
        if (live) setError(String(err));
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, page, version]);
  async function act(task: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await task();
      setMove(undefined);
      refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4">
      <input
        type="search"
        autoFocus
        aria-label="Search cards"
        placeholder="Search cards, deck:Spanish, tag:verbs, is:due…"
        className="form-input"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPage(0);
        }}
      />
      {error && !move && (
        <p role="alert" className="notice-error">
          {error}
        </p>
      )}
      {notes?.length === 0 && <p className="font-bold text-wolf">No matching notes</p>}
      {notes?.map((n) => (
        <article key={n.id} className="space-y-3 rounded-2xl border-2 border-swan p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-bold wrap-anywhere text-wolf">
                {n.notetype} · {n.tags.join(" ")}
              </p>
              <p className="line-clamp-2 font-black wrap-anywhere">
                {Object.values(n.fields)[0]?.value.replace(/<[^>]*>/g, " ") || "Media card"}
              </p>
            </div>
            <Button variant="secondary" onClick={() => edit(n.id, n.cards[0]?.deck ?? "")}>
              Edit
            </Button>
          </div>
          {n.cards.map((c) => (
            <fieldset
              key={c.id}
              disabled={busy}
              className="flex min-w-0 flex-wrap items-center gap-3 border-t border-swan pt-3 text-sm font-bold text-wolf"
            >
              <span className="flex-1 wrap-anywhere">
                {c.deck} · {c.state}
              </span>
              <select
                className="rounded-lg bg-eel p-2"
                aria-label="Flag"
                value={c.flag}
                onChange={(e) => act(() => cardAction(c.id, "flag", Number(e.target.value)))}
              >
                {Array.from({ length: 8 }, (_, i) => (
                  <option key={i} value={i}>
                    {i ? "Flag " + i : "No flag"}
                  </option>
                ))}
              </select>
              {([c.state === "suspended" ? "unsuspend" : "suspend", c.state === "buried" ? "unbury" : "bury"] as const).map((action) => (
                <button key={action} className="font-black text-accent-deep capitalize" onClick={() => act(() => cardAction(c.id, action))}>
                  {action}
                </button>
              ))}
              <button
                className="font-black text-accent-deep"
                onClick={() => {
                  setMove(c.id);
                  setTarget(c.deck);
                }}
              >
                Move
              </button>
            </fieldset>
          ))}
        </article>
      ))}
      <div className="flex items-center justify-between">
        <Button variant="ghost" disabled={!page} onClick={() => setPage(page - 1)}>
          Previous
        </Button>
        <span>Page {page + 1}</span>
        <Button variant="ghost" disabled={!more} onClick={() => setPage(page + 1)}>
          Next
        </Button>
      </div>
      {move && (
        <Dialog title="Move card" close={() => setMove(undefined)}>
          <DeckPicker decks={decks} value={target} change={setTarget} />
          {error && (
            <p role="alert" className="notice-error">
              {error}
            </p>
          )}
          <Button
            disabled={busy}
            onClick={() =>
              act(async () => {
                const result = await postAnki<{ results: { reason?: string }[] }>("cards/move", { cardIds: [move], deck: target });
                if (result.results[0].reason) throw new Error(result.results[0].reason);
              })
            }
          >
            Move card
          </Button>
        </Dialog>
      )}
    </section>
  );
}
