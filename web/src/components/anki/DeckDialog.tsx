import { useState } from "react";
import type { AnkiDeck } from "@halolesson/shared";
import { postAnki } from "$lib/anki";
import Button from "../Button";
import Dialog from "./Dialog";
import DeckPicker from "./DeckPicker";
export default function DeckDialog({
  decks,
  parent,
  close,
  saved,
}: {
  decks: AnkiDeck[];
  parent: string;
  close: () => void;
  saved: () => void;
}) {
  const [prefix, setPrefix] = useState(parent),
    [name, setName] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const path = [prefix.trim(), name.trim()].filter(Boolean).join("::");
  return (
    <Dialog title="New deck" close={close}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          try {
            await postAnki("decks", { name: path });
            saved();
            close();
          } catch (err) {
            setError(String(err));
            setBusy(false);
          }
        }}
      >
        <DeckPicker decks={decks} value={prefix} change={setPrefix} parent />
        <label className="form-label">
          Deck name
          <input
            className="form-input"
            autoFocus
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Spanish::Verbs"
          />
        </label>
        <p className="rounded-xl bg-eel p-3 font-bold wrap-anywhere text-wolf">{path || "Use :: to create nested decks"}</p>
        {error && (
          <p role="alert" className="notice-error">
            {error}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={busy || !name.trim()}>
          Create deck
        </Button>
      </form>
    </Dialog>
  );
}
