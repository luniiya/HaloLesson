import { useEffect, useRef } from "react";
import { IconX } from "@tabler/icons-react";
import Markdown from "./Markdown";

// The cheatsheet over a practice session.
export default function CheatsheetDialog({ title, source, onClose }: { title: string; source: string; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={dialogRef} className="agent-dialog max-w-2xl" onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === dialogRef.current) onClose(); }} aria-labelledby="cheatsheet-title">
      {/* The card clips to its rounding and the body scrolls inside it, so the scrollbar curves with the corners. */}
      <div className="agent-dialog-card relative overflow-hidden p-0 sm:p-0">
        <button type="button" onClick={onClose} className="absolute right-4 top-3 z-10 rounded-lg p-2 text-wolf hover:bg-eel hover:text-ink" aria-label="Close cheatsheet"><IconX size={22} /></button>
        <div className="scroll-soft max-h-[85dvh] overflow-y-auto py-6 pl-6 pr-1 sm:py-8 sm:pl-8">
          <h2 id="cheatsheet-title" className="pr-12 text-2xl font-black">{title}</h2>
          <Markdown source={source} className="mt-4 pr-4" />
        </div>
      </div>
    </dialog>
  );
}
