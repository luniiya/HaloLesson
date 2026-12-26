import { expect, test } from "bun:test";
import { readSkill, readSubject } from "../../src/agent/ops";
import { readAuthorNotes } from "../../src/authorNotes";
import { answerSession, openCheatsheet, startSession } from "../../src/practice";
import { skillInsight } from "../../src/recommender";
import { createShareLink, getSharedSubject } from "../../src/shares";
import { getSubject } from "../../src/subjects";
import { authoringFixture } from "../agent/authoringFixture";
import { makeUser } from "../helpers";

test("author notes merge and clear without leaking into learner responses", () => {
  const { userId, subjectId, skillId, ids, write } = authoringFixture();
  const notes = (authorNotes: unknown) => write({ op: "putSkill", skill: { id: skillId, cheatsheet: "Guide", authorNotes } });
  const marker = "HIDDEN-SPOILER";
  notes({ skill: marker, easy: "Draft" });
  notes({ easy: "", expert: "Plan" });
  const expected = { skill: marker, expert: "Plan" };
  expect(readAuthorNotes(userId, skillId)).toEqual(expected);
  expect(readSkill(userId, skillId).skill.authorNotes).toEqual(expected);
  expect(readSubject(userId, subjectId).units[0]!.skills[0]!.authorNotes).toEqual(expected);
  expect(() => notes({ wrong: "bad" })).toThrow("wrong");
  expect(() => readAuthorNotes(makeUser().id, skillId)).toThrow("not found");
  const session = startSession(userId, skillId);
  for (const result of [getSubject(userId, subjectId), session, openCheatsheet(userId, session.id),
    answerSession(userId, session.id, ids[0], "Value"), skillInsight(userId, skillId),
    getSharedSubject(makeUser().id, createShareLink(userId, subjectId).token)]) {
    expect(JSON.stringify(result)).not.toContain(marker);
  }
});
