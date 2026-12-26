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
  id: 1,
  name: "Basic",
  cloze: false,
  css: ".card{}",
  fields: ["Front", "Back"],
  templates: [
    {
      ord: 0,
      name: "Card 1",
      qfmt: "{{Front}}{{#Back}}!{{/Back}}{{^Extra}}?{{/Extra}}",
      afmt: "{{FrontSide}}<hr id=answer>{{Back}} [{{Deck}}|{{Subdeck}}]",
    },
  ],
};
const cloze: NotetypeInfo = {
  id: 2,
  name: "Cloze",
  cloze: true,
  css: "",
  fields: ["Text"],
  templates: [{ ord: 0, name: "Cloze", qfmt: "{{cloze:Text}}", afmt: "{{cloze:Text}}" }],
};

describe("card rendering", () => {
  test("fields, sections, FrontSide and deck names", () => {
    const card = renderCard({ notetype: basic, ord: 0, fields: ["hola", "hello[sound:a.mp3]"], tags: "", deckName: "Spanish::Verbs" });
    expect(card.question).toBe("hola!?");
    expect(card.sounds.answer).toEqual([{ kind: "file", name: "a.mp3" }]);
    expect(card.answer).toContain('hello<span class="anki-sound" data-side="a" data-index="0"></span>');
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
    expect(html).toContain('class="card card1 nightMode night_mode"');
  });
});

describe("raw SQLite reader", () => {
  test("reads a WITHOUT ROWID table spanning many pages, with overflow", () => {
    const path = join(mkdtempSync(join(tmpdir(), "halolesson-sqlite-")), "t.db");
    const handle = new Database(path, { create: true });
    handle.exec("PRAGMA page_size = 1024; CREATE TABLE t (a integer, b integer, c text, d blob, PRIMARY KEY (a, b)) WITHOUT ROWID");
    const big = "x".repeat(5000);
    const insert = handle.prepare("INSERT INTO t VALUES (?, ?, ?, ?)");
    for (let index = 0; index < 300; index++)
      insert.run(index, -index, index % 50 === 0 ? big : `row ${index}`, new Uint8Array([index % 256, 1]));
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

import { clozeOrdinals, renderCloze } from "../../src/anki/cloze";

test("nested and shared clozes, hints, braces and no match", () => {
  const text = "{{c1,3::outer {{c2::inner::<i>hint</i>}}}}";
  expect(clozeOrdinals([text, "{{c2::duplicate}}"])).toEqual([0, 1, 2]);
  expect(renderCloze(text, 1, true)).toContain("[<i>hint</i>]");
  expect(renderCloze(text, 2, true)).not.toContain("inner");
  expect(renderCloze(text, 3, false)).toBe("");
  expect(renderCloze("{{c1::a}}}", 0, false)).toEndWith("a</span>}");
  const math = "\\({{c1::<b>x</b>::hint}} &lt; y\\)";
  expect(renderCloze(math, 0, true)).toBe("\\([...] &lt; y\\)");
  expect(renderCloze(math, 0, false)).toBe("\\(x &lt; y\\)");
  expect(renderCloze("{{c1::\\(x\\)}}", 0, false)).toContain("\\(x\\)");
});

test("occlusion attributes and highlight", () => {
  const text = "{{c1::image-occlusion:rect:left=10:top=20:width=30:height=10}}{{c2::image-occlusion:polygon:points=0,0 1,1}}";
  expect(renderCloze(text, 0, true)).toContain('class="cloze" data-ordinal="1" data-shape="rect" data-left="10"');
  expect(renderCloze(text, 0, false)).toContain("cloze-highlight");
  expect(renderCloze(text, 0, false)).toContain('class="cloze-inactive" data-ordinal="2" data-shape="polygon" data-points="0,0 1,1"');
});

function render(qfmt: string, front: string, back = "é") {
  return renderCard({
    notetype: { ...basic, templates: [{ ...basic.templates[0], qfmt, afmt: "{{FrontSide}}" }] },
    ord: 0,
    fields: [front, back],
    tags: "",
    deckName: "Deck",
  });
}
test("media sections, script stripping, TTS, sounds and CSS precedence", () => {
  const card = render("{{#Front}}{{Front}}{{/Front}}{{tts fr_FR:Back}}", "<img src='a b.png'><script>alert(1)</script>");
  expect(card.question).toContain("/api/anki/media/a%20b.png");
  expect(card.answer).not.toContain("script");
  expect(card.sounds.question).toEqual([{ kind: "tts", lang: "fr_FR", text: "é" }]);
  expect(card.sounds.answer).toEqual([]);
  expect(render("{{#Front}}{{Front}}{{/Front}}", "[sound:a]").question).toContain('data-side="q"');
  const doc = cardDocument("", ".card{color:red}", 0, false);
  expect(doc.indexOf("margin:20px")).toBeLessThan(doc.indexOf(".card{color:red}"));
});
test("typed answers expose plain expected text and a slot", () => {
  for (const [filters, value, expected] of [
    ["type", "<b>cat</b>", "cat"],
    ["type:nc", "é", "é"],
    ["type:cloze", "a {{c1::cat}}", "cat"],
  ]) {
    const card = render("{{" + filters + ":Front}}", value);
    expect(card.question).toBe('<span class="anki-type"></span>');
    expect(card.typeAnswer).toEqual({ expected, ignoreAccents: filters.includes("nc") });
  }
});
