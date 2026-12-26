import { AUTHOR_NOTE_KEYS, MAX_AUTHOR_NOTES_LENGTH, type AuthorNotes } from "@halolesson/shared";
import { db } from "./db";
import { record } from "./exerciseInput";
import { subjectState } from "./library";
import { ownedGraphSkill } from "./skillGraph";

export function parseAuthorNotes(value: unknown): AuthorNotes {
  const input = record(value, "authorNotes");
  const notes: AuthorNotes = {};
  for (const [key, note] of Object.entries(input)) {
    const field = AUTHOR_NOTE_KEYS.find((name) => name === key);
    if (!field) throw new Error(`Unknown authorNotes key: ${key}`);
    if (typeof note !== "string") throw new Error(`authorNotes.${key} must be a string`);
    if (note.length > MAX_AUTHOR_NOTES_LENGTH) throw new Error(`authorNotes.${key} must be ${MAX_AUTHOR_NOTES_LENGTH} characters or fewer`);
    notes[field] = note;
  }
  return notes;
}

export function readAuthorNotes(userId: string, skillId: string): AuthorNotes {
  const { subjectId } = ownedGraphSkill(userId, skillId);
  const state = subjectState(userId, subjectId);
  if (!state || state === "trashed") throw new Error("Skill not found");
  return storedAuthorNotes(skillId);
}

// Internal callers (including backup export) already checked access.
export function storedAuthorNotes(skillId: string): AuthorNotes {
  const row = db.query<{ author_notes_json: string }, [string]>("SELECT author_notes_json FROM skills WHERE id = ?").get(skillId);
  if (!row) throw new Error("Skill not found");
  return JSON.parse(row.author_notes_json);
}

export function patchAuthorNotes(skillId: string, patch: AuthorNotes): AuthorNotes {
  const notes = { ...storedAuthorNotes(skillId), ...parseAuthorNotes(patch) };
  for (const key of AUTHOR_NOTE_KEYS) {
    if (notes[key] === "") delete notes[key];
  }
  db.run("UPDATE skills SET author_notes_json = ? WHERE id = ?", [JSON.stringify(notes), skillId]);
  return notes;
}
