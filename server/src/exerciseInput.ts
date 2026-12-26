import { BLANK, EXERCISE_TYPES, isTier, MAX_CONCEPT_LENGTH, MAX_CONCEPTS, MAX_GROUP_LENGTH, TIERS, type ExportExercise } from "@halolesson/shared";

export function record(value: unknown, where: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${where} must be an object`);
  return value as Record<string, unknown>;
}

export function list(value: unknown, where: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${where} must be a list`);
  return value;
}

export function text(value: unknown, where: string, max: number, required = false): string {
  const result = typeof value === "string" ? value.trim() : "";
  if (required && !result) throw new Error(`${where} is required`);
  if (result.length > max) throw new Error(`${where} must be ${max} characters or fewer`);
  return result;
}

function strings(value: unknown, where: string): string[] {
  return list(value, where).map((item, index) => text(item, `${where} ${index + 1}`, 500, true));
}

function parseConcepts(value: unknown, where: string): string[] {
  if (value === undefined || value === null) return [];
  const concepts = strings(value, `${where} concept`).map((concept) => {
    if (concept.length > MAX_CONCEPT_LENGTH) throw new Error(`${where} concepts must be ${MAX_CONCEPT_LENGTH} characters or fewer`);
    return concept;
  });
  const unique = [...new Map(concepts.map((concept) => [concept.toLocaleLowerCase(), concept])).values()];
  if (unique.length > MAX_CONCEPTS) throw new Error(`${where} can list at most ${MAX_CONCEPTS} concepts`);
  return unique;
}

export function parseGroup(value: unknown, where: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error(`${where} must be a string`);
  return text(value, where, MAX_GROUP_LENGTH) || null;
}

export function parseExercise(value: unknown, where: string): ExportExercise {
  const input = record(value, where);
  const prompt = text(input.prompt, `${where} prompt`, 2000, true);
  const explanation = text(input.explanation, `${where} explanation`, 2000);
  if (input.tier !== undefined && input.tier !== null && !isTier(input.tier)) throw new Error(`${where} tier must be one of ${TIERS.join(", ")}`);
  const group = parseGroup(input.group, `${where} group`);
  const shared = {
    tier: isTier(input.tier) ? input.tier : "easy" as const,
    concepts: parseConcepts(input.concepts, where),
    explanation,
    ...(group ? { group } : {}),
  };
  if (input.type === "multiple_choice") {
    const options = strings(input.options, `${where} option`);
    const correctIndex = input.correctIndex;
    if (options.length < 2) throw new Error(`${where} needs at least 2 options`);
    if (typeof correctIndex !== "number" || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      throw new Error(`${where} correctIndex must point to one of its options`);
    }
    return { ...shared, type: "multiple_choice", prompt, options, correctIndex };
  }
  if (input.type === "free_text") {
    const answers = strings(input.answers, `${where} answer`);
    if (answers.length === 0) throw new Error(`${where} needs at least one accepted answer`);
    return { ...shared, type: "free_text", prompt, answers };
  }
  if (input.type === "order") {
    const items = strings(input.items, `${where} item`);
    if (items.length < 2) throw new Error(`${where} needs at least 2 items to order`);
    return { ...shared, type: "order", prompt, items };
  }
  if (input.type === "match") {
    const pairs = list(input.pairs, `${where} pairs`).map((pair, index) => {
      const sides = strings(pair, `${where} pair ${index + 1} side`);
      if (sides.length !== 2) throw new Error(`${where} pair ${index + 1} must be [left, right]`);
      return sides as [string, string];
    });
    if (pairs.length < 2) throw new Error(`${where} needs at least 2 pairs to match`);
    if (new Set(pairs.map(([left]) => left.toLocaleLowerCase())).size !== pairs.length) throw new Error(`${where} left items must all differ`);
    return { ...shared, type: "match", prompt, pairs };
  }
  if (input.type === "fill_blanks") {
    const blanks = list(input.blanks, `${where} blanks`).map((answers, index) => {
      const accepted = strings(answers, `${where} blank ${index + 1} answer`);
      if (!accepted.length) throw new Error(`${where} blank ${index + 1} needs at least one accepted answer`);
      return accepted;
    });
    const gaps = prompt.split(BLANK).length - 1;
    if (!gaps) throw new Error(`${where} prompt needs at least one ${BLANK} blank`);
    if (gaps !== blanks.length) throw new Error(`${where} prompt has ${gaps} ${BLANK} blanks but ${blanks.length} lists of answers`);
    return { ...shared, type: "fill_blanks", prompt, blanks };
  }
  throw new Error(`${where} type must be one of ${EXERCISE_TYPES.join(", ")}`);
}
