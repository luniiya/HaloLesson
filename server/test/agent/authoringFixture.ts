import { commit } from "../../src/agent/ops";
import { makeUser } from "../helpers";

export const question = { type: "free_text", prompt: "Prompt", answers: ["Value"], explanation: "Explanation", concepts: ["Tag"], group: "Scene" };

export function authoringFixture(exercises: unknown[] = [question]) {
  const { id: userId } = makeUser();
  const write = (command: Record<string, unknown>) => commit(userId, { command }).result;
  const subjectId = write({ op: "putSubject", subject: { name: "Subject" } }).id as string;
  const unitId = write({ op: "putUnit", unit: { subjectId, title: "Unit" } }).id as string;
  const skill = write({ op: "putSkill", skill: { unitId, title: "Skill", exercises } });
  return { userId, write, subjectId, unitId, skillId: skill.id as string, ids: skill.exerciseIds as string[] };
}
