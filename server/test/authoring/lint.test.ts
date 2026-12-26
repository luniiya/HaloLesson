import { expect, test } from "bun:test";
import { lintSkill, lintSubject } from "../../src/lint";
import { trashItem } from "../../src/library";
import { makeUser } from "../helpers";
import { choice, lesson } from "../practice/lesson";

function warnings(items: object[], sessionSize = 10) {
  const { userId, skillId } = lesson(items, { sessionSize });
  return lintSkill(userId, skillId).warnings;
}

test("433 of 635 longest options triggers subject bias with capped examples", () => {
  const items = Array.from({ length: 635 }, (_, i) => choice(String(i), i % 2, i < 433
    ? (i % 2 ? ["a", "bbb"] : ["aaa", "b"]) : ["a", "b"]));
  const { userId, subjectId } = lesson(items.slice(0, 320), {}, [{ title: "Next", exercises: items.slice(320) }]);
  const report = lintSubject(userId, subjectId);
  expect(report.checked).toBe(635);
  const overall = report.warnings.filter(w => !w.skillId);
  expect(overall).toHaveLength(1);
  expect(overall[0]).toMatchObject({ rule: "longest_answer", count: 433 });
  expect(overall[0]!.exerciseIds).toHaveLength(20);
});

test("position bias uses only eligible questions and can appear across small skills", () => {
  const items = Array.from({ length: 12 }, (_, i) => choice(String(i), 2, ["a", "b", "c"]));
  const { userId, subjectId } = lesson(items.slice(0, 6), {}, [{ title: "Next", exercises: items.slice(6) }]);
  expect(lintSubject(userId, subjectId).warnings).toMatchObject([{ rule: "answer_position", skillId: null, count: 12 }]);
  const balanced = Array.from({ length: 12 }, (_, i) => choice(String(i + 12), i % 2));
  expect(warnings(balanced)).toEqual([]);
  expect(warnings([...balanced, ...items.slice(1)])).toEqual([]);
  expect(warnings([...balanced, ...items])[0]!.message).toContain("12 of 12");
});

test("normalized duplicates, ambiguous matches and oversized groups are scoped to a tier", () => {
  const match = { type: "match", prompt: "pair", pairs: [["x", "A"], ["y", " a "]] };
  const grouped = (tier: string) => ({ ...choice(tier), group: "scene", tier });
  expect(warnings([grouped("easy"), grouped("hard"), { ...match, pairs: [["x", "A"], ["y", "B"]] }], 1)).toEqual([]);
  const result = warnings([grouped("easy"), { ...choice("dup", 0, ["A B", "a  b"]), group: "scene" }, match], 1);
  expect(result).toMatchObject([
    { rule: "duplicate_options", severity: "problem" }, { rule: "duplicate_match_right", severity: "hint" },
    { rule: "large_group", count: 2 },
  ]);
});

test("near matches use answers, digits and operators as well as normalized text", () => {
  const prompt = "For the following exercise please give the correct answer to this calculation";
  expect(warnings([choice("Ａ"), choice("a"), choice(prompt), choice(prompt + "?")])).toMatchObject([{ rule: "similar_prompts", count: 4 }]);
  expect(warnings(["3 + 4", "3 + 5", "3 - 4"].map(p => choice(`${prompt}: What is ${p}?`)))).toEqual([]);
  expect(warnings([choice("same"), choice("same", 1)])).toEqual([]);
});

test("lint rejects foreign and trashed subjects", () => {
  const { userId, skillId, subjectId } = lesson([]);
  expect(() => lintSkill(makeUser().id, skillId)).toThrow("not found");
  trashItem(userId, "subject", subjectId);
  expect(() => lintSkill(userId, skillId)).toThrow("not found");
  expect(() => lintSubject(userId, subjectId)).toThrow("not found");
});
