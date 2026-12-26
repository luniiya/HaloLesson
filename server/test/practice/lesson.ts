import { importSubjects, parseImport } from "../../src/dataExport";
import { exercisesOf } from "../../src/exerciseStore";
import { getSubject } from "../../src/subjects";
import { makeUser } from "../helpers";

export const choice = (prompt: string, correctIndex = 0, options = ["a", "b"]) =>
  ({ type: "multiple_choice", prompt, options, correctIndex });

export function lesson(exercises: object[], settings: object = {}, moreSkills: object[] = []) {
  const { id: userId } = makeUser();
  const file = parseImport({
    subject: { name: "Study" },
    units: [{ title: "Unit", skills: [{ title: "Skill", exercises, ...settings }, ...moreSkills] }],
  });
  const subjectId = importSubjects(userId, file.subjects).subjects[0]!.id;
  const skillId = getSubject(userId, subjectId).units[0]!.skills[0]!.id;
  return { userId, subjectId, skillId, ids: exercisesOf(skillId).map(q => q.id) };
}
