import { randomBytes } from "node:crypto";
import type { AnkiNotetype } from "@halolesson/shared";
import type { Collection, NotetypeInfo } from "./collection";
import { mark, nextId, prepareWrites, resolveDeck } from "./deckWrites";
import { Message } from "./proto";
import { clozeOrdinals } from "./cloze";
import { renderCard } from "./render";
import { cleanField, fold, knownTags, rawRows, seconds, stripped, words } from "./text";

export type Input = Record<string, unknown>;
export function object(value: unknown): Input {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object");
  return value as Input;
}
export function batch(value: unknown, max = 100): unknown[] {
  if (!Array.isArray(value) || !value.length || value.length > max) throw new Error("Expected 1–" + max + " items");
  return value;
}
export function idOf(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new Error("Invalid id");
  return value;
}

type Result = {
  status: "created" | "updated" | "skipped" | "failed";
  reason?: string;
  noteId?: number;
  cardIds?: number[];
  omittedFields?: string[];
  emptyCardIds?: number[];
  previews?: unknown[];
};
export function runBatch(col: Collection, items: unknown[], dryRun: boolean, run: (item: unknown) => Result) {
  prepareWrites(col);
  const rollback = Symbol();
  const results: (Result & { index: number })[] = [];
  try {
    col.db.transaction(() => {
      const one = col.db.transaction(run);
      items.forEach((item, index) => {
        try {
          results.push({ ...one(item), index });
        } catch (e) {
          results.push({ index, status: "failed", reason: e instanceof Error ? e.message : String(e) });
        }
      });
      if (dryRun) throw rollback;
    })();
  } catch (e) {
    if (e !== rollback) throw e;
  }
  const count = (status: string) => results.filter((r) => r.status === status).length;
  return { created: count("created"), updated: count("updated"), skipped: count("skipped"), failed: count("failed"), results };
}

function guid() {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~";
  let n = randomBytes(8).readBigUInt64LE(),
    out = "";
  do {
    out = alphabet[Number(n % 91n)] + out;
    n /= 91n;
  } while (n);
  return out;
}

function metadata(col: Collection) {
  const config = new Map(
    col.db
      .query<{ id: number; config: Uint8Array }, []>("SELECT id,config FROM notetypes")
      .all()
      .map((r) => [r.id, new Message(r.config)]),
  );
  const overrides = new Map<string, number>();
  for (const [mid, ord, , , , blob] of rawRows(col, "templates"))
    if (blob instanceof Uint8Array) overrides.set(mid + ":" + ord, new Message(blob).uint(5));
  return { config, overrides };
}
function imageType(type: NotetypeInfo, config: Message) {
  return config.uint(9) === 6 || type.templates.some((t) => t.qfmt.includes("{{cloze:Occlusion}}") && /image.occlusion/i.test(t.qfmt));
}
export function listNotetypes(col: Collection): AnkiNotetype[] {
  const { config } = metadata(col);
  const descriptions = new Map<string, string>();
  for (const [mid, ord, , blob] of rawRows(col, "fields"))
    if (blob instanceof Uint8Array) descriptions.set(mid + ":" + ord, new Message(blob).string(5));
  const counts = new Map(
    col.db
      .query<{ mid: number; n: number }, []>("SELECT mid,count(*) n FROM notes GROUP BY mid")
      .all()
      .map((r) => [r.mid, r.n]),
  );
  return [...col.notetypes().values()].map((t) => {
    const cfg = config.get(t.id)!;
    return {
      id: t.id,
      name: t.name,
      kind: imageType(t, cfg) ? "image_occlusion" : t.cloze ? "cloze" : "normal",
      fields: t.fields.map((name, i) => ({ name, description: descriptions.get(t.id + ":" + i) ?? "" })),
      templates: t.templates.map((t) => t.name),
      sortField: t.fields[cfg.uint(2)] ?? t.fields[0],
      noteCount: counts.get(t.id) ?? 0,
    };
  });
}

