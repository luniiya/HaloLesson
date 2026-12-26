import { useEffect, useRef, useState, type ReactNode } from "react";
import Button from "./Button";
export default function ActionMenu({
  trigger,
  label,
  children,
  compact = false,
  triggerClassName = "",
}: {
  trigger: ReactNode;
  label: string;
  children: (close: () => void) => ReactNode;
  compact?: boolean;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const blur = () => setOpen(false);
    window.addEventListener("blur", blur);
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("blur", blur);
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <Button
        variant={compact ? "ghost" : "secondary"}
        className={compact ? `p-0 ${triggerClassName || "size-11"}` : triggerClassName}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </Button>
      {open && (
        <div role="menu" aria-label={label} className="add-menu max-w-[85vw] max-h-[60dvh] overflow-auto">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
