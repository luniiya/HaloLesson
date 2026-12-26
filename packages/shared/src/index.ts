export const APP_VERSION = "0.0.1";
export const MIN_PASSWORD_LENGTH = 8;

const USERNAME_PATTERN = /^[a-zA-Z0-9_.\-]{3,32}$/;
export const USERNAME_HTML_PATTERN = "[a-zA-Z0-9_.\\-]+";

export function isValidUsername(username: string): boolean {
  return USERNAME_PATTERN.test(username);
}

// requireStrong=false only enforces non-empty, for servers that opted out via
// Settings.requireStrongPasswords. Shared so forms can check before submitting.
export function validatePassword(password: string, requireStrong = true): { valid: boolean; reason?: string } {
  if (!password) return { valid: false, reason: "Password is required" };
  if (!requireStrong) return { valid: true };
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { valid: false, reason: "Password must be at least 8 characters" };
  }
  const classes = [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(password));
  if (classes.length < 2) {
    return {
      valid: false,
      reason: "Password must include at least 2 of: uppercase, lowercase, numbers, symbols",
    };
  }
  return { valid: true };
}

export interface User {
  id: string;
  username: string;
  email: string | null;
  createdAt: string;
  avatar: string | null;
  isAdmin: boolean;
  usernameChangedAt: string | null;
  // Hex like "#7c5cff"; null means DEFAULT_ACCENT.
  accentColor: string | null;
  // Selected and active states (current page, chosen option); null means DEFAULT_SECONDARY.
  secondaryColor: string | null;
}

// The app's accent color drives buttons, highlights and the book artwork.
export const DEFAULT_ACCENT = "#7c5cff";
// Pink: pairs with the violet accent.
export const DEFAULT_SECONDARY = "#ec4f9a";
export const ACCENT_PRESETS = [
  { name: "Violet", color: "#7c5cff" },
  { name: "Ocean", color: "#1a9fe0" },
  { name: "Teal", color: "#12b5a5" },
  { name: "Pink", color: "#ec4f9a" },
  { name: "Coral", color: "#ff6b4a" },
  { name: "Green", color: "#58cc02" },
] as const;

export function isValidAccent(color: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(color);
}

// Self-service username changes are limited to once per this many days.
export const USERNAME_CHANGE_COOLDOWN_DAYS = 30;
// Avatars are stored inline as data URLs; the client resizes before upload.
export const MAX_AVATAR_LENGTH = 400_000;

// `id` is a client-safe identifier, never the session token itself.
export interface SessionSummary {
  id: string;
  createdAt: string;
  lastSeenAt: string | null;
  device: "mobile" | "desktop";
  label: string;
  current: boolean;
}

export interface AdminUserSummary extends User {
  subjectCount: number;
  skillCount: number;
  lastSeenAt: string | null;
}

export interface Settings {
  signupEnabled: boolean;
  requireStrongPasswords: boolean;
  requireEmail: boolean;
}

// Each preset: [main, dark edge, light highlight, default gradient end].
export const SUBJECT_COLOR_INFO = {
  green: ["#58cc02", "#46a302", "#89e219", "#1cb0f6"],
  lime: ["#a3d60c", "#82ab0a", "#c4ea4d", "#58cc02"],
  teal: ["#12b5a5", "#0e8f82", "#5fd8cb", "#1cb0f6"],
  cyan: ["#22c9e8", "#1a9fb8", "#76e0f3", "#7c5cff"],
  blue: ["#1cb0f6", "#1899d6", "#66d4ff", "#ce82ff"],
  indigo: ["#4f6cf5", "#3d54c4", "#8fa3fa", "#ce82ff"],
  purple: ["#ce82ff", "#a560d8", "#e2b0ff", "#ff4b4b"],
  magenta: ["#d946c8", "#ac37a0", "#eb8bdf", "#ff9600"],
  pink: ["#ff6fae", "#cc588b", "#ffa3cb", "#ce82ff"],
  red: ["#ff4b4b", "#cc3b3b", "#ff8585", "#ce82ff"],
  coral: ["#ff7a59", "#cc6247", "#ffa994", "#ffc800"],
  orange: ["#ff9600", "#cc7a00", "#ffbe45", "#ff4b4b"],
  yellow: ["#ffc800", "#cc9f00", "#ffdd57", "#ff9600"],
  brown: ["#a5703f", "#845a32", "#c99a6e", "#ff9600"],
  slate: ["#7a8a99", "#62707d", "#a9b6c2", "#1cb0f6"],
} as const satisfies Record<string, readonly [string, string, string, string]>;
export type SubjectColor = keyof typeof SUBJECT_COLOR_INFO;
export const SUBJECT_COLORS = Object.keys(SUBJECT_COLOR_INFO) as SubjectColor[];

