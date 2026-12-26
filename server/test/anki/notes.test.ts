import { test, expect } from "bun:test";
import { Collection } from "../../src/anki/collection";
import { writeNotes, listNotetypes } from "../../src/anki/notes";
import { stripped } from "../../src/anki/text";
import { buildCollection, DECK_ID, SUBDECK_ID } from "./fixture";

const basic = { deck: "SPANISH", notetype: "basic" };
test("Anki checksum, NFC, guid, canonical tags, control stripping and partial batches", () => {
  const col = new Collection(buildCollection({ notes: [{ fields: ["existing", ""], tags: ["Old"] }] }).path);
  const front = "\\(x^2\\) &amp; y";
  const result = writeNotes(col, "add_notes", {
    ...basic,
    tags: ["old"],
    notes: [
      { fields: { Front: front, Back: "e\u0301\x1f" }, tags: ["Zoo", "a", "A"] },
      { fields: { Front: "<b>" + front + "</b>" } },
      { fields: { Front: "" } },
      { fields: { Unknown: "x" } },
      { fields: { Front: "ok" }, tags: ["bad tag"] },
      ...["<script>", "<iframe>", "<img onload=x>", "<a href='javascript:x'>"].map((Front) => ({ fields: { Front } })),
      { fields: { Front: "valid" } },
    ],
  });
  expect(result).toMatchObject({ created: 2, failed: 7, skipped: 1 });
  expect(result.results.at(-1)?.omittedFields).toEqual(["Back"]);
  const row = col.db.query("SELECT * FROM notes WHERE id=?").get(result.results[0].noteId!) as any;
  expect(row).toMatchObject({ csum: 1524341138, sfld: "\\(x^2\\) & y", flds: front + "\x1fé", tags: " a Old Zoo ", usn: -1 });
  expect(row.guid).toMatch(/^[^\s'"]{1,10}$/);
  expect(stripped("<img src='x.png'>&nbsp;&#65;")).toBe(" x.png  A");
  expect(writeNotes(col, "add_note", { ...basic, fields: { Front: front } }).skipped).toBe(1);
  col.close();
});
test("cloze updates keep empty cards, add ordinals and guard stale edits", () => {
  const col = new Collection(buildCollection().path);
  const input = { deck: DECK_ID, notetype: "Cloze", fields: { Text: "{{c1::a}} {{c1::b}} {{c500::x}}" } };
  const preview = writeNotes(col, "add_note", { ...input, dryRun: true }).results[0];
  expect(preview.previews).toHaveLength(2);
  expect(col.note(preview.noteId!)).toBeNull();
  const added = writeNotes(col, "add_note", input).results[0];
  const id = added.noteId!;
  const update = (expectedMod: number) => writeNotes(col, "update_notes", { notes: [{ id, expectedMod, fields: { Text: "{{c2::b}}" } }] });
  expect(update(0).failed).toBe(1);
  const result = update(col.note(id)!.mod).results[0];
  expect(result.emptyCardIds).toHaveLength(2);
  expect(col.card(result.cardIds![0])).toMatchObject({ ord: 1, queue: 0, type: 0, data: "{}", usn: -1 });
  expect(update(col.note(id)!.mod).skipped).toBe(1);
  col.close();
});
test("collision, section conditions, nonzero sort field, overrides and shared position", () => {
  const col = new Collection(
    buildCollection({
      notetypes: [
        {
          id: 7,
          name: "Pair",
          fields: ["A", "B"],
          sortField: 1,
          templates: [
            { name: "static", qfmt: "static", afmt: "" },
            { name: "conditional", qfmt: "{{#B}}{{A}}{{/B}}", afmt: "", deckId: SUBDECK_ID },
            { name: "base", qfmt: "{{A}}", afmt: "" },
          ],
        },
      ],
    }).path,
  );
  expect(listNotetypes(col).find((t) => t.id === 7)?.sortField).toBe("B");
  const now = Date.now;
  try {
    Date.now = () => 1600000000001;
    const r = writeNotes(col, "add_note", { deck: DECK_ID, notetype: 7, fields: { A: "one", B: "two" } }).results[0];
    expect(r.noteId).toBeGreaterThan(Date.now());
    const cards = r.cardIds!.map((id) => col.card(id)!);
    expect(cards.map((c) => c.did)).toEqual([SUBDECK_ID, DECK_ID]);
    expect(cards[0].due).toBe(cards[1].due);
    expect(col.db.query("SELECT sfld FROM notes WHERE id=?").get(r.noteId!)).toEqual({ sfld: "two" });
  } finally {
    Date.now = now;
    col.close();
  }
});
