import { IconFolder } from "@tabler/icons-react";
import type { SubjectIcon } from "@halolesson/shared";
import ColorSwatches, { folderSwatches } from "./ColorSwatches";
import IconPicker from "./IconPicker";

interface Props {
  name: string;
  color: string;
  onColor: (color: string) => void;
  icon: SubjectIcon | null;
  onIcon: (icon: SubjectIcon | null) => void;
  // Radio group name, unique per form on the page.
  group: string;
}

// Color and icon of a folder: shared by the New folder dialog and the folder editor.
export default function FolderLookFields({ name, color, onColor, icon, onIcon, group }: Props) {
  return (
    <>
      <fieldset>
        <legend className="mb-2 text-sm font-extrabold text-wolf">Color</legend>
        <div className="flex flex-wrap items-center gap-3">
          <ColorSwatches options={folderSwatches} value={color} onChange={onColor} name={group} />
          <label className="gradient-control">Custom<input type="color" value={color} onChange={(event) => onColor(event.target.value)} aria-label="Custom folder color" /></label>
        </div>
      </fieldset>
      <IconPicker value={icon} onChange={onIcon} name={name} plain={{ label: "Folder", hint: "The plain folder icon", Symbol: IconFolder }} />
    </>
  );
}