// Names of the icons a subject can wear; the web app maps each to a glyph.
export const SUBJECT_ICONS = [
  "atom", "world", "math", "flask", "code", "palette", "book", "music", "language", "heart", "rocket", "bulb", "dna",
  "microscope", "virology", "ecology", "astronomy", "mechanical", "electricity", "electronics", "civil", "architecture", "data",
  "databases", "computer-science", "ai", "neuroscience", "statistics", "geology", "medicine", "pharmacy", "economics", "law",
  "history", "philosophy", "sociology", "education", "literature", "literacy", "japanese", "finance",
  "investing", "saving", "accounting", "business", "marketing", "public-speaking", "project", "politics",
  "security", "networking", "web", "mobile", "satellites", "weather", "hydrology", "solar", "magnetism",
  "signals", "geometry", "industry", "repair", "marine", "insects", "pets", "horse", "forestry", "gardening", "flowers",
  "needle-thread", "knitting", "fashion", "cooking", "baking", "coffee", "nutrition", "woodworking", "painting", "drawing", "photography",
  "film", "podcast", "singing", "guitar", "piano", "production", "theatre", "music-theory",
  "dance", "fitness", "running", "cycling", "swimming", "yoga", "martial-arts", "fencing", "archery", "football",
  "tennis", "snow", "competition", "chess", "gaming", "cards", "puzzles", "tabletop", "driving", "travel",
  "aviation", "sailing", "navigation", "camping", "meditation", "3d", "graphic-design", "typography", "crafts", "sustainability",
  "home", "writing",
] as const;
export type SubjectIcon = (typeof SUBJECT_ICONS)[number];

export function isSubjectIcon(value: unknown): value is SubjectIcon {
  return typeof value === "string" && (SUBJECT_ICONS as readonly string[]).includes(value);
}

// A tracker sits in the library like a subject but holds no skills: it tracks
// something the user learns outside haloLesson, through a self-rated level and notes.
export const SUBJECT_TYPES = ["subject", "tracker"] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export function isSubjectType(value: unknown): value is SubjectType {
  return typeof value === "string" && (SUBJECT_TYPES as readonly string[]).includes(value);
}

// The self-rated level, 0 to MAX_LEVEL. The label tells the user what each step means.
export const MAX_LEVEL = 10;
export const LEVEL_LABELS = [
  "Know nothing yet",
  "Total beginner",
  "Beginner",
  "Learning the basics",
  "Mid",
  "Okay",
  "Confident",
  "Very good",
  "Excellent",
  "Brilliant",
  "The best",
] as const;

export function isLevel(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_LEVEL;
}

export const MAX_NOTES_LENGTH = 20_000;

// Trashed subjects and folders are deleted for good this many days later.
// Nobody (user or agent) can empty the trash earlier.
export const TRASH_RETENTION_DAYS = 30;

export interface Subject {
  id: string;
  type: SubjectType;
  name: string;
  description: string;
  color: SubjectColor;
  gradientStart: string;
  gradientEnd: string;
  // null means the app picks a default icon from the subject's id.
  icon: SubjectIcon | null;
  // The folder holding this subject; null means the top level of the library.
  folderId: string | null;
  position: number;
  archivedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  unitCount: number;
  skillCount: number;
  // Skills practiced to at least one star, out of skillCount.
  completedCount: number;
  // Self-rated, 0 to MAX_LEVEL; null until the user rates themselves.
  level: number | null;
  notes: string;
  // Skills open one step at a time: a skill is locked until it is a start
  // skill or linked to a finished one (see skillLocks).
  unlockInOrder: boolean;
  // The tier a skill must clear to count as finished and open its links.
  unlockTier: Tier;
}

