import { IconDots, IconFlag, IconVolume, IconArrowBackUp, IconX } from "@tabler/icons-react";
import { Link } from "react-router";
import type { AnkiStudyQueue } from "@halolesson/shared";
import ActionMenu from "../ActionMenu";
import DeckCounts, { due } from "./DeckCounts";
export default function ReviewToolbar({
  queue,
  studied,
  run,
  disabled,
  audio,
}: {
  queue: AnkiStudyQueue | null;
  studied: number;
  run: (action: string) => void;
  disabled: boolean;
  audio: boolean;
}) {
  const card = queue?.card;
  const progress = queue ? Math.round((100 * studied) / Math.max(1, studied + due(queue.counts))) : 0;
  return (
    <>
      <header className="practice-header gap-2">
        <Link to="/flashcards" className="rounded-xl p-2 text-wolf hover:bg-eel" aria-label="Back to decks">
          <IconX />
        </Link>
        <div className="practice-progress" role="progressbar" aria-label="Session progress" aria-valuenow={progress}>
          <div style={{ width: progress + "%" }} />
        </div>
        {queue && <DeckCounts counts={queue.counts} current={card?.kind} />}
        <ActionMenu compact label="Review actions" trigger={<IconDots />}>
          {(close) =>
            ["Undo", "Edit note", "Flag", "Bury card", "Suspend card", "Replay audio", "Shortcuts"].map((item) => (
              <button
                key={item}
                role="menuitem"
                className="add-menu-item font-extrabold disabled:opacity-40"
                disabled={
                  item === "Shortcuts" ? false : item === "Replay audio" ? !audio : disabled || (item === "Undo" ? !queue?.canUndo : !card)
                }
                onClick={() => {
                  close();
                  run(item);
                }}
              >
                {item}
              </button>
            ))
          }
        </ActionMenu>
      </header>
      {queue && (
        <div className="flex items-center gap-3 text-sm font-extrabold text-wolf">
          <h1 className="min-w-0 flex-1 truncate" title={queue.deckName}>
            {queue.deckName.replaceAll("::", " › ")}
          </h1>
          {!!card?.flag && (
            <button onClick={() => run("Flag")} className="flex text-secondary">
              <IconFlag size={19} />
              {card.flag}
            </button>
          )}
          {audio && (
            <button aria-label="Replay audio" onClick={() => run("Replay audio")} className="p-2 hover:text-secondary">
              <IconVolume />
            </button>
          )}
          <button
            title="Undo the last change before sync starts"
            disabled={disabled || !queue.canUndo}
            onClick={() => run("Undo")}
            className="flex items-center gap-1 py-2 disabled:opacity-40"
          >
            <IconArrowBackUp size={19} />
            Undo
          </button>
        </div>
      )}
    </>
  );
}
