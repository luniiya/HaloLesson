import { useEffect, useState, type FormEvent } from "react";
import { IconLink, IconPlus, IconTrash, IconX } from "@tabler/icons-react";
import { cheatsheetUsesFor, MAX_HEARTS, MAX_SESSION_SIZE, START_NODE, TIER_LABELS, TIERS, type Skill, type SubjectDetail } from "@halolesson/shared";
import { api } from "$lib/api";
import Button from "./Button";
import AuthorNotesField from "./AuthorNotesField";
import QualityCheck from "./QualityCheck";
import CheatsheetField from "./CheatsheetField";
import { regionColors } from "./SkillMap";

type MapWrite = { id?: string; detail: SubjectDetail };

// Every map change returns the updated map, with its new layout.
function write(path: string, method: string, body?: object) {
  return api<MapWrite>(path, { method, body: body ? JSON.stringify(body) : undefined });
}

// Edit mode beside the map: add skills and regions, rename, move between
// regions, link skills to each other and to the start flag, and delete.
// Writing exercises stays with agents.
export default function MapEditor({ detail, selected, flagSelected, linkMode, onDetail, onSelect, onLinkMode }: {
  detail: SubjectDetail;
  selected: Skill | null;
  flagSelected: boolean;
  linkMode: boolean;
  onDetail: (detail: SubjectDetail) => void;
  onSelect: (skillId: string | null) => void;
  onLinkMode: (on: boolean) => void;
}) {
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const busy = useBusy();

  async function run(path: string, method: string, body?: object) {
    setError("");
    try {
      const result = await busy.wrap(write(path, method, body));
      onDetail(result.detail);
      return result;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That didn't work");
      return null;
    }
  }

  const subjectId = detail.subject.id;

  return (
    <aside className="flex flex-col gap-4" aria-label="Edit map">
      <div className="map-panel">
        <div className="flex flex-wrap gap-2">
          <Button className="flex-1 gap-2" onClick={() => setAdding(true)}><IconPlus size={18} />Add skill</Button>
          <Button variant="secondary" className="flex-1 gap-2" onClick={() => void run(`/api/subjects/${subjectId}/regions`, "POST", { title: `Region ${detail.units.length + 1}` })}><IconPlus size={18} />Add region</Button>
        </div>
        {error && <p role="alert" className="notice-error">{error}</p>}
      </div>

      {adding && (
        <NewSkill
          detail={detail}
          near={selected}
          onCancel={() => setAdding(false)}
          onCreate={async (fields) => {
            const result = await run(`/api/subjects/${subjectId}/skills`, "POST", fields);
            if (result?.id) {
              setAdding(false);
              onSelect(result.id);
            }
          }}
        />
      )}

      {selected ? (
        <SkillEditor
          key={selected.id}
          detail={detail}
          skill={selected}
          linkMode={linkMode}
          onLinkMode={onLinkMode}
          onClose={() => onSelect(null)}
          run={run}
        />
      ) : flagSelected ? (
        <FlagEditor detail={detail} linkMode={linkMode} onLinkMode={onLinkMode} onClose={() => onSelect(null)} run={run} />
      ) : (
        <Regions key={subjectId} detail={detail} run={run} onSelect={onSelect} />
      )}
    </aside>
  );
}

function useBusy() {
  const [count, setCount] = useState(0);
  return {
    on: count > 0,
    wrap<T>(promise: Promise<T>): Promise<T> {
      setCount((value) => value + 1);
      return promise.finally(() => setCount((value) => value - 1));
    },
  };
}

type Run = (path: string, method: string, body?: object) => Promise<MapWrite | null>;

function RegionSelect({ detail, value, onChange }: { detail: SubjectDetail; value: string; onChange: (unitId: string) => void }) {
  return (
    <label className="form-label">Region
      <select className="form-input py-2.5" value={value} onChange={(event) => onChange(event.target.value)}>
        {detail.units.length === 0 && <option value="">New region</option>}
        {detail.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.title}</option>)}
      </select>
    </label>
  );
}

