import { EXERCISE_TYPES, libraryStates, TIERS, type ExerciseType, type ExportExercise, type Tier } from "@halolesson/shared";
import { db } from "./db";
import { list, record, parseExercise, parseGroup } from "./exerciseInput";
import { contentFields, contentJson } from "./exercises";
import { AgentError } from "./errors";
import { getLibrary, subjectState } from "./library";
import { ownedGraphSkill } from "./skillGraph";

export const MAX_EXERCISES_PER_SKILL = 400;

export interface StoredExercise extends ExportExercise { id: string; tier: Tier; concepts: string[] }
export interface ExerciseBrief { id: string; tier: Tier; type: ExerciseType; prompt: string; group?: string }

function exerciseValues(exercise: ExportExercise) {
  return [
    exercise.type, exercise.prompt, contentJson(exercise), exercise.explanation,
    TIERS.indexOf(exercise.tier ?? "easy"), JSON.stringify(exercise.concepts ?? []), parseGroup(exercise.group, "group"),
  ];
}

export function insertExercise(skillId: string, exercise: ExportExercise, position: number,
  options: { originId?: string | null; now?: string } = {}): string {
  const id = crypto.randomUUID();
  db.run(`INSERT INTO exercises (id, skill_id, type, prompt, content_json, explanation, tier, concepts_json,
    group_key, position, origin_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
    id, skillId, ...exerciseValues(exercise), position, options.originId ?? null, options.now ?? new Date().toISOString(),
  ]);
  return id;
}

export function updateExercise(id: string, exercise: ExportExercise, options: { position?: number; skillId?: string }): void {
  const result = db.run(`UPDATE exercises SET type = ?, prompt = ?, content_json = ?, explanation = ?, tier = ?,
    concepts_json = ?, group_key = ?, position = COALESCE(?, position), skill_id = COALESCE(?, skill_id) WHERE id = ?`, [
    ...exerciseValues(exercise), options.position ?? null, options.skillId ?? null, id,
  ]);
  if (!result.changes) throw new Error("Exercise not found");
}

export interface ExerciseRow {
  id: string;
  type: ExerciseType;
  prompt: string;
  content_json: string;
  explanation: string;
  tier: number;
  concepts_json: string;
  group_key: string | null;
}

export function exercisesOf(skillId: string): StoredExercise[] {
  return db.query<ExerciseRow, [string]>("SELECT * FROM exercises WHERE skill_id = ? ORDER BY tier, position, created_at, id")
    .all(skillId).map(toExercise);
}

export function toExercise(row: ExerciseRow): StoredExercise {
  return {
    id: row.id,
    type: row.type,
    prompt: row.prompt,
    ...contentFields(row.type, row.content_json),
    explanation: row.explanation,
    tier: TIERS[row.tier] ?? "easy",
    concepts: JSON.parse(row.concepts_json),
    ...(row.group_key ? { group: row.group_key } : {}),
  };
}

export function briefOf(exercise: StoredExercise): ExerciseBrief {
  const { id, tier, type, prompt, group } = exercise;
  return { id, tier, type, prompt: Array.from(prompt).slice(0, 80).join(""), ...(group ? { group } : {}) };
}

export interface ExerciseWrite { exercises: ExerciseBrief[]; skillIds: string[]; subjectIds: string[] }
export interface ExercisePage {
  total: number; offset: number; nextOffset: number | null;
  exercises: Array<(StoredExercise | ExerciseBrief) & { skillId: string }>;
}

export function exerciseScope(scope: { skillId?: unknown; subjectId?: unknown }) {
  const skill = scope.skillId !== undefined;
  const id = skill ? scope.skillId : scope.subjectId;
  if ((skill && scope.subjectId !== undefined) || typeof id !== "string" || !id.trim()) {
    throw new Error("Provide exactly one of skillId or subjectId");
  }
  return { skill, id };
}

function pageNumber(value: unknown, fallback: number, field: string) {
  if (value === undefined) return fallback;
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw new Error("Invalid " + field);
  return n;
}

const answerFields: Record<ExerciseType, string[]> = {
  multiple_choice: ["options", "correctIndex"], free_text: ["answers"], order: ["items"], match: ["pairs"], fill_blanks: ["blanks"],
};

function containsText(ex: StoredExercise, text: string) {
  const values = [ex.prompt, ex.explanation, ...ex.concepts, ...(ex.options ?? []), ...(ex.answers ?? []),
    ...(ex.items ?? []), ...(ex.pairs ?? []).flat(), ...(ex.blanks ?? []).flat()];
  if (ex.correctIndex !== undefined) values.push(String(ex.correctIndex));
  return values.some(value => value.toLowerCase().includes(text));
}

export function findExercises(userId: string, scope: { subjectId?: unknown; skillId?: unknown }, filter: Record<string, unknown>): ExercisePage {
  const { skill, id } = exerciseScope(scope);
  const subjectId = skill ? ownedGraphSkill(userId, id).subjectId : id;
  const state = subjectState(userId, subjectId);
  if (!state || state === "trashed") throw new Error(skill ? "Skill not found" : "Subject not found");
  const limit = pageNumber(filter.limit, 50, "limit");
  const offset = pageNumber(filter.offset, 0, "offset");
  if (limit > 200) throw new Error("limit must be at most 200");
  for (const [key, values] of Object.entries({ tier: TIERS, type: EXERCISE_TYPES, detail: ["full", "brief"] })) {
    if (filter[key] !== undefined && !values.some(v => v === filter[key])) throw new Error("Invalid " + key);
  }
  function term(key: string) {
    const value = filter[key];
    if (value === undefined) return;
    if (typeof value !== "string") throw new Error("Invalid " + key);
    return value.toLowerCase();
  }
  const concept = term("concept"), group = term("group"), text = term("text");
  const rows = db.query<ExerciseRow & { skill_id: string }, [string]>(`
    SELECT e.* FROM exercises e JOIN skills s ON s.id=e.skill_id JOIN units u ON u.id=s.unit_id
    WHERE ${skill ? "s.id" : "u.subject_id"} = ?
    ORDER BY u.position,u.created_at,u.id,s.position,s.created_at,s.id,e.tier,e.position,e.created_at,e.id`).iterate(id);
  const exercises: ExercisePage["exercises"] = [];
  let total = 0;
  for (const row of rows) {
    if (filter.tier && TIERS[row.tier] !== filter.tier) continue;
    if (filter.type && row.type !== filter.type) continue;
    if (group !== undefined && row.group_key?.toLowerCase() !== group) continue;
    // Count matches outside the requested page without parsing answer JSON when possible.
    const onPage = total >= offset && exercises.length < limit;
    if (!onPage && concept === undefined && !text) {
      total++;
      continue;
    }
    const ex = toExercise(row);
    if (concept !== undefined && !ex.concepts.some(tag => tag.toLowerCase() === concept)) continue;
    if (text && !containsText(ex, text)) continue;
    total++;
    if (onPage) exercises.push({ ...(filter.detail === "brief" ? briefOf(ex) : ex), skillId: row.skill_id });
  }
  return { total, offset, nextOffset: limit && offset + limit < total ? offset + limit : null, exercises };
}

function batch(input: unknown, name: string) {
  const items = list(input, name);
  if (!items.length || items.length > MAX_EXERCISES_PER_SKILL) throw new Error(name + " must contain 1 to 400 items");
  return items;
}

function targets(userId: string, values: unknown[]) {
  const ids = values.map(id => {
    if (typeof id !== "string" || !id) throw new Error("Exercise id is required");
    return id;
  });
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate exercise id");
  const states = libraryStates(getLibrary(userId));
  const query = db.query<ExerciseRow & { skill_id: string; subject_id: string }, [string, string]>(`
    SELECT e.*,u.subject_id FROM exercises e JOIN skills s ON e.skill_id=s.id
    JOIN units u ON u.id=s.unit_id JOIN subjects b ON b.id=u.subject_id WHERE e.id=? AND b.user_id=?`);
  const missing: string[] = [];
  const rows = ids.flatMap(id => {
    const row = query.get(id, userId);
    const state = row && states.get(row.subject_id);
    if (row && state && state !== "trashed") return [row];
    missing.push(id);
    return [];
  });
  if (missing.length) throw new AgentError("Exercises not found", 404, "NOT_FOUND", { ids: missing });
  return { rows, skillIds: [...new Set(rows.map(r => r.skill_id))], subjectIds: [...new Set(rows.map(r => r.subject_id))] };
}

export function patchExercises(userId: string, patches: unknown): ExerciseWrite {
  const items = batch(patches, "exercises").map((v, i) => record(v, `exercises[${i}]`));
  const { rows, ...scope } = targets(userId, items.map(p => p.id));
  const edits = rows.map((row, i) => {
    const patch = items[i]!;
    const old = toExercise(row);
    const { id, tier, prompt, explanation, concepts, group } = old;
    const type = patch.type === undefined ? old.type : patch.type;
    const valid = EXERCISE_TYPES.find(t => t === type);
    if (!valid) throw new Error("Invalid exercise type");
    const allowed = ["id", "tier", "prompt", "explanation", "concepts", "group", "type", ...answerFields[valid]];
    for (const key of Object.keys(patch)) if (!allowed.includes(key)) throw new Error(`Invalid field ${key} for ${valid}`);
    const base = type === old.type ? old : { tier, prompt, explanation, concepts, group };
    return { id, exercise: parseExercise({ ...base, ...patch }, `exercises[${i}]`) };
  });
  for (const { id, exercise } of edits) updateExercise(id, exercise, {});
  return { ...scope, exercises: edits.map(({ id, exercise }) => exerciseBrief(id, exercise)) };
}

export function exerciseBrief(id: string, exercise: ExportExercise) {
  return briefOf({ ...exercise, id, tier: exercise.tier ?? "easy", concepts: exercise.concepts ?? [] });
}

export function addExercises(userId: string, skillId: string, exercises: unknown): ExerciseWrite {
  const { subjectId } = ownedGraphSkill(userId, skillId);
  if (subjectState(userId, subjectId) === "trashed") throw new Error("Skill not found");
  const items = batch(exercises, "exercises");
  const { count, next } = db.query<{ count: number; next: number }, [string]>(
    "SELECT COUNT(*) AS count, COALESCE(MAX(position),-1)+1 AS next FROM exercises WHERE skill_id=?").get(skillId)!;
  if (count + items.length > MAX_EXERCISES_PER_SKILL) throw new AgentError("At most 400 exercises per skill", 400, "LIMIT");
  const parsed = items.map((item, i) => {
    const where = `exercises[${i}]`;
    if ("id" in record(item, where)) throw new Error(where + " cannot include id, use patchExercises");
    return parseExercise(item, where);
  });
  return { skillIds: [skillId], subjectIds: [subjectId],
    exercises: parsed.map((ex, i) => exerciseBrief(insertExercise(skillId, ex, next + i), ex)) };
}

export function deleteExercises(userId: string, ids: unknown): ExerciseWrite {
  const { rows, ...scope } = targets(userId, batch(ids, "ids"));
  for (const row of rows) db.run("DELETE FROM exercises WHERE id=?", [row.id]);
  return { ...scope, exercises: rows.map(row => briefOf(toExercise(row))) };
}
