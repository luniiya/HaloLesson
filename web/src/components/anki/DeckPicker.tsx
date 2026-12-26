import { useId } from "react";
import type { AnkiDeck } from "@halolesson/shared";
export default function DeckPicker({
  decks,
  value,
  change,
  parent = false,
}: {
  decks: AnkiDeck[];
  value: string;
  change: (name: string) => void;
  parent?: boolean;
}) {
  const id = useId();
  return (
    <label className="form-label min-w-0">
      {parent ? "Parent deck (optional)" : "Deck"}
      <input
        className="form-input"
        type="search"
        list={id}
        placeholder={parent ? "Top level" : "Find a deck"}
        value={value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => change(e.target.value)}
      />
      <datalist id={id}>
        {decks.map((d) => (
          <option key={d.id} value={d.name}>
            {d.name.replaceAll("::", " › ")}
          </option>
        ))}
      </datalist>
    </label>
  );
}