function NewSkill({ detail, near, onCancel, onCreate }: {
  detail: SubjectDetail;
  near: Skill | null;
  onCancel: () => void;
  onCreate: (fields: { title: string; description: string; unitId?: string; linkTo: string[] }) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [unitId, setUnitId] = useState(near?.unitId ?? detail.units[0]?.id ?? "");
  const [link, setLink] = useState(Boolean(near));
  useEffect(() => { if (near) setUnitId(near.unitId); setLink(Boolean(near)); }, [near]);

  function submit(event: FormEvent) {
    event.preventDefault();
    void onCreate({ title, description, ...(unitId ? { unitId } : {}), linkTo: link && near ? [near.id] : [] });
  }

  return (
    <form className="map-panel" onSubmit={submit}>
      <div className="flex items-center justify-between">
        <h2 className="map-panel-title">New skill</h2>
        <button type="button" className="rounded-lg p-1.5 text-wolf hover:bg-eel" onClick={onCancel} aria-label="Cancel new skill"><IconX size={18} /></button>
      </div>
      <label className="form-label">Name<input className="form-input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required autoFocus /></label>
      <label className="form-label">Description<input className="form-input" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} /></label>
      <RegionSelect detail={detail} value={unitId} onChange={setUnitId} />
      {near && (
        <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-ink">
          <input type="checkbox" className="size-5 accent-[var(--color-secondary)]" checked={link} onChange={(event) => setLink(event.target.checked)} />
          Link to {near.title}
        </label>
      )}
      <p className="text-xs font-semibold leading-5 text-wolf">Exercises are written by an agent: open Connect agent and ask it to fill this skill.</p>
      <Button type="submit" disabled={!title.trim()}>Create skill</Button>
    </form>
  );
}

