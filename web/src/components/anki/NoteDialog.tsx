import { useEffect, useRef, useState } from "react";
import type { AnkiNotetype, AnkiDeck } from "@halolesson/shared";
import { notesInfo, notetypes, writeNote, type NoteInfo } from "$lib/ankiAuthor";
import type { CardContent } from "$lib/ankiCard";
import { useAuth } from "$lib/auth";
import Dialog from "./Dialog";
import Button from "../Button";
import ConfirmDialog from "../ConfirmDialog";
import DeckPicker from "./DeckPicker";
import CardFrame from "./CardFrame";
import NoteFields from "./NoteFields";

export default function NoteDialog({
  noteId,
  deck,
  decks = [],
  close,
  saved,
}: {
  noteId?: number;
  deck: string;
  decks?: AnkiDeck[];
  close: () => void;
  saved: () => void;
}) {
  const [types, setTypes] = useState<AnkiNotetype[]>([]);
  const [model, setModel] = useState<AnkiNotetype>();
  const [target, setTarget] = useState(deck);
  const [note, setNote] = useState<NoteInfo>();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [tags, setTags] = useState("");
  const [dirty, setDirty] = useState(false),
    [discard, setDiscard] = useState(false);
  const [cards, setCards] = useState<CardContent[]>([]),
    [index, setIndex] = useState(0),
    [answer, setAnswer] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false),
    [version, reload] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const key = "halolesson:anki:type:" + useAuth().user?.id;
  useEffect(() => {
    let live = true;
    setError("");
    Promise.all([notetypes(), noteId ? notesInfo([noteId]) : Promise.resolve([])])
      .then(([all, [existing]]) => {
        if (!live) return;
        if (noteId && !existing) throw new Error("Note unavailable");
        const options = all.filter((t) => t.kind !== "image_occlusion");
        let last = 0;
        try {
          last = Number(localStorage.getItem(key));
        } catch {}
        const type = existing ? options.find((t) => t.id === existing.notetypeId) : (options.find((t) => t.id === last) ?? options[0]);
        if (!type) throw new Error("Open Anki to manage this note type.");
        setTypes(options);
        setModel(type);
        setNote(existing);
        setFields(existing ? Object.fromEntries(Object.entries(existing.fields).map(([k, f]) => [k, f.value])) : {});
        setTags(existing?.tags.join(" ") ?? "");
        setDirty(false);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [noteId, key, version]);
  function write(dry: boolean, duplicate = false) {
    const values = Object.fromEntries(
      model!.fields
        .filter(({ name }) => !note || fields[name] !== note.fields[name]?.value)
        .map(({ name }) => [name, (fields[name] ?? "").replaceAll("\n", "<br>")]),
    );
    return writeNote(note, target, model!.id, values, tags, dry, duplicate);
  }
  useEffect(() => {
    if (!model || !Object.values(fields).some(Boolean)) {
      setCards([]);
      setPreviewError("");
      return;
    }
    if (busy) return;
    let live = true;
    const timer = setTimeout(
      () =>
        write(true)
          .then((next) => {
            if (live) {
              setCards(next);
              setIndex((i) => (i < next.length ? i : 0));
              setPreviewError("");
            }
          })
          .catch((e) => {
            if (live) {
              setCards([]);
              setPreviewError(e.message);
            }
          }),
      300,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [fields, model, target, tags, note, busy]);
  const warning = error || previewError;
  const duplicate = /duplicate/i.test(warning);
  function changed() {
    setDirty(true);
    setPreviewError("");
    setError("");
    setNotice("");
  }
  function cancel() {
    if (!busy) {
      if (dirty) setDiscard(true);
      else close();
    }
  }
  async function save() {
    if (!model || busy) return;
    setBusy(true);
    try {
      await write(false, duplicate);
      saved();
      if (note) {
        close();
        return;
      }
      try {
        localStorage.setItem(key, String(model.id));
      } catch {}
      setFields({});
      setDirty(false);
      setError("");
      setNotice("Added to " + target);
      setAnswer(false);
      requestAnimationFrame(() => root.current?.querySelector("textarea")?.focus());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title={noteId ? "Edit note" : "Add card"} close={cancel} wide>
      <div
        ref={root}
        className="grid gap-5 md:grid-cols-2"
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.repeat && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void save();
          }
        }}
      >
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {!noteId && (
            <DeckPicker
              decks={decks}
              value={target}
              change={(v) => {
                setTarget(v);
                setPreviewError("");
                setError("");
              }}
            />
          )}
          {model && (
            <>
              <label className="form-label">
                Note type
                <select
                  className="form-input"
                  disabled={!!noteId}
                  value={model.id}
                  onChange={(e) => {
                    const next = types.find((t) => t.id === Number(e.target.value))!;
                    if (
                      model.fields.slice(next.fields.length).some(({ name }) => fields[name]?.trim()) &&
                      !window.confirm("Changing note type will discard text in extra fields. Continue?")
                    )
                      return;
                    setFields(Object.fromEntries(next.fields.map(({ name }, i) => [name, fields[model.fields[i]?.name] ?? ""])));
                    setModel(next);
                    setPreviewError("");
                    setError("");
                    setIndex(0);
                  }}
                >
                  {types.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <NoteFields
                model={model}
                fields={fields}
                change={(next) => {
                  setFields(next);
                  changed();
                }}
              />
              <label className="form-label">
                Tags
                <input
                  className="form-input"
                  placeholder="Separate tags with spaces"
                  value={tags}
                  onChange={(e) => {
                    setTags(e.target.value);
                    changed();
                  }}
                />
              </label>
            </>
          )}
          {warning && (
            <p role="alert" className="notice-error">
              {warning}{" "}
              {(!model || /conflict|changed|reload/i.test(warning)) && (
                <button className="underline" onClick={() => reload((v) => v + 1)}>
                  Reload
                </button>
              )}
            </p>
          )}
          {notice && (
            <p role="status" className="notice-success">
              {notice}
            </p>
          )}
          <Button className="w-full" disabled={!model || busy} onClick={save}>
            {busy ? "Saving…" : duplicate ? (note ? "Save anyway" : "Add anyway") : note ? "Save changes" : "Add card"}
            <kbd className="ml-3 hidden text-xs sm:block">Ctrl ↵</kbd>
          </Button>
        </fieldset>
        <section className="min-w-0 space-y-3 md:sticky md:top-0 md:self-start">
          <h3 className="font-black text-wolf">Preview</h3>
          {cards.length > 0 ? (
            <>
              <div className="flex flex-wrap gap-2">
                {cards.map((c, i) => (
                  <button
                    className={"rounded-lg p-2 text-sm font-black " + (i === index ? "bg-accent-pale text-accent-deep" : "bg-eel")}
                    key={c.ord}
                    onClick={() => setIndex(i)}
                  >
                    Card {c.ord + 1}
                  </button>
                ))}
              </div>
              <CardFrame card={cards[index] ?? cards[0]} reveal={answer} />
              <Button variant="secondary" className="w-full" onClick={() => setAnswer(!answer)}>
                {answer ? "Show question" : "Show answer"}
              </Button>
            </>
          ) : (
            <p className="rounded-2xl border-2 border-dashed border-swan px-4 py-16 text-center font-bold text-wolf">
              Fill in the fields to preview your cards.
            </p>
          )}
        </section>
      </div>
      {discard && (
        <ConfirmDialog
          title="Discard unsaved changes?"
          confirmLabel="Discard"
          danger
          onClose={() => setDiscard(false)}
          onConfirm={async () => close()}
        >
          Your unsaved text will be lost.
        </ConfirmDialog>
      )}
    </Dialog>
  );
}
