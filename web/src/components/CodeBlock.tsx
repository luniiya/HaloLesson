import { useEffect, useState } from "react";

// A fenced code block. Plain text first; once the highlighter has loaded (only
// pages with code fetch it) a known language gets colored. The only HTML set
// here is highlight.js output, which escapes the code.

const loadHighlighter = () => import("$lib/highlight");

export default function CodeBlock({ text, lang }: { text: string; lang: string }) {
  const [highlighted, setHighlighted] = useState<{ text: string; lang: string; html: string | null } | null>(null);
  useEffect(() => {
    if (!lang) return;
    let live = true;
    loadHighlighter().then(({ highlight }) => { if (live) setHighlighted({ text, lang, html: highlight(text, lang) }); });
    return () => { live = false; };
  }, [text, lang]);
  const html = highlighted?.text === text && highlighted.lang === lang ? highlighted.html : null;
  return (
    <pre className="code-block" data-lang={lang || undefined}>
      {html === null ? <code>{text}</code> : <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />}
    </pre>
  );
}