function SkillEditor({ detail, skill, linkMode, onLinkMode, onClose, run }: {
  detail: SubjectDetail;
  skill: Skill;
  linkMode: boolean;
  onLinkMode: (on: boolean) => void;
  onClose: () => void;
  run: Run;
}) {
  const [title, setTitle] = useState(skill.title);
  const [description, setDescription] = useState(skill.description);
  const [confirming, setConfirming] = useState(false);
  const dirty = title.trim() !== skill.title || description.trim() !== skill.description;
  const titles = new Map(detail.units.flatMap((unit) => unit.skills).map((other) => [other.id, other.title]));
  titles.set(START_NODE, "Start flag");
  const links = [...(skill.start ? [START_NODE] : []), ...detail.links.flatMap(([a, b]) => (a === skill.id ? [b] : b === skill.id ? [a] : []))];
  const notesPath = `/api/skills/${skill.id}/author-notes`;
  const patch = (fields: object) => run(`/api/skills/${skill.id}`, "PATCH", fields);

  return (
    <div className="map-panel">
      <div className="flex items-center justify-between">
        <h2 className="map-panel-title">Skill</h2>
        <button type="button" className="rounded-lg p-1.5 text-wolf hover:bg-eel" onClick={onClose} aria-label="Close skill"><IconX size={18} /></button>
      </div>
      <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void patch({ title, description }); }}>
        <label className="form-label">Name<input className="form-input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required /></label>
        <label className="form-label">Description<input className="form-input" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} /></label>
        {dirty && <Button type="submit" disabled={!title.trim()}>Save</Button>}
      </form>
      <RegionSelect detail={detail} value={skill.unitId} onChange={(unitId) => void patch({ unitId })} />
      <div className="grid grid-cols-2 gap-3">
        <SettingInput label="Questions per session" value={skill.sessionSize} max={MAX_SESSION_SIZE} onSave={(sessionSize) => void patch({ sessionSize })} />
        <SettingInput label="Hearts" value={skill.hearts} max={MAX_HEARTS} onSave={(hearts) => void patch({ hearts })} />
        <SettingInput label="Cheatsheet uses" value={skill.cheatsheetUses} min={0} max={MAX_SESSION_SIZE} placeholder={String(cheatsheetUsesFor(skill.sessionSize, null))} onSave={(cheatsheetUses) => void patch({ cheatsheetUses })} />
      </div>
      <p className="-mt-1 text-xs font-semibold leading-5 text-wolf">Cheatsheet uses: how often it can be opened per session. Empty is one per 3 questions.</p>
      <CheatsheetField value={skill.cheatsheet} onSave={async (cheatsheet) => { await patch({ cheatsheet }); }} />
      <AuthorNotesField path={notesPath} onSave={async (changes) => !!(await run(notesPath, "PATCH", changes))} />
      <QualityCheck path={`/api/skills/${skill.id}/lint`} />
      <p className="-mt-1 text-xs font-semibold leading-5 text-wolf">Exercises per tier: {TIERS.map((tier, index) => `${TIER_LABELS[tier]} ${skill.tierCounts[index]}`).join(" · ")}</p>

      <div>
        <h3 className="map-panel-title">Links</h3>
        {links.length === 0 ? <p className="mt-1 text-sm font-semibold text-wolf">Not linked to anything yet.</p> : (
          <ul className="mt-2 flex flex-wrap gap-2">
            {links.map((other) => (
              <li key={other} className="flex items-center gap-1 rounded-xl bg-eel py-1 pl-3 pr-1 text-sm font-bold">
                {titles.get(other)}
                <button type="button" className="rounded-lg p-1 text-wolf hover:bg-swan hover:text-ink" onClick={() => void run(`/api/skills/${skill.id}/links/${other}`, "DELETE")} aria-label={`Unlink ${titles.get(other)}`}><IconX size={15} /></button>
              </li>
            ))}
          </ul>
        )}
        <Button variant={linkMode ? "primary" : "secondary"} className="mt-3 w-full gap-2" onClick={() => onLinkMode(!linkMode)} aria-pressed={linkMode}>
          <IconLink size={18} />{linkMode ? "Done linking" : "Link skills"}
        </Button>
        {linkMode && <p className="mt-2 text-xs font-semibold leading-5 text-wolf">Click skills on the map to link them to {skill.title}. Click a linked one again to unlink it. Link it to the start flag to make it a start skill.</p>}
      </div>

      {confirming ? (
        <div className="rounded-xl bg-eel p-3">
          <p className="text-sm font-bold text-ink">Delete {skill.title}, its exercises and your progress on it?</p>
          <div className="mt-3 flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setConfirming(false)}>Keep</Button>
            <Button variant="danger" className="flex-1" onClick={() => void run(`/api/skills/${skill.id}`, "DELETE").then((result) => { if (result) onClose(); })}>Delete</Button>
          </div>
        </div>
      ) : (
        <button type="button" className="flex items-center justify-center gap-2 rounded-xl py-2 text-sm font-extrabold text-cardinal hover:bg-eel" onClick={() => setConfirming(true)}><IconTrash size={17} />Delete skill</button>
      )}
    </div>
  );
}

// The start flag: learning begins at the skills linked to it.
function FlagEditor({ detail, linkMode, onLinkMode, onClose, run }: {
  detail: SubjectDetail;
  linkMode: boolean;
  onLinkMode: (on: boolean) => void;
  onClose: () => void;
  run: Run;
}) {
  const skills = detail.units.flatMap((unit) => unit.skills);
  const starts = skills.filter((skill) => skill.start);
  return (
    <div className="map-panel">
      <div className="flex items-center justify-between">
        <h2 className="map-panel-title">Start flag</h2>
        <button type="button" className="rounded-lg p-1.5 text-wolf hover:bg-eel" onClick={onClose} aria-label="Close start flag"><IconX size={18} /></button>
      </div>
      <p className="text-sm font-semibold leading-5 text-wolf">Learning begins at the skills linked to the flag. Without any, it begins at {skills[0]?.title ?? "the first skill"}.</p>
      {starts.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {starts.map((skill) => (
            <li key={skill.id} className="flex items-center gap-1 rounded-xl bg-eel py-1 pl-3 pr-1 text-sm font-bold">
              {skill.title}
              <button type="button" className="rounded-lg p-1 text-wolf hover:bg-swan hover:text-ink" onClick={() => void run(`/api/skills/${START_NODE}/links/${skill.id}`, "DELETE")} aria-label={`Unlink ${skill.title}`}><IconX size={15} /></button>
            </li>
          ))}
        </ul>
      )}
      <Button variant={linkMode ? "primary" : "secondary"} className="w-full gap-2" onClick={() => onLinkMode(!linkMode)} aria-pressed={linkMode}>
        <IconLink size={18} />{linkMode ? "Done linking" : "Link skills"}
      </Button>
      {linkMode && <p className="text-xs font-semibold leading-5 text-wolf">Click skills on the map to make them start skills. Click one again to unlink it.</p>}
    </div>
  );
}

