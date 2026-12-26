import { useEffect, useRef, type ReactNode } from "react";
import { IconX } from "@tabler/icons-react";
export default function Dialog({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={
        "agent-dialog text-ink " +
        (wide ? "max-w-5xl max-sm:m-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:w-screen max-sm:max-w-full max-sm:rounded-none" : "")
      }
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className={"agent-dialog-card space-y-4 " + (wide ? "max-sm:min-h-dvh max-sm:max-h-dvh max-sm:rounded-none max-sm:p-4" : "")}>
        <header className="flex items-center justify-between">
          <h2 className="text-2xl font-black">{title}</h2>
          <button aria-label="Close" onClick={close} className="rounded-xl p-2 text-wolf hover:bg-eel">
            <IconX />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
