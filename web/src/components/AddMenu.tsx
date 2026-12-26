import ActionMenu from "./ActionMenu";
import { IconBooks, IconFolder, IconPlus, IconTargetArrow, type Icon } from "@tabler/icons-react";

export type AddChoice = "subject" | "tracker" | "folder";

const CHOICES: { value: AddChoice; label: string; hint: string; Symbol: Icon; color: string; dark: string }[] = [
  { value: "subject", label: "Subject", hint: "A practice path with skills", Symbol: IconBooks, color: "#58cc02", dark: "#46a302" },
  {
    value: "tracker",
    label: "Tracker",
    hint: "Rate something you learn elsewhere",
    Symbol: IconTargetArrow,
    color: "#ff9600",
    dark: "#cc7a00",
  },
  { value: "folder", label: "Folder", hint: "Group subjects and trackers", Symbol: IconFolder, color: "#1cb0f6", dark: "#1899d6" },
];

// The page's one Add button: opens a small menu to pick what to create.
export default function AddMenu({ onChoose }: { onChoose: (choice: AddChoice) => void }) {
  return (
    <ActionMenu
      label="Add"
      trigger={
        <>
          <IconPlus className="mr-2" size={20} />
          Add
        </>
      }
    >
      {(close) =>
        CHOICES.map(({ value, label, hint, Symbol, color, dark }) => (
          <button
            key={value}
            type="button"
            role="menuitem"
            className="add-menu-item"
            onClick={() => {
              close();
              onChoose(value);
            }}
          >
            <span className="add-menu-icon" style={{ background: color, boxShadow: `0 3px 0 ${dark}` }} aria-hidden="true">
              <Symbol size={24} stroke={2.4} />
            </span>
            <span className="min-w-0">
              <span className="block text-base font-black text-ink">{label}</span>
              <span className="block text-xs font-bold text-wolf">{hint}</span>
            </span>
          </button>
        ))
      }
    </ActionMenu>
  );
}
