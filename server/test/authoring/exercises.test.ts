import { expect, test } from "bun:test";
import { commit, readLibrary, readExport } from "../../src/agent/ops";
import { db } from "../../src/db";
import { exercisesOf } from "../../src/exerciseStore";
import { answerSession, startSession } from "../../src/practice";
import { authoringFixture, question } from "../agent/authoringFixture";

test("cross-skill edits preserve history and reject invalid batches atomically", () => {
  const { userId, unitId, skillId, ids, write } = authoringFixture();
  const id = ids[0]!;
  const second = write({ op: "putSkill", skill: { unitId, title: "Other", exercises: [question] } });
  const other = (second.exerciseIds as string[])[0]!;
  answerSession(userId, startSession(userId, skillId).id, id, "Value");
  const attempts = () => db.query("SELECT * FROM attempts WHERE exercise_id=?").all(id);
  const history = attempts();
  expect(history).toHaveLength(1);
  const patch = (...exercises: unknown[]) => write({ op: "patchExercises", exercises });
  const before = exercisesOf(skillId)[0];
  const result = patch({ id, prompt: "Changed" }, { id: other, group: null, explanation: "", concepts: [] });
  expect(result.skills).toHaveLength(2);
  expect(exercisesOf(skillId)[0]).toEqual({ ...before, prompt: "Changed" });
  expect(exercisesOf(second.id as string)[0]).toMatchObject({ explanation: "", concepts: [] });
  expect(exercisesOf(second.id as string)[0]).not.toHaveProperty("group");
  for (const invalid of [{ options: [] }, { typo: true }, { answers: [] }, { type: "order" }]) {
    expect(() => patch({ id, prompt: "No" }, { id: other, ...invalid })).toThrow();
    expect(exercisesOf(skillId)[0]?.prompt).toBe("Changed");
  }
  expect(() => patch({ id }, { id })).toThrow("Duplicate");
  patch({ id, type: "order", items: ["1", "2"] });
  expect(exercisesOf(skillId)[0]).not.toHaveProperty("answers");
  expect(attempts()).toEqual(history);
  expect(() => write({ op: "putSkill", skill: { id: skillId, exercises: [] } })).toThrow(expect.objectContaining({
    code: "WOULD_DELETE", status: 409, extra: { wouldDeleteCount: 1, wouldDelete: [expect.objectContaining({ id, attempts: 1 })] },
  }));
  expect(attempts()).toEqual(history);
  expect(write({ op: "putSkill", replace: true, skill: { id: skillId, exercises: [] } }).deleted).toBe(1);
  expect(attempts()).toHaveLength(0);
});

test("unknown, foreign and trashed ids are reported together", () => {
  const { write, subjectId, ids } = authoringFixture();
  const foreign = authoringFixture().ids[0];
  write({ op: "deleteSubject", id: subjectId });
  const missing = ["unknown", foreign, ...ids];
  for (const command of [{ op: "deleteExercises", ids: missing }, { op: "patchExercises", exercises: missing.map(id => ({ id })) }]) {
    expect(() => write(command)).toThrow(expect.objectContaining({ status: 404, code: "NOT_FOUND", extra: { ids: missing } }));
  }
});

test("append, reorder, total limit and deletion briefs", () => {
  const { write, skillId, ids } = authoringFixture();
  const add = (...exercises: unknown[]) => write({ op: "addExercises", skillId, exercises });
  expect(() => add({ ...question, id: null })).toThrow("patchExercises");
  expect(() => add(...Array(400).fill(question))).toThrow("400");
  add({ ...question, prompt: "Second" });
  const exercises = exercisesOf(skillId);
  expect(exercises.map(ex => ex.prompt)).toEqual(["Prompt", "Second"]);
  const saved = write({ op: "putSkill", skill: { id: skillId, exercises: exercises.reverse() } });
  expect(saved.exerciseIds).toEqual(exercises.map(ex => ex.id));
  expect(saved.deleted).toBe(0);
  expect(write({ op: "deleteExercises", ids: saved.exerciseIds })).toMatchObject({
    exercises: [{ prompt: "Second" }, { id: ids[0], prompt: "Prompt" }],
    skills: [{ id: skillId, missingTiers: ["easy", "medium", "hard", "expert"] }],
  });
});

test("dry runs leave revision, data and request cache alone", () => {
  const { userId, skillId, subjectId, ids } = authoringFixture();
  const before = readLibrary(userId);
  const input = { command: { op: "deleteExercises", ids }, requestId: crypto.randomUUID() };
  expect(() => commit(userId, { ...input, dryRun: "true" })).toThrow("dryRun");
  expect(() => commit(userId, { ...input, dryRun: true, expectedRevision: -1 })).toThrow("revision");
  expect(commit(userId, { ...input, dryRun: true })).toMatchObject({ revision: before.revision, dryRun: true });
  commit(userId, { dryRun: true, command: { op: "importFile", file: readExport(userId, subjectId) } });
  expect(readLibrary(userId)).toEqual(before);
  expect(exercisesOf(skillId)).toHaveLength(1);
  expect(commit(userId, input).revision).toBe(before.revision + 1);
  expect(exercisesOf(skillId)).toHaveLength(0);
});

test("changing options keeps a valid index and rejects an out-of-range one", () => {
  const { write, skillId, ids } = authoringFixture([{ type: "multiple_choice", prompt: "Choose", options: ["a", "b", "c"], correctIndex: 2 }]);
  const patch = (options: string[]) => write({ op: "patchExercises", exercises: [{ id: ids[0], options }] });
  patch(["x", "y", "z"]);
  expect(() => patch(["x", "y"])).toThrow("correctIndex");
  expect(exercisesOf(skillId)[0]).toMatchObject({ correctIndex: 2, options: ["x", "y", "z"] });
});

test("writes cap lint warnings and return compact prompts", () => {
  const { write, skillId } = authoringFixture([]);
  const exercises = Array.from({ length: 22 }, (_, i) => ({
    ...question, prompt: "a".repeat(80) + i, group: String(Math.floor(i / 2)),
  }));
  const result = write({ op: "putSkill", skill: { id: skillId, sessionSize: 1, exercises } });
  expect(result.warningCount as number).toBeGreaterThan(10);
  expect(result.warnings).toHaveLength(10);
  expect((result.exercises as unknown[])[0]).toEqual({
    id: (result.exerciseIds as string[])[0], tier: "easy", type: question.type, prompt: "a".repeat(80), group: "0",
  });
});
