import type { AnkiCardAction, AnkiNotetype } from "@halolesson/shared";
import { api } from "./api";
import { postAnki } from "./anki";
import type { CardContent } from "./ankiCard";
export type NoteInfo = {
  id: number;
  mod: number;
  fields: Record<string, { value: string; truncated: boolean }>;
  tags: string[];
  notetype: string;
  notetypeId: number;
  cards: { id: number; deck: string; state: string; flag: number }[];
};
type Result = { status: string; reason?: string; previews?: CardContent[] };
export const notetypes = () => api<AnkiNotetype[]>("/api/anki/notetypes");
export const notesInfo = (noteIds: number[]) => postAnki<NoteInfo[]>("notes/info", { noteIds, includeFields: true });
export async function writeNote(
  note: NoteInfo | undefined,
  deck: string,
  notetype: number,
  fields: Record<string, string>,
  tags: string,
  dryRun: boolean,
  allowDuplicate: boolean,
) {
  const values = { fields, tags: tags.trim().split(/\s+/).filter(Boolean) };
  const payload = note ? { notes: [{ id: note.id, expectedMod: note.mod, ...values }] } : { deck, notetype, ...values };
  const response = await postAnki<{ results: Result[] }>("notes", { ...payload, dryRun, allowDuplicate }, note ? "PATCH" : "POST");
  const result = response.results[0];
  if (result.status === "failed" || result.reason) throw new Error(result.reason || "Could not save this note");
  return result.previews ?? [];
}
export async function cardAction(id: number, action: AnkiCardAction, flag?: number) {
  const result = await postAnki<{ results?: Result[] }>("cards/action", { cardIds: [id], action, flag });
  if (result.results?.[0]?.reason) throw new Error(result.results[0].reason);
  return result.results?.[0]?.status === "updated";
}
