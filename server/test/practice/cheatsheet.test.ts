import { describe, expect, test } from "bun:test";
import { cheatsheetUsesFor } from "@halolesson/shared";
import { commit, readSubject } from "../../src/agent/ops";
import { buildExport, importSubjects, parseImport } from "../../src/dataExport";
import { answerSession, openCheatsheet, startSession } from "../../src/practice";
import { updateSkill } from "../../src/skillGraph";
import { getSubject } from "../../src/subjects";
import { makeUser } from "../helpers";

const run = (userId: string, command: Record<string, unknown>) => commit(userId, { command }).result as Record<string, unknown>;
const mc = (prompt: string) => ({ type: "multiple_choice", tier: "easy", concepts: [], prompt, options: ["a", "b"], correctIndex: 1, explanation: "" });

function skill(settings: Record<string, unknown> = {}, questions = 6) {
  const user = makeUser();
  const subjectId = run(user.id, { op: "putSubject", subject: { name: "Calculus" } }).id as string;
  const unitId = run(user.id, { op: "putUnit", unit: { subjectId, title: "Rules" } }).id as string;
  const skillId = run(user.id, { op: "putSkill", skill: { unitId, title: "Quotient rule", exercises: Array.from({ length: questions }, (_, index) => mc(`q${index}`)), ...settings } }).id as string;
  return { user, subjectId, skillId };
}

const answer = (userId: string, sessionId: string, exerciseId: string, right = true) => answerSession(userId, sessionId, exerciseId, right ? 1 : 0).session;

