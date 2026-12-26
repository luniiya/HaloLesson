import type { AnkiCounts, AnkiCardKind } from "@halolesson/shared";
export const due = (c: AnkiCounts) => c.newCount + c.learnCount + c.reviewCount;

const columns = [
  ["newCount", "New", "text-secondary", "bg-secondary-pale", "new"],
  ["learnCount", "Learn", "text-cardinal", "bg-cardinal/10", "learn"],
  ["reviewCount", "Review", "text-accent-deep", "bg-accent-pale", "review"],
] as const;

export default function DeckCounts({
  counts: c,
  current,
  labels = false,
}: {
  counts: AnkiCounts;
  current?: AnkiCardKind;
  labels?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-black tabular-nums">
      {columns.map(([key, label, color, background, kind]) => {
        const n = c[key];
        const active = kind === (current === "relearn" ? "learn" : current);
        return (
          <span
            key={label}
            title={label}
            aria-label={n + " " + label}
            className={`min-w-8 rounded-lg px-1.5 py-1 text-center sm:min-w-12 ${n ? color + " " + background : "text-hare bg-eel"} ${active ? "underline underline-offset-4" : ""}`}
          >
            {n}
            {labels && " " + label}
          </span>
        );
      })}
    </span>
  );
}

export function DeckColumns({ counts }: { counts?: AnkiCounts }) {
  return (
    <span className="grid w-32 shrink-0 grid-cols-3 text-center font-black tabular-nums sm:w-60">
      {columns.map(([key, name, color]) => {
        const label = key === "reviewCount" ? "Due" : name;
        const count = counts?.[key];
        return (
          <span key={label} aria-label={count === undefined ? undefined : count + " " + label}
            className={count === undefined ? "" : count ? color : "font-bold text-hare"}>
            {count ?? label}
          </span>
        );
      })}
    </span>
  );
}
