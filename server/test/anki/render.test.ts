import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NotetypeInfo } from "../../src/anki/collection";
import { cardDocument, renderCard } from "../../src/anki/render";
import { readWithoutRowidTable } from "../../src/anki/sqliteFile";
import { decrypt, encrypt } from "../../src/anki/store";

const basic: NotetypeInfo = {
  id: 1, name: "Basic", cloze: false, css: ".card{}", fields: ["Front", "Back"],
  templates: [{ ord: 0, name: "Card 1", qfmt: "{{Front}}{{#Back}}!{{/Back}}{{^Extra}}?{{/Extra}}", afmt: "{{FrontSide}}<hr id=answer>{{Back}} [{{Deck}}|{{Subdeck}}]" }],
};
const cloze: NotetypeInfo = {
  id: 2, name: "Cloze", cloze: true, css: "", fields: ["Text"],
  templates: [{ ord: 0, name: "Cloze", qfmt: "{{cloze:Text}}", afmt: "{{cloze:Text}}" }],
};

describe("card rendering", () => {
  test("fields, sections, FrontSide and deck names", () => {
    const card = renderCard({ notetype: basic, ord: 0, fields: ["hola", "hello[sound:a.mp3]"], tags: "", deckName: "Spanish::Verbs" });
    expect(card.question).toBe("hola!?");
    expect(card.answer).toBe("hola!?<hr id=answer>hello [Spanish::Verbs|Verbs]");
  });

  test("cloze hides the active deletion on the question and shows it on the answer", () => {
    const fields = ["{{c1::Paris}} is in {{c2::France::country}}"];
    const first = renderCard({ notetype: cloze, ord: 0, fields, tags: "", deckName: "Geo" });
    expect(first.question).toContain("[...]");
    expect(first.question).toContain("France");
    expect(first.answer).toContain("Paris");
    const second = renderCard({ notetype: cloze, ord: 1, fields, tags: "", deckName: "Geo" });
    expect(second.question).toContain("[country]");
    expect(second.question).toContain("Paris");
  });

  test("the card document blocks scripts and can't close its style early", () => {
    const html = cardDocument("<b>hi</b>", "</style><script>x</script>", 0, true);
    expect(html).toContain("default-src 'none'");
    expect(html).not.toContain("</style><script>");
    expect(html).toContain('class="card card1 night_mode nightMode"');
  });
});

describe("raw SQLite reader", () => {
  test("reads a WITHOUT ROWID table spanning many pages, with overflow", () => {
    const path = join(mkdtempSync(join(tmpdir(), "halolesson-sqlite-")), "t.db");
    const handle = new Database(path, { create: true });
    handle.exec("PRAGMA page_size = 1024; CREATE TABLE t (a integer, b integer, c text, d blob, PRIMARY KEY (a, b)) WITHOUT ROWID");
    const big = "x".repeat(5000);
    const insert = handle.prepare("INSERT INTO t VALUES (?, ?, ?, ?)");
    for (let index = 0; index < 300; index++) insert.run(index, -index, index % 50 === 0 ? big : `row ${index}`, new Uint8Array([index % 256, 1]));
    const root = handle.query<{ rootpage: number }, []>("SELECT rootpage FROM sqlite_master WHERE name = 't'").get()!.rootpage;
    handle.close();

    const rows = readWithoutRowidTable(path, root);
    expect(rows).toHaveLength(300);
    expect(rows[0]).toEqual([0, 0, big, new Uint8Array([0, 1])]);
    expect(rows[299]).toEqual([299, -299, "row 299", new Uint8Array([299 % 256, 1])]);
  });
});

describe("key storage", () => {
  test("encryption round-trips and hides the plaintext", () => {
    const sealed = encrypt("hostkey-abc");
    expect(sealed).not.toContain("hostkey-abc");
    expect(encrypt("hostkey-abc")).not.toBe(sealed);
    expect(decrypt(sealed)).toBe("hostkey-abc");
    expect(() => decrypt(sealed.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).toThrow();
  });
});
