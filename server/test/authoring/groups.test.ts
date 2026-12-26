import { expect, test } from "bun:test";
import { buildExport, importSubjects, parseImport, previewImport } from "../../src/dataExport";
import { readUpload, toHalolesson } from "../../src/halolessonFile";
import { copySharedSubject, createShareLink } from "../../src/shares";
import { makeUser } from "../helpers";
import { pickExercises } from "../../src/recommender";
import { choice, lesson } from "../practice/lesson";

const scene = (prompt: string, tier = "easy") => ({ ...choice(prompt), tier, group: "scene" });

test("interleaved scene members stay together in position order within one tier", () => {
  const { userId, skillId, ids } = lesson([scene("1"), choice("a"), scene("2"), choice("b"), scene("3", "medium")]);
  for (let seed = 1; seed <= 50; seed++) {
    let n = seed;
    const picked = pickExercises(userId, skillId, 0, 4, () => (n = n * 16807 % 2147483647) / 2147483647);
    expect(picked).toHaveLength(4);
    expect(picked.indexOf(ids[2]!)).toBe(picked.indexOf(ids[0]!) + 1);
    expect(picked).not.toContain(ids[4]);
  }
  expect(pickExercises(userId, skillId, 1, 1)).toEqual([ids[4]]);
});

test("skip a scene that doesn't fit unless it ranks first", () => {
  const { userId, skillId, ids } = lesson([choice("a"), scene("1"), scene("2"), choice("b")]);
  expect(pickExercises(userId, skillId, 0, 2, () => 0)).toEqual([ids[3], ids[0]]);
  const noise = [0, 0.9, 0];
  expect(pickExercises(userId, skillId, 0, 1, () => noise.shift()!)).toEqual([ids[1], ids[2]]);
});

test("ungrouped selection retains the original noise and shuffle sequence", () => {
  const { userId, skillId, ids } = lesson(["a", "b", "c", "d"].map(p => choice(p)));
  const noise = [0.2, 0.8, 0.1, 0.4, 0, 0.8];
  expect(pickExercises(userId, skillId, 0, 3, () => noise.shift()!)).toEqual([ids[0], ids[3], ids[1]]);
  expect(noise).toHaveLength(0);
});

const notes = { skill: "private", hard: "draft" };
const first = (userId: string) => buildExport(userId).subjects[0]!.units[0]!.skills[0]!;

test("JSON and zip backups preserve notes and groups, shares carry only groups", () => {
  const { userId, subjectId } = lesson([{ ...choice("a"), group: "dialogue" }], { authorNotes: notes });
  for (const file of [buildExport(userId), buildExport(userId, subjectId)]) {
    for (const raw of [JSON.parse(JSON.stringify(file)), readUpload(toHalolesson(file))]) {
      const copy = makeUser().id;
      importSubjects(copy, parseImport(raw).subjects);
      expect(first(copy).authorNotes).toEqual(file.kind === "backup" ? notes : undefined);
      expect(first(copy).exercises[0]!.group).toBe("dialogue");
    }
  }
  const viewer = makeUser().id;
  copySharedSubject(viewer, createShareLink(userId, subjectId).token);
  expect(first(viewer).authorNotes).toBeUndefined();
  expect(first(viewer).exercises[0]!.group).toBe("dialogue");
});

test("update keeps missing or malformed notes and counts deletions across moved skills", () => {
  const { userId, subjectId } = lesson([choice("a"), choice("b")], { authorNotes: notes }, [{ title: "Removed", exercises: [choice("c")] }]);
  const file = buildExport(userId, subjectId);
  const subject = file.subjects[0]!;
  const skill = subject.units[0]!.skills[0]!;
  skill.exercises.pop();
  skill.exercises[0]!.group = "new";
  subject.units = [{ title: "New", description: "", skills: [skill] }];
  const parsed = parseImport(file);
  expect(previewImport(userId, parsed).items[0]!.match?.removes).toEqual({ units: 1, skills: 1, exercises: 2 });
  importSubjects(userId, parsed.subjects, [], { choices: ["update"] });
  expect(first(userId)).toMatchObject({ authorNotes: notes, exercises: [{ group: "new" }] });
  const updated = buildExport(userId, subjectId);
  expect(previewImport(userId, parseImport(updated)).items[0]!.match?.removes).toEqual({ units: 0, skills: 0, exercises: 0 });
  Object.assign(updated.subjects[0]!.units[0]!.skills[0]!, { authorNotes: { invalid: 42 } });
  importSubjects(userId, parseImport(updated).subjects, [], { choices: ["update"] });
  expect(first(userId).authorNotes).toEqual(notes);
});
