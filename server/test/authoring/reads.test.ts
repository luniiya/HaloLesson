import { expect, test } from "bun:test";
import { readExercises, readSkill, readSubject } from "../../src/agent/ops";
import { authoringFixture, question } from "../agent/authoringFixture";

test("outline hides bodies, one skill supports metadata only", () => {
  const { userId, subjectId, skillId, write } = authoringFixture();
  write({ op: "putSkill", skill: { id: skillId, cheatsheet: "Sheet", authorNotes: { expert: "Secret" } } });
  const outline = readSubject(userId, subjectId, { view: "outline" });
  expect(JSON.stringify(outline)).not.toMatch(/Prompt|Sheet|Secret|"exercises"/);
  expect(outline.units[0]!.skills[0]).toMatchObject({ tierCounts: { easy: 1, hard: 0 }, authorNotes: ["expert"], cheatsheetLength: 5 });
  expect(readSkill(userId, skillId, { limit: "0" })).toMatchObject({
    skill: { subjectId, cheatsheet: "Sheet", authorNotes: { expert: "Secret" } }, total: 1, exercises: [], nextOffset: null,
  });
});

test("filter combinations, brief results and string paging", () => {
  const { userId, subjectId, skillId, ids } = authoringFixture(Array.from({ length: 7 }, (_, i) => ({ ...question, prompt: "Question " + i })));
  const find = (input: Record<string, unknown>) => readExercises(userId, { subjectId, ...input });
  const seen: string[] = [];
  let offset: number | null = 0;
  do {
    const page = find({ tier: "easy", type: "free_text", concept: "TAG", group: "scene", text: "ALU", detail: "brief", offset: String(offset), limit: "2" });
    expect(page.total).toBe(7);
    expect(page.exercises[0]).not.toHaveProperty("answers");
    seen.push(...page.exercises.map(ex => ex.id));
    offset = page.nextOffset;
  } while (offset !== null && seen.length < 10);
  expect(seen).toEqual(ids);
  for (const filter of [{ tier: "expert" }, { concept: "Ta" }, { group: "sc" }, { type: "match" }]) expect(find(filter).total).toBe(0);
  for (const filter of [{ skillId }, { limit: 201 }, { offset: "-1" }, { type: "bad" }, { tier: "bad" }]) expect(() => find(filter)).toThrow();
});
