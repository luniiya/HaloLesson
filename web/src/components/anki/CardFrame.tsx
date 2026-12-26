import { useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { applyCardTheme, cardHTML, occlusions, type CardContent } from "$lib/ankiCard";
import { useDarkMode } from "$lib/theme";

export default function CardFrame({
  card,
  reveal,
  typed = "",
  onKey,
  play,
}: {
  card: CardContent;
  reveal: boolean;
  typed?: string;
  onKey?: (event: KeyboardEvent) => void;
  play?: (side: string, index: number) => void;
}) {
  const dark = useDarkMode();
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Theme changes only toggle classes and tokens. Keep loaded media, scroll and focus.
  const html = useMemo(() => cardHTML(card, reveal, typed, document.documentElement.classList.contains("dark")), [card, reveal, typed]);
  useLayoutEffect(() => {
    const doc = frameRef.current?.contentDocument;
    if (doc?.body) applyCardTheme(doc, dark);
  }, [dark]);
  const [height, setHeight] = useState(240);
  const cleanup = useRef(() => {});
  const callbacks = useRef({ onKey, play });
  callbacks.current = { onKey, play };
  useEffect(() => () => cleanup.current(), []);
  function loaded(frame: HTMLIFrameElement) {
    cleanup.current();
    const doc = frame.contentDocument,
      win = frame.contentWindow;
    if (!doc?.body || !win) return;
    applyCardTheme(doc, dark);
    const overlay = occlusions(doc);
    for (const image of doc.images) {
      const missing = () => {
        if (!image.alt) image.alt = "Image unavailable";
        image.classList.add("anki-error");
      };
      image.addEventListener("error", missing);
      if (image.complete && !image.naturalWidth) missing();
    }
    const fit = () => {
      overlay?.fit();
      const style = win.getComputedStyle(doc.body);
      setHeight(
        Math.max(
          240,
          Math.ceil(doc.body.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom) + 4),
        ),
      );
    };
    const observer = new ResizeObserver(fit);
    observer.observe(doc.body);
    if (overlay) observer.observe(overlay.image);
    fit();
    const key = (event: KeyboardEvent) => callbacks.current.onKey?.(event);
    win.addEventListener("keydown", key);
    doc.addEventListener("click", (event) => {
      if ((event.target as Element).closest("a[href]")) event.preventDefault();
      const sound = (event.target as Element).closest<HTMLElement>(".anki-sound");
      if (sound) callbacks.current.play?.(sound.dataset.side || "q", Number(sound.dataset.index));
    });
    const raf = requestAnimationFrame(() => {
      if (reveal) doc.getElementById("answer")?.scrollIntoView({ block: "nearest" });
      else if (frame.getBoundingClientRect().top < 0) frame.scrollIntoView({ block: "start" });
    });
    cleanup.current = () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      win.removeEventListener("keydown", key);
    };
  }
  return (
    <iframe
      ref={frameRef}
      title={reveal ? "Answer" : "Question"}
      sandbox="allow-same-origin"
      srcDoc={html}
      onLoad={(e) => loaded(e.currentTarget)}
      className="block w-full scroll-mt-20 rounded-2xl border-2 border-swan bg-surface shadow-[0_3px_0_var(--color-swan)]"
      style={{ height }}
    />
  );
}
