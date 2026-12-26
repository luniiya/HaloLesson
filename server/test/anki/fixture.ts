// Builds a temporary schema 18 collection without an Anki installation.
import { execFileSync } from "node:child_process";
import type { TemplateInfo } from "../../src/anki/collection";
import { Message } from "../../src/anki/proto";
import { stripHtml } from "../../src/anki/render";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// ---------- a tiny protobuf writer ----------
type ProtoValue = { int: number } | { float: number } | { str: string } | { msg: Uint8Array } | { floats: number[] };

function varint(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  do {
    let byte = rest % 128;
    rest = Math.floor(rest / 128);
    if (rest > 0) byte |= 0x80;
    out.push(byte);
  } while (rest > 0);
  return out;
}

export function proto(fields: Array<[number, ProtoValue]>): Uint8Array {
  const out: number[] = [];
  for (const [number, value] of fields) {
    if ("int" in value) out.push(...varint(number * 8), ...varint(value.int));
    else if ("float" in value) {
      const bytes = new Uint8Array(4);
      new DataView(bytes.buffer).setFloat32(0, value.float, true);
      out.push(...varint(number * 8 + 5), ...bytes);
    } else {
      const body = "str" in value
        ? new TextEncoder().encode(value.str)
        : "msg" in value
          ? value.msg
          : new Uint8Array(new Float32Array(value.floats).buffer);
      out.push(...varint(number * 8 + 2), ...varint(body.length), ...body);
    }
  }
  return new Uint8Array(out);
}

const SCHEMA = `
CREATE TABLE col (id integer PRIMARY KEY, crt integer NOT NULL, mod integer NOT NULL, scm integer NOT NULL, ver integer NOT NULL, dty integer NOT NULL,
  usn integer NOT NULL, ls integer NOT NULL, conf text NOT NULL, models text NOT NULL, decks text NOT NULL, dconf text NOT NULL, tags text NOT NULL);
CREATE TABLE notes (id integer PRIMARY KEY, guid text NOT NULL, mid integer NOT NULL, mod integer NOT NULL, usn integer NOT NULL, tags text NOT NULL,
  flds text NOT NULL, sfld integer NOT NULL, csum integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE cards (id integer PRIMARY KEY, nid integer NOT NULL, did integer NOT NULL, ord integer NOT NULL, mod integer NOT NULL, usn integer NOT NULL,
  type integer NOT NULL, queue integer NOT NULL, due integer NOT NULL, ivl integer NOT NULL, factor integer NOT NULL, reps integer NOT NULL,
  lapses integer NOT NULL, left integer NOT NULL, odue integer NOT NULL, odid integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE revlog (id integer PRIMARY KEY, cid integer NOT NULL, usn integer NOT NULL, ease integer NOT NULL, ivl integer NOT NULL,
  lastIvl integer NOT NULL, factor integer NOT NULL, time integer NOT NULL, type integer NOT NULL);
CREATE TABLE deck_config (id integer PRIMARY KEY NOT NULL, name text NOT NULL, mtime_secs integer NOT NULL, usn integer NOT NULL, config blob NOT NULL);
CREATE TABLE config (KEY text NOT NULL PRIMARY KEY, usn integer NOT NULL, mtime_secs integer NOT NULL, val blob NOT NULL) without rowid;
CREATE TABLE fields (ntid integer NOT NULL, ord integer NOT NULL, name text NOT NULL, config blob NOT NULL, PRIMARY KEY (ntid, ord)) without rowid;
CREATE TABLE templates (ntid integer NOT NULL, ord integer NOT NULL, name text NOT NULL, mtime_secs integer NOT NULL, usn integer NOT NULL,
  config blob NOT NULL, PRIMARY KEY (ntid, ord)) without rowid;
CREATE TABLE notetypes (id integer NOT NULL PRIMARY KEY, name text NOT NULL, mtime_secs integer NOT NULL, usn integer NOT NULL, config blob NOT NULL);
CREATE TABLE decks (id integer PRIMARY KEY NOT NULL, name text NOT NULL, mtime_secs integer NOT NULL, usn integer NOT NULL, common blob NOT NULL, kind blob NOT NULL);
CREATE TABLE tags (tag text NOT NULL PRIMARY KEY, usn integer NOT NULL, collapsed boolean NOT NULL, config blob NULL) without rowid;
CREATE TABLE graves (oid integer NOT NULL, type integer NOT NULL, usn integer NOT NULL, PRIMARY KEY (oid, type)) WITHOUT ROWID;
`;