// A whole-number skill setting, saved when the field loses focus. A null value
// (the default) shows as an empty field with the default as its placeholder;
// emptying the field puts it back to null.
function SettingInput({ label, value, min = 1, max, placeholder, onSave }: { label: string; value: number | null; min?: number; max: number; placeholder?: string; onSave: (value: any) => void }) {
  return (
    <label className="form-label">{label}
      <input
        type="number"
        className="form-input py-2"
        min={min}
        max={max}
        defaultValue={value ?? ""}
        placeholder={placeholder}
        key={value ?? "default"}
        onBlur={(event) => {
          if (event.target.value === "" && value === null) return;
          if (event.target.value === "" && placeholder !== undefined) { onSave(null); return; }
          const next = Number(event.target.value);
          if (Number.isInteger(next) && next >= min && next <= max && next !== value) onSave(next);
          else event.target.value = value === null ? "" : String(value);
        }}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
    </label>
  );
}

function Regions({ detail, run, onSelect }: { detail: SubjectDetail; run: Run; onSelect: (id: string) => void }) {
  const colors = regionColors(detail);
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <div className="map-panel">
      <h2 className="map-panel-title">Regions</h2>
      <QualityCheck path={`/api/subjects/${detail.subject.id}/lint`} onSelect={onSelect} />
      <p className="-mt-2 text-xs font-semibold leading-5 text-wolf">Click a skill on the map to edit it. Regions group skills into areas of the map.</p>
      <ul className="flex flex-col gap-2">
        {detail.units.map((unit) => (
          <li key={unit.id} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <span className="size-4 shrink-0 rounded-full" style={{ background: colors.get(unit.id) }} aria-hidden="true" />
              <input
                className="form-input min-w-0 flex-1 py-2"
                defaultValue={unit.title}
                key={unit.title}
                maxLength={120}
                aria-label="Region name"
                onBlur={(event) => { const title = event.target.value.trim(); if (title && title !== unit.title) void run(`/api/regions/${unit.id}`, "PATCH", { title }); else event.target.value = unit.title; }}
                onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
              />
              <span className="w-8 shrink-0 text-right text-xs font-black text-wolf" title="Skills">{unit.skills.length}</span>
              <button type="button" className="rounded-lg p-2 text-wolf hover:bg-eel hover:text-cardinal" onClick={() => setConfirming(unit.id)} aria-label={`Delete ${unit.title}`}><IconTrash size={17} /></button>
            </div>
            {confirming === unit.id && (
              <div className="rounded-xl bg-eel p-3">
                <p className="text-sm font-bold text-ink">{unit.skills.length ? `Delete ${unit.title} and its ${unit.skills.length} skill${unit.skills.length === 1 ? "" : "s"}?` : `Delete ${unit.title}?`}</p>
                <div className="mt-3 flex gap-2">
                  <Button variant="secondary" className="flex-1" onClick={() => setConfirming(null)}>Keep</Button>
                  <Button variant="danger" className="flex-1" onClick={() => void run(`/api/regions/${unit.id}`, "DELETE").then(() => setConfirming(null))}>Delete</Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
