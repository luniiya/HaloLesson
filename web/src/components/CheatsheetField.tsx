import { useEffect, useState } from "react";
import { MAX_CHEATSHEET_LENGTH } from "@halolesson/shared";
import Button from "./Button";
import Markdown from "./Markdown";

// Edit mode's cheatsheet: write markdown (with $math$) and flip to a preview.
// Saved with the button, so a half-typed sheet never reaches a running session.
// A change from elsewhere (an agent) replaces the text only while you haven't typed.
export default function CheatsheetField({ value, onSave }: { value: string; onSave: (next: string) => Promise<unknown> }) {
  const [draft, setDraft] = useState(value);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const dirty = draft !== value;
  useEffect(() => { setDraft((current) => (current === value ? current : dirty ? current : value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setSaving(true);
    try { await onSave(draft); } finally { setSaving(false); }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="map-panel-title">Cheatsheet</h3>
        <div className="flex gap-1 text-xs font-extrabold uppercase" role="tablist" aria-label="Cheatsheet mode">
          {([false, true] as const).map((showPreview) => (
            <button key={String(showPreview)} type="button" role="tab" aria-selected={preview === showPreview} onClick={() => setPreview(showPreview)} className={`rounded-lg px-2.5 py-1 ${preview === showPreview ? "bg-secondary-pale text-secondary" : "text-wolf hover:bg-eel"}`}>
              {showPreview ? "Preview" : "Write"}
            </button>
          ))}
        </div>
      </div>
      {preview
        ? <div className="min-h-32 rounded-xl border-2 border-swan p-3">{draft.trim() ? <Markdown source={draft} /> : <p className="text-sm font-semibold text-wolf">Nothing to preview yet.</p>}</div>
        : <textarea className="form-input min-h-40 resize-y font-mono text-sm leading-6" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={MAX_CHEATSHEET_LENGTH} placeholder={"Empty. Ask your agent to fill it, or write it here.\n\n## Quotient rule\n$(u/v)' = (u'v - uv')/v^2$"} aria-label="Cheatsheet (markdown)" />}
      <p className="text-xs font-semibold leading-5 text-wolf">Markdown and $LaTeX$. Ask your agent to add to it, or write it yourself. Shown during practice, a few times per session.</p>
      {dirty && (
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setDraft(value)} disabled={saving}>Discard</Button>
          <Button className="flex-1" onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
        </div>
      )}
    </div>
  );
}