export const BASIC_ID = 1001;
export const CLOZE_ID = 1002;
export const DECK_ID = 2001;
export const SUBDECK_ID = 2002;

export interface FixtureDeck {
  id: number;
  name: string;
  preset?: number;
  newLimit?: number;
  reviewLimit?: number;
  filtered?: boolean;
  collapsed?: boolean;
  browserCollapsed?: boolean;
}

interface FixturePreset {
  id: number;
  name?: string;
  newPerDay?: number;
  reviewsPerDay?: number;
  overrides?: Array<[number, ProtoValue]>;
}

interface FixtureNotetype {
  id: number;
  name: string;
  fields: string[];
  templates: (Omit<TemplateInfo, "ord"> & { deckId?: number })[];
  cloze?: boolean;
  sortField?: number;
  css?: string;
}

interface FixtureNote {
  id?: number;
  notetypeId?: number;
  fields: string[];
  tags?: string[];
  deckId?: number;
  // One new card by default. Use [] for a note without cards.
  ords?: number[];
}

const defaultTypes: FixtureNotetype[] = [
  { id: BASIC_ID, name: "Basic", fields: ["Front", "Back"], css: ".card { font-family: arial; }",
    templates: [{ name: "Card 1", qfmt: "{{Front}}", afmt: "{{FrontSide}}<hr id=answer>{{Back}}" }] },
  { id: CLOZE_ID, name: "Cloze", fields: ["Text", "Extra"], cloze: true, css: ".cloze { color: blue; }",
    templates: [{ name: "Cloze", qfmt: "{{cloze:Text}}", afmt: "{{cloze:Text}}<br>{{Extra}}" }] },
];

export function writeDeck(db: Database, deck: FixtureDeck, mod = 0, usn = 0) {
  const normal: Array<[number, ProtoValue]> = [[1, { int: deck.preset ?? 1 }]];
  if (deck.reviewLimit != null) normal.push([6, { int: deck.reviewLimit }]);
  if (deck.newLimit != null) normal.push([7, { int: deck.newLimit }]);
  const kind = deck.filtered ? proto([[2, { msg: proto([]) }]]) : proto([[1, { msg: proto(normal) }]]);
  const common = proto([[1, { int: Number(!!deck.collapsed) }], [2, { int: Number(!!deck.browserCollapsed) }]]);
  db.run("INSERT OR REPLACE INTO decks VALUES (?, ?, ?, ?, ?, ?)",
    [deck.id, deck.name.replaceAll("::", "\x1f"), mod, usn, common, kind]);
}

// Only the optional index needs a connection that can register a custom collation.
export function createDeckIndex(path: string) {
  execFileSync("python3", ["-c", `
import sqlite3, sys, unicodedata
def compare(a, b):
    a, b = (unicodedata.normalize("NFC", s).casefold() for s in (a, b))
    return (a > b) - (a < b)
with sqlite3.connect(sys.argv[1]) as db:
    db.create_collation("unicase", compare)
    db.execute("CREATE UNIQUE INDEX idx_decks_name ON decks(name COLLATE unicase)")
`, path]);
}

