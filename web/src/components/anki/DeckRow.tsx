import { IconChevronRight, IconDots } from "@tabler/icons-react";
import type { AnkiDeck } from "@halolesson/shared";
import ActionMenu from "../ActionMenu";
import { DeckColumns } from "./DeckCounts";
export default function DeckRow({
  deck: d,
  open,
  toggle,
  study,
  add,
}: {
  deck: AnkiDeck;
  open: boolean;
  toggle: () => void;
  study: () => void;
  add: (deck: boolean) => void;
}) {
  const active = !d.virtual && !d.filtered;
  const indent = `calc(${Math.min(d.depth, 4)} * var(--indent))`;
  return (
    <div className="relative flex items-center rounded-xl transition-colors hover:bg-eel/60 focus-within:bg-eel/60">
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-5"
        style={{
          width: indent,
          background: "repeating-linear-gradient(to right, var(--color-swan) 0 1px, transparent 1px var(--indent))",
        }}
      />
      {d.hasChildren && (
        <button
          className="absolute grid size-10 cursor-pointer place-items-center rounded-xl text-wolf hover:bg-swan/50"
          style={{ left: indent }}
          aria-label={(open ? "Collapse " : "Expand ") + d.name}
          aria-expanded={open}
          onClick={toggle}
        >
          <IconChevronRight size={16} stroke={3} className={"transition-transform " + (open ? "rotate-90" : "")} />
        </button>
      )}
      <button
        title={d.name + " · " + d.totalCards.toLocaleString() + (d.totalCards === 1 ? " card" : " cards")}
        className="flex h-10 min-w-0 flex-1 cursor-pointer items-center text-left text-sm font-extrabold disabled:cursor-default"
        style={{ paddingLeft: `calc(40px + ${indent})` }}
        disabled={d.filtered}
        onClick={active ? study : toggle}
      >
        <span className="flex-1 truncate">{d.shortName}</span>
        {d.filtered ? (
          <span className="px-2 text-xs font-black text-wolf">Study in Anki</span>
        ) : (
          <DeckColumns counts={d} />
        )}
      </button>
      <ActionMenu compact triggerClassName="size-10 min-h-10" label={"Actions for " + d.name} trigger={<IconDots size={20} />}>
        {(close) => (
          <>
            {(
              [
                ["Study", study, active],
                ["Add card here", () => add(false), active],
                ["New sub-deck", () => add(true), !d.filtered],
              ] as const
            ).map(([label, action, allowed]) => (
              <button
                key={label}
                role="menuitem"
                className="add-menu-item font-black disabled:opacity-40"
                disabled={!allowed}
                onClick={() => {
                  close();
                  action();
                }}
              >
                {label}
              </button>
            ))}
          </>
        )}
      </ActionMenu>
    </div>
  );
}