export interface Folder {
  id: string;
  parentId: string | null;
  name: string;
  // Hex like "#7c5cff".
  color: string;
  // null means the plain folder glyph.
  icon: SubjectIcon | null;
  position: number;
  archivedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// Every folder and subject the user still has, in any state. Siblings (the
// folders and subjects sharing a parent) are ordered by `position` together.
export interface Library {
  folders: Folder[];
  subjects: Subject[];
}

export type ItemKind = "subject" | "folder";
export type ItemState = "active" | "archived" | "trashed";

// An item is trashed or archived when it, or any folder above it, is. Trash wins.
// Keyed by id (ids are unique across folders and subjects).
export function libraryStates(library: Library): Map<string, ItemState> {
  const folders = new Map(library.folders.map((folder) => [folder.id, folder]));
  const own = (item: { archivedAt: string | null; deletedAt: string | null }): ItemState => (item.deletedAt ? "trashed" : item.archivedAt ? "archived" : "active");
  const rank: Record<ItemState, number> = { active: 0, archived: 1, trashed: 2 };
  const stateOf = (item: { archivedAt: string | null; deletedAt: string | null }, parentId: string | null): ItemState => {
    let state = own(item);
    for (let depth = 0, id = parentId; id && depth < 64; depth += 1) {
      const folder = folders.get(id);
      if (!folder) break;
      if (rank[own(folder)] > rank[state]) state = own(folder);
      id = folder.parentId;
    }
    return state;
  };
  const states = new Map<string, ItemState>();
  for (const folder of library.folders) states.set(folder.id, stateOf(folder, folder.parentId));
  for (const subject of library.subjects) states.set(subject.id, stateOf(subject, subject.folderId));
  return states;
}

// When a trashed item is purged: its deletedAt plus TRASH_RETENTION_DAYS.
export function purgeDate(deletedAt: string): string {
  return new Date(new Date(deletedAt).getTime() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export interface Unit {
  id: string;
  subjectId: string;
  title: string;
  description: string;
  position: number;
  createdAt: string;
}

export interface Skill {
  hasAuthorNotes: boolean;
  id: string;
  unitId: string;
  title: string;
  description: string;
  position: number;
  createdAt: string;
  // How many tiers are cleared, 0 to 4, in TIERS order (see isFinished).
  tiersCleared: number;
  // Gold, silver or copper once Expert is cleared; fades with time (see medalFor).
  medal: Medal | null;
  mastery: number;
  lastPracticedAt: string | null;
  // Skill settings: questions per session and hearts per session.
  sessionSize: number;
  hearts: number;
  // Markdown (with LaTeX math) the learner may open during practice. Empty
  // until the user asks for one: it is never written when a skill is created.
  cheatsheet: string;
  // Times per session the cheatsheet can be opened; null = the default for the
  // session size (see cheatsheetUsesFor).
  cheatsheetUses: number | null;
  // Exercises in each tier's pool, in TIERS order.
  tierCounts: number[];
  // Where the skill sits on the subject map, in map units (MAP_SPACING apart
  // for neighbours). Computed by the server; null only before the first layout.
  x: number | null;
  y: number | null;
  // Where learning begins. With no start skill marked, the first skill is the start.
  start: boolean;
  // Only ever true when the subject has unlockInOrder on.
  locked: boolean;
}

export interface SubjectDetail {
  subject: Subject;
  // Units are the map's regions: their skills cluster together.
  units: Array<Unit & { skills: Skill[] }>;
  // Links between skills, no direction. Each pair appears once.
  links: Array<[string, string]>;
  // Where the start flag sits on the map (null while there are no skills). It
  // links to the start skills (skill.start), or to the first skill when none is marked.
  start: { x: number; y: number } | null;
}

// The id of a subject's start flag in links: linking a skill to it makes the
// skill a start skill, unlinking makes it a normal one.
export const START_NODE = "start";

// Rough distance between linked skills on the map.
export const MAP_SPACING = 230;
// The map is drawn squashed vertically, like the plane the oval 3D buttons sit
// on is seen at an angle: drawn y = layout y * MAP_Y_SCALE.
export const MAP_Y_SCALE = 0.72;
export const MAX_LINKS_PER_SKILL = 24;

// Every skill has four tiers, cleared in order: a tier opens once the one
// before it is cleared. Each tier has its own pool of exercises.
export const TIERS = ["easy", "medium", "hard", "expert"] as const;
export type Tier = (typeof TIERS)[number];
export const TIER_LABELS: Record<Tier, string> = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };

export function isTier(value: unknown): value is Tier {
  return typeof value === "string" && (TIERS as readonly string[]).includes(value);
}

export const MAX_GROUP_LENGTH = 60;
export const MAX_AUTHOR_NOTES_LENGTH = 20_000;   // per entry
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

// Notes for whoever writes the lessons: about the whole skill, or one tier.
export const AUTHOR_NOTE_KEYS = ["skill", ...TIERS] as const;
export type AuthorNoteKey = (typeof AUTHOR_NOTE_KEYS)[number];
export type AuthorNotes = Partial<Record<AuthorNoteKey, string>>; // empty entries are left out

export const LINT_RULES = ["longest_answer", "answer_position", "duplicate_options",
  "duplicate_match_right", "similar_prompts", "large_group"] as const;
export type LintRule = (typeof LINT_RULES)[number];
export interface LintWarning {
  rule: LintRule;
  severity: "problem" | "hint";
  skillId: string | null;      // null: about the whole subject
  skillTitle: string | null;
  message: string;             // one plain sentence, with the numbers
  exerciseIds: string[];       // up to 20, worst first
  count: number;               // how many exercises are affected in total
}
export interface LintReport { checked: number; warnings: LintWarning[] }

// Skill settings: defaults and bounds.
export const DEFAULT_SESSION_SIZE = 10;
export const MAX_SESSION_SIZE = 50;
export const DEFAULT_HEARTS = 3;
export const MAX_HEARTS = 10;
export const MAX_CHEATSHEET_LENGTH = 20_000;
// Unless a skill sets it, the cheatsheet can be opened once per this many questions (rounded up).
export const CHEATSHEET_QUESTIONS_PER_USE = 3;

// How often the cheatsheet can be opened in a session of `sessionSize` questions.
export function cheatsheetUsesFor(sessionSize: number, uses: number | null): number {
  return uses ?? Math.ceil(sessionSize / CHEATSHEET_QUESTIONS_PER_USE);
}

// Clearing Expert makes a skill gold. Without another Expert clear it fades:
// silver after MEDAL_SILVER_DAYS, copper after MEDAL_COPPER_DAYS.
export type Medal = "gold" | "silver" | "copper";
export const MEDAL_SILVER_DAYS = 60;
export const MEDAL_COPPER_DAYS = 365;

export function medalFor(expertClearedAt: string | null, now = Date.now()): Medal | null {
  if (!expertClearedAt) return null;
  const days = (now - Date.parse(expertClearedAt)) / 86_400_000;
  return days >= MEDAL_COPPER_DAYS ? "copper" : days >= MEDAL_SILVER_DAYS ? "silver" : "gold";
}

// New subjects unlock their skills in order, and a skill counts as finished
// once it has cleared Hard.
export const DEFAULT_UNLOCK_IN_ORDER = true;
export const DEFAULT_UNLOCK_TIER: Tier = "hard";

// A skill is finished (and opens the skills linked to it) once it has cleared
// the subject's unlock tier, Easy by default.
export const isFinished = (skill: Pick<Skill, "tiersCleared">, unlockTier: Tier = "easy") => skill.tiersCleared > TIERS.indexOf(unlockTier);

// Which skills are locked when unlocking in order. Open: start skills (the
// first skill when none is marked), finished skills, and every skill linked
// to a finished one.
export function skillLocks(skills: Array<Pick<Skill, "id" | "tiersCleared" | "start">>, links: Array<[string, string]>, unlockTier: Tier = "easy"): Set<string> {
  const open = new Set<string>();
  const starts = skills.filter((skill) => skill.start);
  for (const skill of starts.length ? starts : skills.slice(0, 1)) open.add(skill.id);
  const finished = new Set(skills.filter((skill) => isFinished(skill, unlockTier)).map((skill) => skill.id));
  for (const id of finished) open.add(id);
  for (const [a, b] of links) {
    if (finished.has(a)) open.add(b);
    if (finished.has(b)) open.add(a);
  }
  return new Set(skills.filter((skill) => !open.has(skill.id)).map((skill) => skill.id));
}

export interface ShareLink {
  token: string;
  createdAt: string;
}

// What a share link shows: the subject's outline, no answers or progress.
export interface SharedSubject {
  token: string;
  owner: string;
  isOwner: boolean;
  subject: Pick<Subject, "name" | "description" | "color" | "gradientStart" | "gradientEnd" | "unitCount" | "skillCount">;
  units: Array<{ title: string; description: string; skills: Array<{ title: string; description: string; exerciseCount: number }> }>;
}

// multiple_choice: pick one option. free_text: type the answer. order: put
// items in sequence. match: pair each left item with a right one.
// fill_blanks: type the missing words where the prompt has BLANK.
export const EXERCISE_TYPES = ["multiple_choice", "free_text", "order", "match", "fill_blanks"] as const;
export type ExerciseType = (typeof EXERCISE_TYPES)[number];

// Marks a gap in a fill_blanks prompt.
export const BLANK = "___";

// What an exercise tests, as short tags ("chain rule", "sign of the result").
// Wrong answers count against these concepts, which is how the server tells
// what the learner struggles with.
export const MAX_CONCEPTS = 8;
export const MAX_CONCEPT_LENGTH = 60;

export interface PracticeExercise {
  id: string;
  type: ExerciseType;
  prompt: string;
  // multiple_choice: the options. order: the items, shuffled. match: the right
  // column, shuffled. Empty otherwise.
  options: string[];
  // match only: the left column, in order.
  left?: string[];
}

export type SessionStatus = "active" | "cleared" | "failed" | "quit";

// A practice session on one tier of a skill. The server keeps it: hearts,
// the queue of exercises (wrong ones come back at the end) and the outcome.
export interface PracticeSession {
  id: string;
  skillId: string;
  skillTitle: string;
  subjectId: string;
  subjectName: string;
  tier: Tier;
  hearts: number;
  heartsLeft: number;
  // Cheatsheet openings the session allows and has left (0 allowed: the skill
  // has no cheatsheet, or its uses are set to 0).
  cheatsheetUses: number;
  cheatsheetLeft: number;
  status: SessionStatus;
  // Exercises still to answer, in order; the first is the current one.
  queue: PracticeExercise[];
  // Questions answered correctly so far, out of `total` distinct exercises.
  done: number;
  total: number;
  answered: number;
  correct: number;
}

// What opening the cheatsheet during a session returns. Opening it again on the
// same question is free.
export interface CheatsheetOpening {
  cheatsheet: string;
  cheatsheetLeft: number;
}

export interface AttemptResult {
  correct: boolean;
  correctAnswer: string;
  explanation: string;
  // A wrong exercise goes back to the end of the queue.
  requeued: boolean;
  session: PracticeSession;
  // When the session ends: what changed on the skill.
  tiersCleared: number;
  medal: Medal | null;
}

// How the learner does on one concept tag of a skill, worst first.
export interface ConceptStruggle {
  concept: string;
  answered: number;
  wrong: number;
  // Share of answers on this concept that were wrong, 0 to 1.
  failRate: number;
  // Median time per answer on this concept, null when unknown.
  medianMs: number | null;
}

// The exercises a skill's learner finds hardest right now, and why.
export interface SkillInsight {
  skillId: string;
  tiersCleared: number;
  medal: Medal | null;
  expertClearedAt: string | null;
  concepts: ConceptStruggle[];
  hardest: Array<{ exerciseId: string; prompt: string; tier: Tier; concepts: string[]; answered: number; wrong: number; recall: number | null; lastWrong: boolean }>;
}

export interface ExportStats {
  subjectCount: number;
  unitCount: number;
  skillCount: number;
  exerciseCount: number;
}

// One answer, kept in full backups for the statistics.
export interface ExportAttempt {
  at: string;
  correct: boolean;
  durationMs?: number | null;
  masteryAfter?: number | null;
}

export interface ExportExercise {
  group?: string;
  // Stable across copies (format 2): importing a file again can update instead of duplicating.
  id?: string;
  // Missing in older files: easy.
  tier?: Tier;
  concepts?: string[];
  type: ExerciseType;
  prompt: string;
  options?: string[];
  correctIndex?: number;
  answers?: string[];
  // order: the items in the right order.
  items?: string[];
  // match: [left, right] pairs.
  pairs?: Array<[string, string]>;
  // fill_blanks: accepted answers for each BLANK in the prompt, in order.
  blanks?: string[][];
  explanation: string;
  // Full backups only.
  attempts?: ExportAttempt[];
}

export interface ExportSkill {
  // Full backups only.
  authorNotes?: AuthorNotes;
  id?: string;
  title: string;
  description: string;
  // Where learning begins on the map.
  start?: boolean;
  // File ids of linked skills in the same subject. Each link may be listed on one or both ends.
  links?: string[];
  sessionSize?: number;
  hearts?: number;
  cheatsheet?: string;
  cheatsheetUses?: number;
  exercises: ExportExercise[];
  // Older files have stars (0-3) instead of tiersCleared: any star means Easy is cleared.
  progress?: { tiersCleared: number; expertClearedAt: string | null; mastery: number; correctAttempts: number; totalAttempts: number; lastPracticedAt: string | null };
}

export interface ExportUnit {
  id?: string;
  title: string;
  description: string;
  skills: ExportSkill[];
}

export interface ExportSubject {
  id?: string;
  // Missing in files made before trackers existed: "subject".
  type?: SubjectType;
  level?: number | null;
  notes?: string;
  // Every rating over time (null = cleared), full backups only.
  levelHistory?: Array<{ level: number | null; at: string }>;
  name: string;
  description: string;
  color: SubjectColor;
  gradientStart: string;
  gradientEnd: string;
  icon?: SubjectIcon | null;
  unlockInOrder?: boolean;
  unlockTier?: Tier;
  // Library placement, only in full backups (a shared subject lands at the
  // viewer's top level). `folder` indexes ExportFile.folders.
  folder?: number | null;
  position?: number;
  archivedAt?: string | null;
  units: ExportUnit[];
}

// A folder in a full backup. `parent` indexes ExportFile.folders and always
// points at an earlier entry, so parents are created before their children.
export interface ExportFolder {
  name: string;
  color: string;
  // Missing in files made before folders had icons.
  icon?: SubjectIcon | null;
  parent: number | null;
  position: number;
  archivedAt: string | null;
}

// Backup / share format. Import also accepts a bare `{ subject, units }`
// object for a single subject.
// A backup is a whole account and may carry personal data (progress, levels,
// notes, history); a share is one subject or tracker, content only.
export type ExportKind = "backup" | "share";
export const EXPORT_FORMAT_VERSION = 2;
export const HALOLESSON_FILE_EXTENSION = ".halolesson";

export interface ExportFile {
  format: "halolesson";
  formatVersion: 1 | 2;
  // Missing in format 1: backup when it has folders, else share.
  kind?: ExportKind;
  exportedAt: string;
  // Missing in files made before folders existed.
  folders?: ExportFolder[];
  subjects: ExportSubject[];
  // Backups only: which Anki account was linked. Never the sync key, so an
  // import can't relink it; the user signs in to Anki again.
  anki?: ExportAnkiLink | null;
}

export interface ExportAnkiLink {
  endpoint: string;
  username: string;
  linkedAt: string;
  reviewKeys?: AnkiReviewKeys;
}

// What to do with one subject of a file: add it as a new copy, update the
// one you already have (same id lineage), or leave it out.
export type ImportChoice = "add" | "update" | "skip";

export interface ImportPreviewItem {
  // Position in the file; choices are given in this order.
  index: number;
  type: SubjectType;
  name: string;
  description: string;
  color: SubjectColor;
  gradientStart: string;
  icon: SubjectIcon | null;
  unitCount: number;
  skillCount: number;
  exerciseCount: number;
  // Folder names from the top, for backups.
  folderPath: string[];
  // Your existing copy of this item, if you have one.
  match: {
    id: string;
    name: string;
    removes: { units: number; skills: number; exercises: number };
  } | null;
}

export interface ImportPreview {
  kind: ExportKind;
  formatVersion: number;
  exportedAt: string | null;
  items: ImportPreviewItem[];
}

export interface ImportOptions {
  // One per item, in file order; missing entries mean "add".
  choices?: ImportChoice[];
  // Where new top-level items land (null: top of the library).
  folderId?: string | null;
}

export interface ImportResult {
  subjects: Subject[];
  // Ids of existing items that were updated in place (also listed in subjects).
  updated?: string[];
  skillCount: number;
  exerciseCount: number;
}

// An agent token lets an LLM agent read and edit one user's library over the
// agent API or MCP. Tokens never expire; users revoke them from Sessions.
export interface AgentToken {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
}

// Returned once, when the token is created. The secret is never shown again.
export interface CreatedAgentToken {
  token: AgentToken;
  secret: string;
  prompt: string;
}

// Pushed over /api/events whenever a user's library changes.
export interface LibraryEvent {
  revision: number;
  subjectId: string | null;
}

// Statistics: one scope (everything, or one subject or tracker) over a range
// of days. Day keys are YYYY-MM-DD in the viewer's time zone.
export const STATS_RANGES = [7, 30, 90, 365] as const;

export interface StatsDay {
  date: string;
  answered: number;
  correct: number;
  timeMs: number;
  // Average mastery of the scope's skills at the end of the day, 0 to 1.
  mastery: number;
}

export interface StatsTotals {
  answered: number;
  correct: number;
  timeMs: number;
  practiceDays: number;
  // Streaks ignore the range: consecutive days with an answer, up to today.
  currentStreak: number;
  longestStreak: number;
  skillCount: number;
  skillsStarted: number;
  skillsMastered: number;
  ratings: number;
  firstActivityAt: string | null;
  lastActivityAt: string | null;
}

export interface StatsItem {
  id: string;
  type: SubjectType;
  name: string;
  color: SubjectColor;
  icon: SubjectIcon | null;
  level: number | null;
  // The rating in force when the range began (null if unrated then).
  levelAtStart: number | null;
  answered: number;
  correct: number;
  timeMs: number;
  skillCount: number;
  completedCount: number;
  mastery: number;
  lastActivityAt: string | null;
}

export interface StatsSkill {
  id: string;
  title: string;
  unitTitle: string;
  tiersCleared: number;
  medal: Medal | null;
  mastery: number;
  answered: number;
  correct: number;
  timeMs: number;
  lastPracticedAt: string | null;
}

export interface Stats {
  subjectId: string | null;
  days: number | null;
  from: string;
  to: string;
  totals: StatsTotals;
  daily: StatsDay[];
  // Answers by weekday (0 = Monday) and hour of day, within the range.
  weekdays: number[];
  hours: number[];
  // Rating changes in the range, plus the rating in force at its start.
  levels: Array<{ subjectId: string; level: number | null; at: string }>;
  items: StatsItem[];
  skills: StatsSkill[];
  // The linked Anki collection's reviews over the same range (null when no
  // Anki account is linked, its collection isn't downloaded yet, or the
  // stats are for one subject).
  anki: StatsAnki | null;
  // haloLesson answers plus Anki reviews (null without Anki stats).
  combined: StatsCombined | null;
}

// ---------- Anki ----------

export const ANKIWEB_SYNC_URL = "https://sync.ankiweb.net/";

export type AnkiSyncStatus = "idle" | "downloading" | "syncing" | "error" | "needs_download" | "conflict";

// The keyboard shortcuts for studying flashcards. They belong to the account,
// so every device uses the same ones.
export const ANKI_REVIEW_ACTIONS = ["show", "again", "hard", "good", "easy"] as const;
export type AnkiReviewAction = (typeof ANKI_REVIEW_ACTIONS)[number];
export type AnkiReviewKeys = Record<AnkiReviewAction, string>;
// Anki's own defaults.
export const DEFAULT_ANKI_REVIEW_KEYS: AnkiReviewKeys = { show: " ", again: "1", hard: "2", good: "3", easy: "4" };
export const MAX_REVIEW_KEY_LENGTH = 20;
// Modifiers and Tab only change focus or combine with other keys; Escape cancels a rebind.
export const UNBINDABLE_REVIEW_KEYS: readonly string[] = ["Shift", "Control", "Alt", "Meta", "Tab", "Escape"];

// Letters match with or without Shift.
export const normaliseReviewKey = (key: string) => (key.length === 1 ? key.toLowerCase() : key);

// Gives the action this key; an action that had the key swaps to the old one.
export function bindAnkiReviewKey(keys: AnkiReviewKeys, action: AnkiReviewAction, pressed: string): AnkiReviewKeys {
  const key = normaliseReviewKey(pressed);
  const next = { ...keys };
  const holder = ANKI_REVIEW_ACTIONS.find((other) => next[other] === key);
  if (holder && holder !== action) next[holder] = next[action];
  next[action] = key;
  return next;
}

export interface AnkiStatus {
  linked: boolean;
  username: string | null;
  // The sync server address; AnkiWeb's is ANKIWEB_SYNC_URL.
  endpoint: string | null;
  ankiWeb: boolean;
  status: AnkiSyncStatus | null;
  error: string | null;
  linkedAt: string | null;
  syncedAt: string | null;
  downloadedAt: string | null;
  // The collection is downloaded and cards can be studied.
  ready: boolean;
  busy: boolean;
  // Web reviews not yet sent to Anki.
  pendingReviews: number;
  // Distinct pending notes, cards and decks unrelated to a review.
  pendingChanges: number;
  collectionBytes: number;
  // The account's study shortcuts; the defaults until changed, linked or not.
  reviewKeys: AnkiReviewKeys;
}

export type AnkiCardKind = "new" | "learn" | "review" | "relearn";

export interface AnkiCounts { newCount: number; learnCount: number; reviewCount: number }

export interface AnkiDeck extends AnkiCounts {   // counts include sub-decks, limits applied
  id: number;              // synthesised parents: negative, stable within one response
  name: string;            // "Parent::Child"
  shortName: string;       // "Child"
  depth: number;           // equals the number of ancestors in the response
  parentId: number | null;
  hasChildren: boolean;
  collapsed: boolean;      // Anki's study_collapsed; only the initial state
  filtered: boolean;       // shown, but studied in Anki
  virtual: boolean;        // parent row missing in Anki; not studyable
  totalCards: number;      // own cards plus sub-decks
}

export interface AnkiSound { kind: "file" | "tts"; name?: string; text?: string; lang?: string }

export interface AnkiStudyCard {
  cardId: number; noteId: number; deckId: number; deckName: string;
  reps: number; kind: AnkiCardKind; flag: number; marked: boolean;
  question: string; answer: string;   // HTML fragments
  css: string; ord: number;
  sounds: { question: AnkiSound[]; answer: AnkiSound[] };
  autoplay: boolean;
  typeAnswer: { expected: string; ignoreAccents: boolean } | null;
  intervals: [number, number, number, number];
}

export interface AnkiStudyQueue {
  deckId: number; deckName: string; counts: AnkiCounts;
  card: AnkiStudyCard | null; skipped: number;
  nextLearningAt: number | null;      // unix seconds, when only later learning cards remain
  canUndo: boolean;
}

export interface AnkiNotetype {
  id: number; name: string; kind: "normal" | "cloze" | "image_occlusion";
  fields: { name: string; description: string }[];
  templates: string[]; sortField: string; noteCount: number;
}

export type AnkiCardAction = "suspend" | "unsuspend" | "bury" | "unbury" | "flag";

// The agent API keeps the original fully rendered card response.
export type AnkiDocumentCard = Pick<AnkiStudyCard,
  "cardId" | "noteId" | "deckId" | "deckName" | "reps" | "kind" | "intervals"
> & { questionHtml: string; answerHtml: string };

export type AnkiDocumentQueue = Pick<AnkiStudyQueue, "deckId" | "deckName" | "counts" | "skipped"> & {
  card: AnkiDocumentCard | null;
};

export function ankiCardDocument({ body, css, ord, dark, assetOrigin, katexHref }: {
  body: string;
  css: string;
  ord: number;
  dark: boolean;
  assetOrigin?: string | null;
  katexHref?: string | null;
}) {
  const origin = assetOrigin ? new URL(assetOrigin).origin : "";
  const source = /^https?:/.test(origin) ? origin : "";
  const policy = [
    "default-src 'none'",
    `style-src 'unsafe-inline' ${source}`,
    `font-src ${source} https: data:`,
    `img-src ${source} https: data:`,
    `media-src ${source || "'none'"}`,
  ].join("; ");
  const stylesheet = katexHref
    ? `<link rel="stylesheet" href="${katexHref.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")}">`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${policy}">${stylesheet}<style>
body{margin:20px;overflow-wrap:anywhere}img{max-width:100%;max-height:95vh;height:auto}
.cloze{font-weight:bold;color:#2563eb}.night_mode .cloze{color:#60a5fa}
.hint summary{cursor:pointer;color:#6b7280}.night_mode:where(.card){color:#f1f7fb;background-color:#131f24}
.anki-missing{color:#dc2626}.typeGood{background:#afa;color:#000}.typeBad{background:#faa;color:#000}.typeMissed{background:#ccc;color:#000}
.katex-display{overflow-x:auto;overflow-y:hidden}
${css.replace(/<\/style/gi, "<\\/style")}
</style></head><body class="card card${ord + 1}${dark ? " nightMode night_mode" : ""}">${body}</body></html>`;
}

export interface StatsAnkiDay {
  date: string;
  reviews: number;
  correct: number;
  timeMs: number;
}

export interface StatsAnkiDeck {
  id: number;
  name: string;
  reviews: number;
  correct: number;
  timeMs: number;
  cards: number;
}

export interface StatsAnki {
  username: string;
  syncedAt: string | null;
  totals: {
    reviews: number;
    // Answered other than Again.
    correct: number;
    timeMs: number;
    studyDays: number;
    // Share of mature-and-young review answers (not learning) other than Again, 0 to 1; null without any.
    retention: number | null;
    newCards: number;
    currentStreak: number;
    longestStreak: number;
    cards: number;
  };
  // Cards due today across all decks (Anki's deck limits applied per top-level deck).
  due: { newCount: number; learnCount: number; reviewCount: number };
  daily: StatsAnkiDay[];
  weekdays: number[];
  hours: number[];
  decks: StatsAnkiDeck[];
}

export interface StatsCombined {
  answered: number;
  correct: number;
  timeMs: number;
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
}

// ---------- Search ----------

export type SearchKind = "folder" | "subject" | "tracker" | "unit" | "skill";

// One thing the user's search found in their own library (never trashed items).
export interface SearchResult {
  kind: SearchKind;
  id: string;
  title: string;
  // The folders, subject and unit above it, outermost first.
  path: string[];
  // The subject it belongs to; the item itself for subjects and trackers, null for folders.
  subjectId: string | null;
  // The subject's name and icon, for drawing its icon (a folder has none).
  subjectName: string | null;
  icon: SubjectIcon | null;
  // For a folder: the folder ids from the top level down to it, as the orbit opens them.
  folderIds: string[];
  // In the archive, itself or through a folder.
  archived: boolean;
  score: number;
}

export const MAX_SEARCH_QUERY = 100;

const stripMarks = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// The words of a query, lower-cased without accents (so "ecole" finds "École").
export function searchTokens(query: string): string[] {
  return stripMarks(query).split(/\s+/).filter(Boolean).slice(0, 6);
}

// How well a title (and, less strongly, other texts like a description) matches
// every word of the query. 0 means some word isn't found anywhere.
export function searchScore(tokens: string[], title: string, more: string[] = []): number {
  if (!tokens.length) return 0;
  const text = stripMarks(title);
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const rest = more.map(stripMarks);
  let total = 0;
  for (const token of tokens) {
    if (text === token) total += 100;
    else if (text.startsWith(token)) total += 80;
    else if (words.some((word) => word.startsWith(token))) total += 60;
    else if (text.includes(token)) total += 40;
    else if (rest.some((other) => other.includes(token))) total += 15;
    else return 0;
  }
  return Math.round(total / tokens.length) + (text.startsWith(tokens.join(" ")) ? 10 : 0);
}
