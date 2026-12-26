import { Link } from "react-router";
import { REVIEW_ACTIONS, keyLabel, useReviewKeys } from "$lib/anki";
import { fixedKeys } from "$lib/ankiReview";
import Dialog from "./Dialog";
export default function ShortcutHelp({ close }: { close: () => void }) {
  const keys = useReviewKeys();
  return (
    <Dialog title="Shortcuts" close={close}>
      <dl className="divide-y divide-swan">
        {[
          ...REVIEW_ACTIONS.map(({ action, label }) => [keys[action], action === "show" ? label + " / Good" : label]),
          ...Object.entries(fixedKeys).filter(([key]) => !Object.values(keys).includes(key)),
        ].map(([key, label]) => (
          <div key={key} className="flex justify-between py-1 font-bold">
            <dt>{label}</dt>
            <dd>
              <kbd className="rounded bg-eel px-2">{keyLabel(key)}</kbd>
            </dd>
          </div>
        ))}
      </dl>
      <Link className="button button-secondary" to="/settings/anki#keys">
        Change keys
      </Link>
    </Dialog>
  );
}
