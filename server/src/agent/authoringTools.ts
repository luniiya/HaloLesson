import { BLANK, EXERCISE_TYPES, MAX_CONCEPTS, MAX_GROUP_LENGTH, TIERS } from "@halolesson/shared";
import { createTransfer } from "../transfers";
import { readExercises, readLint, readSkill } from "./ops";
import type { AgentAuth } from "./tokens";

export const exerciseSchema = {
  type: "object",
  properties: {
    id: { type: "string", description: "Existing exercise id to update in place; omit to create" },
    tier: { type: "string", enum: [...TIERS], description: "Which tier's pool it belongs to (default easy). Each tier needs its own exercises" },
    group: { type: ["string", "null"], maxLength: MAX_GROUP_LENGTH, description: "Same skill and tier: serve together in list order. Wrong answers return alone. null clears" },
    concepts: { type: "array", items: { type: "string" }, description: `Up to ${MAX_CONCEPTS} short tags for what it tests ("chain rule", "sign error"). Reuse the same tags across exercises: wrong answers count against them` },
    type: { type: "string", enum: [...EXERCISE_TYPES] },
    prompt: { type: "string", description: "Markdown: math in LaTeX between $...$ (inline) or $$...$$ (display), `inline code`, and fenced code blocks with a language (```python) for syntax highlighting. Options, answers and explanation render math and inline code too; the explanation also takes code blocks. fill_blanks prompts: inline only" },
    options: { type: "array", items: { type: "string" }, description: "multiple_choice: 2 or more options" },
    correctIndex: { type: "integer", description: "multiple_choice: index of the right option" },
    answers: { type: "array", items: { type: "string" }, description: "free_text: every accepted answer (case and spacing ignored)" },
    items: { type: "array", items: { type: "string" }, description: "order: 2 or more items in the right order; the learner sees them shuffled" },
    pairs: { type: "array", items: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2 }, description: "match: 2 or more [left, right] pairs, left items all different; the right column is shuffled" },
    blanks: { type: "array", items: { type: "array", items: { type: "string" } }, description: `fill_blanks: for each ${BLANK} in the prompt, in order, every accepted answer` },
    explanation: { type: "string", description: "Why the answer is right; shown after answering. Markdown like the prompt" },
  },
  required: ["type", "prompt"],
};

export const writeOptions = {
  dryRun: { type: "boolean", description: "Preview without saving. Created ids are placeholders" },
  requestId: { type: "string", description: "Fresh UUID per command. Resend the same one to retry safely" },
  expectedRevision: { type: "integer", description: "Revision from your last read; rejects the write if the library changed since" },
};

type Args = Record<string, unknown>;
const string = { type: "string" };
const scope = { skillId: string, subjectId: string };
const { id, ...newFields } = exerciseSchema.properties;
const filters = {
  tier: newFields.tier, type: newFields.type, concept: string, group: string, text: string,
  detail: { type: "string", enum: ["brief", "full"] },
  limit: { type: "integer", minimum: 0, maximum: 200, default: 50 }, offset: { type: "integer", minimum: 0 },
};
const array = (items: Args) => ({ type: "array", items, minItems: 1, maxItems: 400 });

function transfer(kind: "import" | "export") {
  return (auth: AgentAuth, args: Args, origin: string) =>
    createTransfer({ userId: auth.user.id, tokenId: auth.tokenId }, origin, { ...args, kind });
}

export const authoringTools = [
  {
    name: "hl_get_skill",
    description: "Read a skill, links, cheatsheet, author notes and filtered exercises. limit 0 skips exercises.",
    inputSchema: { type: "object", properties: { skillId: string, ...filters }, required: ["skillId"] },
    run: (auth: AgentAuth, args: Args) => readSkill(auth.user.id, String(args.skillId ?? ""), args),
  },
  {
    name: "hl_find_exercises",
    description: "Search one skill or subject. Concept and group match whole tags, text searches prompt, explanation, concepts and answers. Follow nextOffset until null.",
    inputSchema: { type: "object", properties: { ...scope, ...filters } },
    run: (auth: AgentAuth, args: Args) => readExercises(auth.user.id, args),
  },
  {
    name: "hl_lint",
    description: "Check one subject or skill for answer bias, duplicates, similar prompts and oversized groups.",
    inputSchema: { type: "object", properties: scope },
    run: (auth: AgentAuth, args: Args) => readLint(auth.user.id, args),
  },
  {
    name: "hl_patch_exercises",
    description: "Edit by id across skills atomically, keeping history. Omitted fields stay. Lists replace whole lists. Check correctIndex when changing options. Type changes require all new answer fields.",
    inputSchema: { type: "object", properties: { ...writeOptions, exercises: array({ ...exerciseSchema, required: ["id"], additionalProperties: false }) }, required: ["exercises"] },
    command: (args: Args) => ({ op: "patchExercises", exercises: args.exercises }),
  },
  {
    name: "hl_add_exercises",
    description: "Append new exercises without ids. At most 400 total per skill.",
    inputSchema: { type: "object", properties: { ...writeOptions, skillId: string, exercises: array({ ...exerciseSchema, properties: newFields }) }, required: ["skillId", "exercises"] },
    command: (args: Args) => ({ op: "addExercises", skillId: args.skillId, exercises: args.exercises }),
  },
  {
    name: "hl_delete_exercises",
    description: "Permanently delete exercises and their attempts by id. Only when asked.",
    inputSchema: { type: "object", properties: { ...writeOptions, ids: array(string) }, required: ["ids"] },
    command: (args: Args) => ({ op: "deleteExercises", ids: args.ids }),
  },
  {
    name: "hl_create_upload_link",
    description: "Create a one-time PUT URL for JSON or .halolesson (10 MB). Use uploadId with hl_preview_import and hl_import. Private link expires in 15 minutes.",
    inputSchema: { type: "object", properties: {} },
    run: transfer("import"),
  },
  {
    name: "hl_create_download_link",
    description: "Create a private one-time GET URL for a subject or the full backup. Expires in 15 minutes.",
    inputSchema: { type: "object", properties: { subjectId: string, format: { type: "string", enum: ["json", "halolesson"] } } },
    run: transfer("export"),
  },
];
