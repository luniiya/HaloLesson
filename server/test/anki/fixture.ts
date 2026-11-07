// Builds a small Anki collection (schema 18 layout, without Anki's unicase
// collation) so the Anki tests need neither Anki nor a binary fixture.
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

export interface FixtureOptions {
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
  db.run("INSERT INTO deck_config VALUES (1, 'Default', 0, 0, ?)", [deckConfigBlob()]);
  const deckKind = proto([[1, { msg: proto([[1, { int: 1 }]]) }]]);
  db.run("INSERT INTO decks VALUES (1, 'Default', 0, 0, x'', ?)", [deckKind]);
  db.run("INSERT INTO decks VALUES (?, 'Spanish', 0, 0, x'', ?)", [DECK_ID, deckKind]);
  db.run("INSERT INTO decks VALUES (?, ?, 0, 0, x'', ?)", [SUBDECK_ID, "Spanish\x1fVerbs", deckKind]);
  db.run("INSERT INTO notetypes VALUES (?, 'Basic', 0, 0, ?)", [BASIC_ID, proto([[3, { str: ".card { font-family: arial; }" }]])]);
  db.run("INSERT INTO notetypes VALUES (?, 'Cloze', 0, 0, ?)", [CLOZE_ID, proto([[1, { int: 1 }], [3, { str: ".cloze { color: blue; }" }]])]);
  db.run("INSERT INTO fields VALUES (?, 0, 'Front', x''), (?, 1, 'Back', x''), (?, 0, 'Text', x''), (?, 1, 'Extra', x'')", [BASIC_ID, BASIC_ID, CLOZE_ID, CLOZE_ID]);
  db.run("INSERT INTO templates VALUES (?, 0, 'Card 1', 0, 0, ?)", [BASIC_ID, proto([[1, { str: "{{Front}}" }], [2, { str: "{{FrontSide}}<hr id=answer>{{Back}}" }]])]);
  db.run("INSERT INTO templates VALUES (?, 0, 'Cloze', 0, 0, ?)", [CLOZE_ID, proto([[1, { str: "{{cloze:Text}}" }], [2, { str: "{{cloze:Text}}<br>{{Extra}}" }]])]);

  const today = Math.floor((now - crt) / 86_400);
  const cardIds: number[] = [];
  let id = 1_600_000_000_000;
  const addNote = (deck: number, front: string, back: string) => {
    id += 1;
    const noteId = id;
    db.run("INSERT INTO notes VALUES (?, ?, ?, 0, ?, '', ?, ?, 0, 0, '')", [noteId, `g${noteId}`, BASIC_ID, usn - 1, `${front}\x1f${back}`, front]);
    id += 1;
    cardIds.push(id);
    return { noteId, cardId: id };
  };
  for (let index = 0; index < (options.newCards ?? 3); index++) {
    const { noteId, cardId } = addNote(DECK_ID, `hola ${index}`, `hello ${index}`);
    db.run("INSERT INTO cards VALUES (?, ?, ?, 0, 0, ?, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')", [cardId, noteId, DECK_ID, usn - 1, index + 1]);
  }
  for (let index = 0; index < (options.reviewCards ?? 1); index++) {
    const { noteId, cardId } = addNote(SUBDECK_ID, `ser ${index}`, `to be ${index}`);
    const data = options.fsrs ? JSON.stringify({ s: 12.5, d: 6.2, lrt: now - 10 * 86_400 }) : "";
    db.run("INSERT INTO cards VALUES (?, ?, ?, 0, 0, ?, 2, 2, ?, 10, 2500, 5, 0, 0, 0, 0, 0, ?)", [cardId, noteId, SUBDECK_ID, usn - 1, today - 1, data]);
    db.run("INSERT INTO revlog VALUES (?, ?, ?, 3, 10, 3, 2500, 5000, 1)", [(now - 10 * 86_400) * 1000 + index, cardId, usn - 1]);
  }
  db.close();
  return { path, crt, cardIds };
}