function strippedField(html: string) {
  // Guard the edges from stripHtml's trim, including spaces around media.
  const text = html.replace(/<(?:img|audio|video|source|object)\b[^>]*?\s(?:src|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi,
    (_, double, single, bare) => ` ${double ?? single ?? bare} `);
  const stripped = stripHtml(`|${text.replace(/<br\s*\/?>/gi, "")}|`).slice(1, -1);
  return stripped.replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (entity, value: string) => {
    const code = Number(value.replace(/^x/i, "0x"));
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  }).replaceAll("\u00a0", " ");
}

export function noteValues(db: Database, mid: number, flds: string) {
  const type = db.query<{ config: Uint8Array }, [number]>("SELECT config FROM notetypes WHERE id = ?").get(mid);
  if (!type) throw new Error(`Unknown fixture note type ${mid}`);
  const fields = flds.split("\x1f");
  const sort = new Message(type.config).uint(2);
  const csum = parseInt(Bun.SHA1.hash(strippedField(fields[0]!), "hex").slice(0, 8), 16);
  return [strippedField(fields[sort] ?? ""), csum] as const;
}

export interface FixtureOptions {
  // Custom decks and notes replace the sample Spanish data. Presets and
  // note types extend the defaults, overriding entries with the same id.
  decks?: FixtureDeck[];
  presets?: FixturePreset[];
  notetypes?: FixtureNotetype[];
  notes?: FixtureNote[];
  unicaseIndex?: boolean;
  fsrs?: boolean;
  newCards?: number;
  // Review cards due today with ivl 10.
  reviewCards?: number;
  usn?: number;
  scm?: number;
}

export interface Fixture {
  path: string;
  crt: number;
  cardIds: number[];
}

// Deck config with Anki's defaults (learn 1m 10m, relearn 10m, 20 new, 200 reviews).
export function deckConfigBlob(overrides: Array<[number, ProtoValue]> = []) {
  const base: Array<[number, ProtoValue]> = [
    [1, { floats: [1, 10] }], [2, { floats: [10] }], [9, { int: 20 }], [10, { int: 200 }],
    [11, { float: 2.5 }], [12, { float: 1.3 }], [13, { float: 1.2 }], [14, { float: 0 }], [15, { float: 1 }],
    [16, { int: 36500 }], [17, { int: 1 }], [18, { int: 1 }], [19, { int: 4 }], [21, { int: 1 }], [22, { int: 8 }], [24, { int: 60 }],
    [37, { float: 0.9 }],
  ];
  const replaced = new Set(overrides.map(([number]) => number));
  return proto([...base.filter(([number]) => !replaced.has(number)), ...overrides]);
}

