import { useState } from "react";
import { AUTHOR_NOTE_KEYS, MAX_AUTHOR_NOTES_LENGTH, TIER_LABELS, type AuthorNoteKey, type AuthorNotes } from "@halolesson/shared";
import { api } from "$lib/api";
import Button from "./Button";

function label(key: AuthorNoteKey) {
  return key === "skill" ? "Skill" : TIER_LABELS[key];
}

export default function AuthorNotesField({ path, onSave }: {
  path: string;
  onSave: (changes: AuthorNotes) => Promise<boolean>;
}) {
  const [notes, setNotes] = useState<AuthorNotes | null>(null);
  const [changes, setChanges] = useState<AuthorNotes>({});
  const [active, setActive] = useState<AuthorNoteKey>("skill");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    if (loading || Object.keys(changes).length) return;
    setLoading(true);
    setError("");
    try {
      setNotes(await api<AuthorNotes>(path));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load notes");
    } finally {
      setLoading(false);
    }
  }

  function edit(value: string) {
    const next = { ...changes, [active]: value };
    if (value === (notes?.[active] ?? "")) delete next[active];
    setChanges(next);
  }

  async function save() {
    setSaving(true);
    try {
      if (await onSave(changes)) {
        setNotes({ ...notes, ...changes });
        setChanges({});
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <details onToggle={(event) => { if (event.currentTarget.open) void load(); }}>
      <summary className="cursor-pointer text-wolf">
        <span className="map-panel-title">Author notes</span>
        <span className="block text-xs font-semibold leading-5">Hidden while practicing. May contain spoilers.</span>
      </summary>
      <div className="mt-2 flex flex-col gap-2">
        {loading ? <p role="status" className="text-sm text-wolf">Loading notes…</p> : error ? (
          <div className="notice-error" role="alert">
            {error} <button type="button" className="underline" onClick={() => void load()}>Retry</button>
          </div>
        ) : notes && (
          <>
            <div className="flex flex-wrap gap-1 text-xs font-extrabold" role="group" aria-label="Author notes">
              {AUTHOR_NOTE_KEYS.map((key) => (
                <button key={key} type="button" aria-pressed={active === key} onClick={() => setActive(key)}
                  className={`rounded-lg px-2 py-1 ${active === key ? "bg-secondary-pale text-secondary" : "text-wolf hover:bg-eel"}`}>
                  {label(key)}{changes[key] !== undefined && " *"}
                </button>
              ))}
            </div>
            <textarea key={active} className="form-input min-h-40 resize-y text-sm leading-6" aria-label={`${label(active)} author notes`}
              value={changes[active] ?? notes[active] ?? ""} maxLength={MAX_AUTHOR_NOTES_LENGTH} disabled={saving}
              onChange={(event) => edit(event.target.value)} />
            {Object.keys(changes).length > 0 && (
              <div className="flex gap-2">
                <Button variant="secondary" className="flex-1" disabled={saving} onClick={() => setChanges({})}>Discard</Button>
                <Button className="flex-1" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</Button>
              </div>
            )}
          </>
        )}
      </div>
    </details>
  );
}
