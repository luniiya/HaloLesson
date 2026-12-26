import type { Collection } from "./collection";
import { batch, idOf, type Input } from "./notes";
import { fold, seconds, words, knownTags } from "./text";

const help =
  "Use words, phrases, OR, -, (), deck:, note:, tag:, nid:, cid:, field:value, is:new|learn|review|due|suspended|buried, flag:0–7 or added:days";
function invalid(): never {
  throw new Error(help);
}
function integer(x: unknown) {
  const n = Number(x);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Expected a non-negative integer");
  return n;
}
const like = (s: string) => s.replace(/[\\%]/g, "\\$&").replaceAll("*", "%");
function matches(pattern: string, children = false) {
  // Match a glob without expanding user input into a backtracking regex.
  const glob = Array.from(fold(pattern));
  return (name: string) => {
    const text = Array.from(fold(name));
    let i = 0,
      j = 0,
      star = -1,
      retry = 0;
    while (i < text.length) {
      if (j === glob.length && children && text[i] === ":" && text[i + 1] === ":") return true;
      if (glob[j] === "*") {
        star = j++;
        retry = i;
      } else if (glob[j] === "_" || glob[j] === text[i]) {
        i++;
        j++;
      } else if (star >= 0) {
        i = ++retry;
        j = star + 1;
      } else return false;
    }
    while (glob[j] === "*") j++;
    return j === glob.length;
  };
}