export function buildCollection(options: FixtureOptions = {}): Fixture {
  const dir = mkdtempSync(join(tmpdir(), "halolesson-anki-"));
  const path = join(dir, "collection.anki2");
  const db = new Database(path, { create: true, strict: true });
  db.exec(SCHEMA);
  // crt: local midnight-ish 30 days ago, with today's rollover hour 4.
  const now = Math.floor(Date.now() / 1000);
  const crt = now - 30 * 86_400;
  const usn = options.usn ?? 5;
  db.run("INSERT INTO col VALUES (1, ?, ?, ?, 18, 0, ?, 0, '', '', '', '', '')", [crt, now * 1000, options.scm ?? 1_700_000_000_000, usn]);
  const config = (key: string, value: unknown) => db.run("INSERT INTO config VALUES (?, 0, 0, ?)", [key, new TextEncoder().encode(JSON.stringify(value))]);
  config("rollover", 4);
  config("creationOffset", 0);
  config("localOffset", 0);
  config("fsrs", options.fsrs ?? false);
  config("collapseTime", 1200);
  const presets = new Map<number, FixturePreset>([[1, { id: 1, name: "Default" }]]);
  for (const preset of options.presets ?? []) presets.set(preset.id, preset);
  for (const preset of presets.values()) {
    const overrides = [...(preset.overrides ?? [])];
    if (preset.newPerDay != null) overrides.push([9, { int: preset.newPerDay }]);
    if (preset.reviewsPerDay != null) overrides.push([10, { int: preset.reviewsPerDay }]);
    db.run("INSERT INTO deck_config VALUES (?, ?, 0, 0, ?)", [preset.id, preset.name ?? `Preset ${preset.id}`, deckConfigBlob(overrides)]);
  }
  const decks = options.decks ?? [
    { id: 1, name: "Default" }, { id: DECK_ID, name: "Spanish" }, { id: SUBDECK_ID, name: "Spanish::Verbs" },
  ];
  for (const deck of decks) writeDeck(db, deck);
  const types = new Map(defaultTypes.map(type => [type.id, type]));
  for (const type of options.notetypes ?? []) types.set(type.id, type);
  for (const type of types.values()) {
    const config = proto([[1, { int: Number(!!type.cloze) }], [2, { int: type.sortField ?? 0 }], [3, { str: type.css ?? "" }]]);
    db.run("INSERT INTO notetypes VALUES (?, ?, 0, 0, ?)", [type.id, type.name, config]);
    type.fields.forEach((name, ord) => db.run("INSERT INTO fields VALUES (?, ?, ?, x'')", [type.id, ord, name]));
    type.templates.forEach(({ name, qfmt, afmt, deckId }, ord) => {
      const fields: Array<[number, ProtoValue]> = [[1, { str: qfmt }], [2, { str: afmt }]];
      if (deckId != null) fields.push([5, { int: deckId }]);
      db.run("INSERT INTO templates VALUES (?, ?, ?, 0, 0, ?)", [type.id, ord, name, proto(fields)]);
    });
  }

  const today = Math.floor((now - crt) / 86_400);
  const cardIds: number[] = [];
  let id = 1_600_000_000_000;
  const addNote = (note: FixtureNote, index: number, review = false) => {
    const noteId = note.id ?? ++id;
    const mid = note.notetypeId ?? BASIC_ID;
    const flds = note.fields.join("\x1f");
    const tags = note.tags ?? [];
    for (const tag of tags) db.run("INSERT OR IGNORE INTO tags VALUES (?, ?, 0, NULL)", [tag, usn - 1]);
    db.run("INSERT INTO notes VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, 0, '')",
      [noteId, `g${noteId}`, mid, usn - 1, tags.length ? ` ${tags.join(" ")} ` : "", flds, ...noteValues(db, mid, flds)]);
    const deck = note.deckId ?? options.decks?.[0]?.id ?? (review ? SUBDECK_ID : DECK_ID);
    for (const ord of note.ords ?? [0]) {
      const cardId = ++id;
      cardIds.push(cardId);
      if (!review) {
        db.run("INSERT INTO cards VALUES (?, ?, ?, ?, 0, ?, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')", [cardId, noteId, deck, ord, usn - 1, index + 1]);
        continue;
      }
      const data = options.fsrs ? JSON.stringify({ s: 12.5, d: 6.2, lrt: now - 10 * 86_400 }) : "";
      db.run("INSERT INTO cards VALUES (?, ?, ?, ?, 0, ?, 2, 2, ?, 10, 2500, 5, 0, 0, 0, 0, 0, ?)", [cardId, noteId, deck, ord, usn - 1, today - 1, data]);
      db.run("INSERT INTO revlog VALUES (?, ?, ?, 3, 10, 3, 2500, 5000, 1)", [(now - 10 * 86_400) * 1000 + index, cardId, usn - 1]);
    }
  };
  options.notes?.forEach((note, index) => addNote(note, index));
  const custom = options.notes !== undefined || options.decks !== undefined;
  for (let index = 0; index < (options.newCards ?? (custom ? 0 : 3)); index++) {
    addNote({ fields: [`hola ${index}`, `hello ${index}`] }, index);
  }
  for (let index = 0; index < (options.reviewCards ?? (custom ? 0 : 1)); index++) {
    addNote({ fields: [`ser ${index}`, `to be ${index}`] }, index, true);
  }
  db.close();
  if (options.unicaseIndex) createDeckIndex(path);
  return { path, crt, cardIds };
}
