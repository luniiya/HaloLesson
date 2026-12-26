import type { AnkiStudyCard } from "@halolesson/shared";
import Button from "../Button";
import { formatInterval, keyLabel, useReviewKeys } from "$lib/anki";
const buttons = [
  ["again", "Again", "border-cardinal text-cardinal"],
  ["hard", "Hard", "border-wolf text-wolf"],
  ["good", "Good", "border-accent text-accent-deep bg-accent-pale"],
  ["easy", "Easy", "border-secondary text-secondary"],
] as const;
export default function AnswerBar({
  card,
  revealed,
  disabled,
  grade,
  show,
  typed,
  type,
}: {
  card: AnkiStudyCard;
  revealed: boolean;
  disabled: boolean;
  grade: (rating: number) => void;
  show: () => void;
  typed: string;
  type: (value: string) => void;
}) {
  const keys = useReviewKeys();
  return (
    <div className="sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] z-10 mt-auto rounded-2xl bg-surface/95 py-3 backdrop-blur md:bottom-4">
      {!revealed ? (
        <>
          {card.typeAnswer && (
            <input
              autoFocus
              key={card.cardId}
              aria-label="Your answer"
              placeholder="Type your answer"
              className="form-input mb-3"
              value={typed}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.repeat) {
                  e.preventDefault();
                  show();
                }
              }}
            />
          )}
          <Button className="w-full gap-3" onClick={show}>
            Show answer <kbd className="hidden rounded-md bg-surface/20 px-2 text-xs md:inline">{keyLabel(keys.show)}</kbd>
          </Button>
        </>
      ) : (
        <div className="grid grid-cols-4 gap-2 sm:gap-4 motion-safe:animate-[pop-in_160ms_ease-out]">
          {buttons.map(([action, label, color], i) => (
            <button
              key={action}
              disabled={disabled}
              onClick={() => grade(i + 1)}
              className={
                "flex flex-col items-center rounded-2xl border-2 py-2 font-black shadow-[0_3px_0_currentColor] transition hover:-translate-y-0.5 active:translate-y-1 active:shadow-none disabled:opacity-50 " +
                color
              }
            >
              <span className="text-xs text-wolf">{formatInterval(card.intervals[i])}</span>
              {label}
              <kbd className="hidden text-xs md:block">{keyLabel(keys[action])}</kbd>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
