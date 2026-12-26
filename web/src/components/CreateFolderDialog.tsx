import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { IconX } from "@tabler/icons-react";
import { SUBJECT_COLOR_INFO, type SubjectIcon } from "@halolesson/shared";
import Button from "./Button";
import FolderLookFields from "./FolderLookFields";

interface Props {
  children?: ReactNode;
  onCreate: (fields: { name: string; color: string; icon: SubjectIcon | null }) => Promise<void>;
  onClose: () => void;
}

export default function CreateFolderDialog({ children, onCreate, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(SUBJECT_COLOR_INFO.blue[0]);
  const [icon, setIcon] = useState<SubjectIcon | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onCreate({ name, color, icon });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the folder");
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="agent-dialog max-w-2xl" onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === dialogRef.current) onClose(); }} aria-labelledby="new-folder-title">
      <form className="agent-dialog-card" onSubmit={submit}>
        <button type="button" onClick={onClose} className="absolute right-4 top-3 rounded-lg p-2 text-wolf hover:bg-eel hover:text-ink" aria-label="Close dialog"><IconX size={22} /></button>
        <h2 id="new-folder-title" className="pr-8 text-2xl font-black">New folder</h2>
        {children && <p className="mt-1 text-sm font-semibold text-wolf">{children}</p>}
        {error && <p role="alert" className="notice-error mt-4">{error}</p>}
        <div className="mt-5 grid gap-4">
          <label className="form-label">Folder name
            <input className="form-input" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Languages" maxLength={80} required autoFocus />
          </label>
          <FolderLookFields name={name} color={color} onColor={setColor} icon={icon} onIcon={setIcon} group="new-folder-color" />
        </div>
        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? "Creating…" : "Create folder"}</Button>
        </div>
      </form>
    </dialog>
  );
}