function compile(col: Collection, query: string) {
  if (query.length > 1000) throw new Error("Search is limited to 1000 characters");
  const tokens = query.match(/[-()]|(?:[^\s()"]+|"[^"]*")+/g) ?? [];
  if ((query.match(/"/g)?.length ?? 0) % 2) invalid();
  const values: (number | string)[] = [];
  const param = (v: string | number) => {
    values.push(v);
    return "?";
  };
  const ids = (list: number[]) => "(SELECT value FROM json_each(" + param(JSON.stringify(list)) + "))";
  const card = (sql: string) => "EXISTS(SELECT 1 FROM cards c WHERE c.nid=n.id AND " + sql + ")";
  const types = [...col.notetypes().values()];
  let index = 0,
    terms = 0;
  function term(token: string) {
    if (++terms > 50) throw new Error("Search is limited to 50 terms");
    const i = token.indexOf(":");
    if (i < 0) return "n.flds LIKE " + param("%" + like(token) + "%") + " ESCAPE '\\'";
    const key = fold(token.slice(0, i)),
      value = token.slice(i + 1);
    const match = matches(value, key === "deck" || key === "tag");
    switch (key) {
      case "deck":
        return card(
          "c.did IN " +
            ids(
              col
                .decks()
                .filter((d) => match(d.name))
                .map((d) => d.id),
            ),
        );
      case "note":
        return "n.mid IN " + ids(types.filter((t) => match(t.name)).map((t) => t.id));
      case "tag": {
        const tags = [...knownTags(col).values()].filter(match);
        return "EXISTS(SELECT 1 FROM json_each(" + param(JSON.stringify(tags)) + ") WHERE instr(n.tags,' '||value||' ')>0)";
      }
      case "nid":
      case "cid": {
        if (!/^\d+(,\d+)*$/.test(value)) invalid();
        const list = ids(value.split(",").map(integer));
        return key === "nid" ? "n.id IN " + list : card("c.id IN " + list);
      }
      case "flag":
        if (!/^[0-7]$/.test(value)) invalid();
        return card("(c.flags&7)=" + param(+value));
      case "added": {
        if (!/^\d+$/.test(value)) invalid();
        return card("c.id>=" + param((col.timing(seconds(), 0).nextDayAt - integer(value) * 86400) * 1000));
      }
      case "is": {
        switch (fold(value)) {
          case "new":
            return card("type=0");
          case "learn":
            return card("type IN (1,3)");
          case "review":
            return card("type IN (2,3)");
          case "buried":
            return card("queue IN (-2,-3)");
          case "suspended":
            return card("queue=-1");
          case "due":
            return card(
              "((queue IN (2,3) AND due<=" + param(col.timing(seconds(), 0).daysElapsed) + ") OR (queue=1 AND due<=" + param(seconds()) + "))",
            );
          default:
            invalid();
        }
      }
      default: {
        const fields = types.flatMap((t) => {
          const ord = t.fields.findIndex((f) => fold(f) === key);
          if (ord < 0) return [];
          return [
            "(n.mid=" +
              param(t.id) +
              " AND json_extract('['||replace(json_quote(n.flds),'\\u001f','\",\"')||']'," +
              param("$[" + ord + "]") +
              ") LIKE " +
              param(like(value)) +
              " ESCAPE '\\')",
          ];
        });
        if (!fields.length) invalid();
        return "(" + fields.join(" OR ") + ")";
      }
    }
  }
  function expression(): string {
    const groups: string[] = [];
    let and: string[] = [];
    while (index < tokens.length && tokens[index] !== ")") {
      if (tokens[index].toUpperCase() === "OR") {
        if (!and.length) invalid();
        groups.push(and.join(" AND "));
        and = [];
        index++;
        continue;
      }
      const neg = tokens[index] === "-";
      if (neg) index++;
      const token = tokens[index++];
      if (!token || token === ")" || token.toUpperCase() === "OR") invalid();
      const clause = token === "(" ? expression() : term(token.replaceAll('"', ""));
      if (token === "(" && tokens[index++] !== ")") invalid();
      and.push((neg ? "NOT " : "") + "(" + clause + ")");
    }
    if (!and.length) invalid();
    return [...groups, and.join(" AND ")].join(" OR ");
  }
  const sql = tokens.length ? expression() : "1";
  if (index !== tokens.length) invalid();
  return { sql, values };
}

export function findNotes(col: Collection, input: Input) {
  const query = input.query ?? input.q ?? "";
  if (typeof query !== "string") invalid();
  const { sql, values } = compile(col, query);
  const limit = Math.min(integer(input.limit ?? 100), 500),
    offset = integer(input.offset ?? 0);
  const rows = col.db
    .query<{ id: number; flds: string }, (string | number)[]>("SELECT id,flds FROM notes n WHERE " + sql + " ORDER BY id LIMIT ? OFFSET ?")
    .all(...values, limit, offset);
  const include = [true, "true", "1"].includes(input.includeFirstField as string);
  return { noteIds: rows.map((r) => r.id), notes: include ? rows.map((r) => ({ id: r.id, firstField: r.flds.split("\x1f")[0] })) : undefined };
}

export function notesInfo(col: Collection, input: Input) {
  const size = input.excerptChars === undefined ? Infinity : integer(input.excerptChars);
  const types = col.notetypes(),
    decks = col.decks();
  return batch(input.noteIds).map((item) => {
    const n = col.note(idOf(item));
    if (!n) throw new Error("Note not found");
    const type = types.get(n.mid)!;
    const names = Array.isArray(input.includeFields) ? input.includeFields : type.fields;
    const parts = n.flds.split("\x1f");
    const fields =
      input.includeFields === false
        ? undefined
        : Object.fromEntries(
            type.fields.flatMap((name, i) => {
              const value = parts[i] ?? "";
              return names.includes(name) ? [[name, { value: value.slice(0, size), truncated: value.length > size }]] : [];
            }),
          );
    const cards = col.db
      .query<{ id: number; did: number; type: number; queue: number; flags: number; due: number }, [number]>(
        "SELECT id,did,type,queue,flags,due FROM cards WHERE nid=? ORDER BY ord",
      )
      .all(n.id)
      .map((c) => ({
        id: c.id,
        deckId: c.did,
        deck: decks.find((d) => d.id === c.did)?.name,
        state: c.queue === -1 ? "suspended" : c.queue < 0 ? "buried" : ["new", "learn", "review", "relearn"][c.type],
        flag: c.flags & 7,
        due: c.due,
      }));
    return { id: n.id, mod: n.mod, notetype: type.name, notetypeId: n.mid, tags: words(n.tags), fields, cards };
  });
}
