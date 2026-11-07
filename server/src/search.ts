// The search bar's lookup over one user's own library: folders, subjects,
// trackers, units and skills. Trashed items (or anything inside a trashed
// folder) never show up; archived ones do, marked as such.
import { libraryStates, MAX_SEARCH_QUERY, searchScore, searchTokens, type SearchKind, type SearchResult } from "@halolesson/shared";
import { db } from "./db";
import { getLibrary } from "./library";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const ARCHIVED_PENALTY = 25;
// At equal scores a subject beats its skills, which beat units and folders.
const KIND_ORDER: Record<SearchKind, number> = { subject: 0, tracker: 0, skill: 1, unit: 2, folder: 3 };

interface UnitRow {
  id: string;
  title: string;
  description: string;
  subject_id: string;
}

interface SkillRow {
  id: string;
  title: string;
  description: string;
  unit_id: string;
}

export function searchLibrary(userId: string, input: { q?: unknown; limit?: unknown } = {}): SearchResult[] {
  const query = typeof input.q === "string" ? input.q.trim().slice(0, MAX_SEARCH_QUERY) : "";
  const tokens = searchTokens(query);
  if (!tokens.length) return [];
  const requested = Number(input.limit);
  const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, MAX_LIMIT) : DEFAULT_LIMIT;

  const library = getLibrary(userId);
  const states = libraryStates(library);
  const folders = new Map(library.folders.map((folder) => [folder.id, folder]));
  // Folder ids from the top level down to (and including) this folder.
  const chainTo = (folderId: string | null): string[] => {
    const chain: string[] = [];
    for (let id = folderId, depth = 0; id && depth < 64; depth += 1) {
      chain.unshift(id);
      id = folders.get(id)?.parentId ?? null;
    }
    return chain;
  };
  const namesOf = (ids: string[]) => ids.map((id) => folders.get(id)?.name ?? "");
  const visible = (id: string) => {
    const state = states.get(id);
    return state && state !== "trashed" ? state : null;
  };

  const results: SearchResult[] = [];
  // Archived items count a little less than active ones that match as well.
  const add = (result: Omit<SearchResult, "score">, score: number) => {
    if (score > 0) results.push({ ...result, score: result.archived ? Math.max(1, score - ARCHIVED_PENALTY) : score });
  };

  for (const folder of library.folders) {
    if (!visible(folder.id)) continue;
    const ids = chainTo(folder.id);
    add(
      { kind: "folder", id: folder.id, title: folder.name, path: namesOf(ids.slice(0, -1)), subjectId: null, subjectName: null, icon: null, folderIds: ids, archived: states.get(folder.id) === "archived" },
      searchScore(tokens, folder.name),
    );
  }

  const subjects = new Map<string, { name: string; icon: SearchResult["icon"]; path: string[]; archived: boolean }>();
  for (const subject of library.subjects) {
    const state = visible(subject.id);
    if (!state) continue;
    const path = namesOf(chainTo(subject.folderId));
    const archived = state === "archived";
    subjects.set(subject.id, { name: subject.name, icon: subject.icon, path, archived });
    add(
      { kind: subject.type === "tracker" ? "tracker" : "subject", id: subject.id, title: subject.name, path, subjectId: subject.id, subjectName: subject.name, icon: subject.icon, folderIds: [], archived },
      searchScore(tokens, subject.name, [subject.description]),
    );
  }

  const units = new Map<string, UnitRow>();
  for (const unit of db
    .query<UnitRow, [string]>("SELECT units.id, units.title, units.description, units.subject_id FROM units JOIN subjects ON subjects.id = units.subject_id WHERE subjects.user_id = ? AND subjects.deleted_at IS NULL")
    .all(userId)) {
    const subject = subjects.get(unit.subject_id);
    if (!subject) continue;
    units.set(unit.id, unit);
    add(
      { kind: "unit", id: unit.id, title: unit.title, path: [...subject.path, subject.name], subjectId: unit.subject_id, subjectName: subject.name, icon: subject.icon, folderIds: [], archived: subject.archived },
      searchScore(tokens, unit.title, [unit.description]),
    );
  }

  for (const skill of db
    .query<SkillRow, [string]>("SELECT skills.id, skills.title, skills.description, skills.unit_id FROM skills JOIN units ON units.id = skills.unit_id JOIN subjects ON subjects.id = units.subject_id WHERE subjects.user_id = ? AND subjects.deleted_at IS NULL")
    .all(userId)) {
    const unit = units.get(skill.unit_id);
    const subject = unit && subjects.get(unit.subject_id);
    if (!unit || !subject) continue;
    add(
      { kind: "skill", id: skill.id, title: skill.title, path: [...subject.path, subject.name, unit.title], subjectId: unit.subject_id, subjectName: subject.name, icon: subject.icon, folderIds: [], archived: subject.archived },
      searchScore(tokens, skill.title, [skill.description]),
    );
  }

  return results
    .sort((a, b) => b.score - a.score || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.title.length - b.title.length || a.title.localeCompare(b.title))
    .slice(0, limit);
}