function tagsOf(value: unknown) {
  if (!Array.isArray(value) || value.some((t) => typeof t !== "string" || !t || /[\s\p{Cc}]/u.test(t)))
    throw new Error("Tags must be nonempty strings without whitespace");
  return (value as string[]).map((t) => t.normalize());
}
function tagString(tags: string[], known: Map<string, string>) {
  const unique = new Map<string, string>();
  for (const tag of tags) {
    const key = fold(tag);
    if (!unique.has(key)) unique.set(key, known.get(key) ?? tag);
  }
  return unique.size
    ? " " +
        [...unique.keys()]
          .sort()
          .map((k) => unique.get(k))
          .join(" ") +
        " "
    : "";
}

function generates(qfmt: string, present: Set<string>) {
  const stack = [true];
  for (const match of qfmt.matchAll(/{{\s*([#^/]?)([^{}]+)}}/g)) {
    const op = match[1],
      has = present.has(match[2].split(":").at(-1)!.trim());
    if (op === "/") stack.pop();
    else if (op) stack.push(!!stack.at(-1) && (op === "#" ? has : !has));
    else if (stack.at(-1) && has) return true;
  }
  return false;
}

function position(col: Collection, configId: number) {
  const highest = col.db.query<{ n: number }, []>("SELECT coalesce(max(due),0) n FROM cards WHERE type=0").get()!.n;
  const pos = Math.max(col.config<number>("nextPos") ?? 1, highest + 1);
  const preset = col.db.query<{ config: Uint8Array }, [number]>("SELECT config FROM deck_config WHERE id=?").get(configId);
  return new Message(preset?.config).uint(20) === 1 ? 1 + Math.floor(Math.random() * Math.max(pos, 1000)) : pos;
}

export function writeNotes(col: Collection, op: "add_note" | "add_notes" | "update_notes" | "update_tags", input: Input) {
  const adding = op.startsWith("add"),
    tagging = op === "update_tags";
  const items = op === "add_note" ? [input] : batch(tagging ? input.noteIds : input.notes);
  const types = col.notetypes(),
    decks = col.decks(),
    { config, overrides } = metadata(col);
  const target = adding ? resolveDeck(col, input.deck) : null;
  const model = [...types.values()].find((t) =>
    typeof input.notetype === "string" ? fold(t.name) === fold(input.notetype) : t.id === input.notetype,
  );
  if (adding && !model) throw new Error("Unknown note type. Check hl_anki_list_notetypes");
  const known = knownTags(col);
  const dry = input.dryRun === true;
  return runBatch(col, items, dry, (item) => {
    const row: Input = tagging ? { id: item } : object(item);
    const old = adding ? null : col.note(idOf(row.id));
    if (!adding && !old) throw new Error("Note not found");
    if (old && row.expectedMod !== undefined && old.mod !== row.expectedMod)
      throw new Error("ANKI_CONFLICT: Note changed. Reload before editing");
    const type = old ? types.get(old.mid) : model;
    if (!type) throw new Error("Note type not found");
    const cfg = config.get(type.id)!;
    const before = words(old?.tags ?? "");
    const remove = new Set(tagging ? tagsOf(input.remove ?? []).map(fold) : []);
    const tags = tagString(
      tagging
        ? [...before.filter((t) => !remove.has(fold(t))), ...tagsOf(input.add ?? [])]
        : [...(op === "add_notes" ? tagsOf(input.tags ?? []) : []), ...tagsOf(row.tags ?? before)],
      known,
    );
    const noteId = old?.id ?? nextId(col, "notes"),
      mod = seconds();
    if (old && row.fields === undefined) {
      if (tags === old.tags) return { status: "skipped", noteId };
      col.db.run("UPDATE notes SET tags=?,mod=?,usn=-1 WHERE id=?", [tags, mod, noteId]);
      mark(col, "note", noteId);
      for (const tag of words(tags)) known.set(fold(tag), tag);
      return { status: "updated", noteId };
    }
    if (imageType(type, cfg)) throw new Error("Image occlusion requires Anki");
    const patch = object(row.fields),
      previous = old?.flds.split("\x1f");
    for (const key of Object.keys(patch))
      if (!type.fields.includes(key)) throw new Error("Unknown field " + key + ". Valid fields: " + type.fields.join(", "));
    const omittedFields = type.fields.filter((k) => !Object.hasOwn(patch, k));
    const fields = type.fields.map((k, i) => (Object.hasOwn(patch, k) ? cleanField(patch[k]) : (previous?.[i] ?? "")));
    const flds = fields.join("\x1f"),
      first = stripped(fields[0]);
    if (old && !dry && old.flds === flds && tags === old.tags) return { status: "skipped", noteId };
    if (!first.trim()) throw new Error("The first field must not be empty");
    const sfld = stripped(fields[cfg.uint(2)] ?? ""),
      csum = parseInt(Bun.SHA1.hash(first, "hex").slice(0, 8), 16);
    if (input.allowDuplicate !== true && (!old || first !== stripped(previous![0]))) {
      const duplicate = col.db
        .query<{ id: number; flds: string }, [number, number]>("SELECT id,flds FROM notes WHERE mid=? AND csum=?")
        .all(type.id, csum)
        .find((n) => n.id !== noteId && stripped(n.flds.split("\x1f")[0]) === first);
      if (duplicate) return { status: "skipped", reason: "Duplicate first field", noteId: duplicate.id };
    }
    const present = new Set(type.fields.filter((_, i) => stripped(fields[i]).trim()));
    const ords = type.cloze ? clozeOrdinals(fields) : type.templates.filter((t) => generates(t.qfmt, present)).map((t) => t.ord);
    if (!ords.length && adding)
      throw new Error(type.cloze ? "No cloze deletions. Use {{c1::text}}" : "No template has a nonempty question field");
    const existing = col.db
      .query<{ id: number; ord: number; did: number }, [number]>("SELECT id,ord,coalesce(nullif(odid,0),did) did FROM cards WHERE nid=?")
      .all(noteId);
    const shared = existing.every((c) => c.did === existing[0].did) ? existing[0]?.did : undefined;
    const fallback = target ?? decks.find((d) => d.id === (shared ?? 1) && !d.filtered) ?? decks.find((d) => !d.filtered);
    if (!fallback) throw new Error("No normal deck available");
    if (old) col.db.run("UPDATE notes SET tags=?,flds=?,sfld=?,csum=?,mod=?,usn=-1 WHERE id=?", [tags, flds, sfld, csum, mod, noteId]);
    else
      col.db.run("INSERT INTO notes(id,guid,mid,mod,usn,tags,flds,sfld,csum,flags,data) VALUES(?,?,?,?,-1,?,?,?,?,0,'')", [
        noteId,
        guid(),
        type.id,
        mod,
        tags,
        flds,
        sfld,
        csum,
      ]);
    mark(col, "note", noteId, !old);
    const cardIds: number[] = [],
      previews: unknown[] = [];
    let due: number | undefined;
    for (const ord of ords) {
      const override = overrides.get(type.id + ":" + (type.cloze ? 0 : ord));
      const deck = decks.find((d) => d.id === override && !d.filtered) ?? fallback;
      if (dry) previews.push({ ord, ...renderCard({ notetype: type, ord, fields, tags, deckName: deck.name }) });
      if (existing.some((c) => c.ord === ord)) continue;
      due ??= position(col, deck.configId ?? 1);
      const id = nextId(col, "cards");
      col.db.run(
        "INSERT INTO cards(id,nid,did,ord,mod,usn,type,queue,due,ivl,factor,reps,lapses,left,odue,odid,flags,data) VALUES(?,?,?,?,?,-1,0,0,?,0,0,0,0,0,0,0,0,'{}')",
        [id, noteId, deck.id, ord, mod, due],
      );
      mark(col, "card", id, true);
      cardIds.push(id);
    }
    for (const tag of words(tags)) known.set(fold(tag), tag);
    return {
      status: old ? "updated" : "created",
      noteId,
      cardIds,
      omittedFields: adding ? omittedFields : [],
      previews: dry ? previews : undefined,
      emptyCardIds: existing.filter((c) => !ords.includes(c.ord)).map((c) => c.id),
    };
  });
}