describe("cheatsheet", () => {
  test("a new skill has none, and a session on it offers none", () => {
    const { user, skillId, subjectId } = skill();
    const found = getSubject(user.id, subjectId).units[0]!.skills[0]!;
    expect(found.cheatsheet).toBe("");
    expect(found.cheatsheetUses).toBeNull();
    const session = startSession(user.id, skillId);
    expect(session.cheatsheetUses).toBe(0);
    expect(() => openCheatsheet(user.id, session.id)).toThrow("no cheatsheet");
  });

  test("the default allowance is one opening per 3 questions, rounded up", () => {
    expect(cheatsheetUsesFor(10, null)).toBe(4);
    expect(cheatsheetUsesFor(9, null)).toBe(3);
    expect(cheatsheetUsesFor(10, 0)).toBe(0);
    const { user, skillId } = skill({ cheatsheet: "# Rule", sessionSize: 7 });
    const session = startSession(user.id, skillId);
    expect([session.cheatsheetUses, session.cheatsheetLeft]).toEqual([3, 3]);
  });

  test("opening costs one use per question; reopening the same question is free", () => {
    const { user, skillId } = skill({ cheatsheet: "$(u/v)'$", cheatsheetUses: 2 });
    let session = startSession(user.id, skillId);
    expect(openCheatsheet(user.id, session.id)).toEqual({ cheatsheet: "$(u/v)'$", cheatsheetLeft: 1 });
    expect(openCheatsheet(user.id, session.id).cheatsheetLeft).toBe(1);
    session = answer(user.id, session.id, session.queue[0]!.id);
    expect(openCheatsheet(user.id, session.id).cheatsheetLeft).toBe(0);
    expect(openCheatsheet(user.id, session.id).cheatsheetLeft).toBe(0);
    session = answer(user.id, session.id, session.queue[0]!.id);
    expect(() => openCheatsheet(user.id, session.id)).toThrow("No cheatsheet openings left");
  });

  test("a wrong answer sends the question round again and it costs again", () => {
    const { user, skillId } = skill({ cheatsheet: "x", cheatsheetUses: 5 }, 1);
    let session = startSession(user.id, skillId);
    openCheatsheet(user.id, session.id);
    session = answer(user.id, session.id, session.queue[0]!.id, false);
    expect(openCheatsheet(user.id, session.id).cheatsheetLeft).toBe(3);
  });

  test("the allowance is fixed at the start, and another user's session is off limits", () => {
    const { user, skillId } = skill({ cheatsheet: "x", cheatsheetUses: 1 });
    const session = startSession(user.id, skillId);
    updateSkill(user.id, skillId, { cheatsheetUses: 9 });
    expect(openCheatsheet(user.id, session.id).cheatsheetLeft).toBe(0);
    expect(() => openCheatsheet(makeUser().id, session.id)).toThrow("Session not found");
  });

  test("the agent writes, reads and clears it, and bad values are rejected", () => {
    const { user, skillId, subjectId } = skill();
    const read = () => readSubject(user.id, subjectId).units[0]!.skills[0]!;
    run(user.id, { op: "putSkill", skill: { id: skillId, cheatsheet: "## Quotient", cheatsheetUses: 2 } });
    expect([read().cheatsheet, read().cheatsheetUses]).toEqual(["## Quotient", 2]);
    run(user.id, { op: "putSkill", skill: { id: skillId, cheatsheetUses: null } });
    expect([read().cheatsheet, read().cheatsheetUses]).toEqual(["## Quotient", null]);
    expect(() => run(user.id, { op: "putSkill", skill: { id: skillId, cheatsheetUses: -1 } })).toThrow();
    expect(() => run(user.id, { op: "putSkill", skill: { id: skillId, cheatsheet: "x".repeat(20_001) } })).toThrow();
    run(user.id, { op: "putSkill", skill: { id: skillId, cheatsheet: "" } });
    expect(read().cheatsheet).toBe("");
  });

  test("the agent edits it in place: append, replace exact text, delete", () => {
    const { user, skillId, subjectId } = skill();
    const edit = (fields: Record<string, unknown>) => run(user.id, { op: "editCheatsheet", skillId, ...fields });
    const read = () => readSubject(user.id, subjectId).units[0]!.skills[0]!.cheatsheet;
    expect(edit({ append: "## Quotient\n$(u/v)'$" })).toMatchObject({ id: skillId });
    expect(read()).toBe("## Quotient\n$(u/v)'$");
    edit({ append: "## Chain rule\n$f(g(x))'$" });
    expect(read()).toBe("## Quotient\n$(u/v)'$\n\n## Chain rule\n$f(g(x))'$");
    expect(edit({ find: "## Chain rule", replace: "## Chain" })).toMatchObject({ replaced: 1 });
    expect(read()).toContain("## Chain\n");
    edit({ find: "\n\n## Chain\n$f(g(x))'$", replace: "" });
    expect(read()).toBe("## Quotient\n$(u/v)'$");
  });

  test("a find that matches nothing or several places is refused, and nothing changes", () => {
    const { user, skillId, subjectId } = skill({ cheatsheet: "a b a" });
    const edit = (fields: Record<string, unknown>) => run(user.id, { op: "editCheatsheet", skillId, ...fields });
    const read = () => readSubject(user.id, subjectId).units[0]!.skills[0]!.cheatsheet;
    expect(() => edit({ find: "zzz", replace: "x" })).toThrow("not found");
    expect(() => edit({ find: "a", replace: "x" })).toThrow("2 places");
    expect(() => edit({ append: "x", find: "a", replace: "y" })).toThrow("either append");
    expect(() => edit({})).toThrow("either append");
    expect(() => edit({ find: "a" })).toThrow("replace");
    expect(read()).toBe("a b a");
    expect(edit({ find: "a", replace: "x", replaceAll: true })).toMatchObject({ replaced: 2 });
    expect(read()).toBe("x b x");
    expect(() => edit({ append: "y".repeat(20_001) })).toThrow();
    expect(() => run(makeUser().id, { op: "editCheatsheet", skillId, append: "x" })).toThrow();
  });

  test("the user edits it from the skill settings", () => {
    const { user, skillId, subjectId } = skill();
    updateSkill(user.id, skillId, { cheatsheet: "mine", cheatsheetUses: 0 });
    const found = getSubject(user.id, subjectId).units[0]!.skills[0]!;
    expect([found.cheatsheet, found.cheatsheetUses]).toEqual(["mine", 0]);
    expect(startSession(user.id, skillId).cheatsheetUses).toBe(0);
  });

  test("it survives export and import, and a shared copy without one keeps yours", () => {
    const { user, subjectId, skillId } = skill({ cheatsheet: "# Notes", cheatsheetUses: 1 });
    const file = buildExport(user.id, subjectId);
    const other = makeUser();
    const imported = importSubjects(other.id, parseImport(file).subjects).subjects[0]!;
    const copy = getSubject(other.id, imported.id).units[0]!.skills[0]!;
    expect([copy.cheatsheet, copy.cheatsheetUses]).toEqual(["# Notes", 1]);

    const bare = parseImport(buildExport(user.id, subjectId));
    for (const skillFile of bare.subjects[0]!.units[0]!.skills) { delete skillFile.cheatsheet; delete skillFile.cheatsheetUses; }
    importSubjects(user.id, bare.subjects, [], { choices: ["update"] });
    const kept = getSubject(user.id, subjectId).units[0]!.skills.find((entry) => entry.id === skillId)!;
    expect([kept.cheatsheet, kept.cheatsheetUses]).toEqual(["# Notes", null]);
  });
});
