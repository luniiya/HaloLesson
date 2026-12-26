import type { LintReport, LintRule, LintWarning } from "@halolesson/shared";
import { db } from "./db";
import { exercisesOf, type StoredExercise } from "./exerciseStore";
import { contentJson, correctAnswerText, normalize } from "./exercises";
import { subjectState } from "./library";
import { ownedGraphSkill } from "./skillGraph";

interface Skill { id: string; title: string; sessionSize: number }
type Question = StoredExercise;

function warning(skill: Skill | null, rule: LintRule, message: string, ids: string[]): LintWarning {
  return {
    skillId: skill?.id ?? null, skillTitle: skill?.title ?? null, rule, message,
    severity: rule === "duplicate_options" ? "problem" : "hint",
    count: ids.length, exerciseIds: ids.slice(0, 20),
  };
}

function bias(pool: Question[], matches: (q: Question) => boolean) {
  if (pool.length < 12) return;
  let mean = 0;
  let variance = 0;
  const ids = [];
  for (const q of pool) {
    const p = 1 / q.options!.length;
    mean += p;
    variance += p * (1 - p);
    if (matches(q)) ids.push(q.id);
  }
  const excess = ids.length - mean;
  const z = excess / Math.sqrt(variance);
  if (z >= 2.5 && excess >= pool.length * 0.15) return { ids, z, total: pool.length };
}

function statistics(skill: Skill | null, questions: Question[]) {
  const warnings: LintWarning[] = [];
  const choices = questions.filter(q => q.type === "multiple_choice");
  const longest = bias(choices, q => q.options!.every((option, i) =>
    i === q.correctIndex || option.length < q.options![q.correctIndex!]!.length));
  if (longest) warnings.push(warning(skill, "longest_answer",
    `The correct option is strictly longest in ${longest.ids.length} of ${longest.total} questions.`, longest.ids));

  let worst;
  const positions = new Set(choices.map(q => q.correctIndex!));
  for (const index of positions) {
    const result = bias(choices.filter(q => q.options!.length > index), q => q.correctIndex === index);
    if (result && (!worst || result.z > worst.z)) worst = { ...result, index };
  }
  if (worst) warnings.push(warning(skill, "answer_position",
    `Option ${worst.index + 1} is correct in ${worst.ids.length} of ${worst.total} questions and options are shown in the order written.`, worst.ids));
  return warnings;
}

function signature(q: Question) {
  const answer = correctAnswerText(q.type, q.prompt, contentJson(q));
  const text = normalize(`${q.prompt} ${answer}`.normalize("NFKC"));
  const math = text.match(/\p{N}+(?:[.,]\p{N}+)*|[\p{Sm}*/%^!&|~-]|\\[a-z]+/gu)?.join(" ") ?? "";
  const grams = new Set<string>();
  if (text.length >= 20) {
    for (let i = 0; i <= text.length - 3; i++) grams.add(text.slice(i, i + 3));
  }
  return { text, math, grams, id: q.id };
}

type Signature = ReturnType<typeof signature>;
function similarity(a: Signature, b: Signature) {
  if (a.math !== b.math) return 0;
  if (a.text === b.text) return 1;
  const x = a.grams, y = b.grams;
  if (!x.size || Math.min(x.size, y.size) < 0.85 * Math.max(x.size, y.size)) return 0;
  let common = 0;
  for (const gram of x) if (y.has(gram)) common++;
  return common / (x.size + y.size - common);
}

function similarPrompts(questions: Question[]) {
  const scores = new Map<string, number>();
  const prompts = questions.map(signature);
  for (const [i, a] of prompts.entries()) {
    for (let j = 0; j < i; j++) {
      const b = prompts[j]!;
      const score = similarity(a, b);
      if (score < 0.85) continue;
      for (const id of [a.id, b.id]) scores.set(id, Math.max(scores.get(id) ?? 0, score));
    }
  }
  return [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)!);
}

function checkSkill(skill: Skill, questions: Question[]) {
  const warnings = statistics(skill, questions);
  const options: string[] = [], rights: string[] = [];
  const groups = new Map<string, Question[]>();
  const duplicates = (labels: string[]) => new Set(labels.map(normalize)).size < labels.length;
  for (const q of questions) {
    if (q.options && duplicates(q.options)) options.push(q.id);
    if (q.pairs && duplicates(q.pairs.map(pair => pair[1]))) rights.push(q.id);
    if (q.group) {
      const key = `${q.tier}:${q.group}`;
      const members = groups.get(key) ?? [];
      members.push(q);
      groups.set(key, members);
    }
  }
  if (options.length) warnings.push(warning(skill, "duplicate_options",
    `Repeated options can cause incorrect grading in ${options.length} questions.`, options));
  if (rights.length) warnings.push(warning(skill, "duplicate_match_right",
    `Repeated right labels may look ambiguous in ${rights.length} matching exercises even though either is accepted.`, rights));
  const similar = similarPrompts(questions);
  if (similar.length) warnings.push(warning(skill, "similar_prompts",
    `Found ${similar.length} exercises with identical or nearly identical prompts and answers.`, similar));
  for (const members of groups.values()) {
    if (members.length > skill.sessionSize) warnings.push(warning(skill, "large_group",
      `Group “${members[0]!.group}” has ${members.length} exercises in ${members[0]!.tier}, exceeding the session size of ${skill.sessionSize}.`,
      members.map(q => q.id)));
  }
  return warnings;
}

function report(userId: string, subjectId: string, skillId?: string): LintReport {
  const state = subjectState(userId, subjectId);
  if (!state || state === "trashed") throw new Error(skillId ? "Skill not found" : "Subject not found");
  const skills = db.query<Skill, [string, string | null, string | null]>(`
    SELECT s.id, s.title, s.session_size AS sessionSize FROM skills s JOIN units u ON u.id = s.unit_id
    WHERE u.subject_id = ? AND (? IS NULL OR s.id = ?) ORDER BY u.position, s.position
  `).all(subjectId, skillId ?? null, skillId ?? null);
  const warnings: LintWarning[] = [];
  const questions = skills.flatMap(skill => {
    const items = exercisesOf(skill.id);
    warnings.push(...checkSkill(skill, items));
    return items;
  });
  if (!skillId) warnings.push(...statistics(null, questions));
  return { checked: questions.length, warnings };
}

export function lintSkill(userId: string, skillId: string): LintReport {
  return report(userId, ownedGraphSkill(userId, skillId).subjectId, skillId);
}

export function lintSubject(userId: string, subjectId: string): LintReport {
  return report(userId, subjectId);
}
