// The search bar's lookup: ranking, accents, what it must never return (the
// trash, other users' content) and the route-facing limits.
import { describe, expect, test } from "bun:test";
import { searchScore, searchTokens } from "@halolesson/shared";
import { commit } from "../../src/agent/ops";
import { createFolder, setArchived, trashItem } from "../../src/library";
import { searchLibrary } from "../../src/search";
import { createSubject } from "../../src/subjects";
import { makeUser } from "../helpers";

const put = (userId: string, command: Record<string, unknown>) => commit(userId, { command }).result;
const plain = (userId: string, name: string, folderId: string | null = null, description = "") =>
  createSubject(userId, name, description, "green", "#58cc02", "#1cb0f6", { folderId });

function withSkill(userId: string, subjectName: string, unitTitle: string, skillTitle: string, folderId: string | null = null, description = "") {
  const subject = plain(userId, subjectName, folderId);
  const unit = put(userId, { op: "putUnit", unit: { subjectId: subject.id, title: unitTitle } }).id as string;
  const skill = put(userId, { op: "putSkill", skill: { unitId: unit, title: skillTitle, description, exercises: [{ type: "free_text", prompt: "q", answers: ["a"], explanation: "" }] } }).id as string;
  return { subject, unit, skill };
}

const titles = (userId: string, q: string) => searchLibrary(userId, { q }).map((result) => result.title);

describe("scoring", () => {
  const score = (query: string, title: string, more: string[] = []) => searchScore(searchTokens(query), title, more);

  test("exact beats prefix beats word start beats inside a word", () => {
    const ranked = [score("area", "Area"), score("area", "Area of circles"), score("area", "Surface area"), score("area", "Careful")];
    expect(ranked).toEqual([...ranked].sort((a, b) => b - a));
    expect(new Set(ranked).size).toBe(4);
  });

  test("every word must match somewhere, in any order", () => {
    expect(score("circle area", "Area of a circle")).toBeGreaterThan(0);
    expect(score("circle volume", "Area of a circle")).toBe(0);
    expect(score("circle", "Area", ["about a circle"])).toBeGreaterThan(0);
  });

  test("accents and case don't matter", () => {
    expect(score("ecole", "École normale")).toBeGreaterThan(0);
    expect(score("ÉCOLE", "ecole")).toBeGreaterThan(0);
    expect(searchTokens("   ")).toEqual([]);
    expect(score("", "anything")).toBe(0);
  });
});

describe("searching the library", () => {
  test("finds skills, units and subjects with the path to them", () => {
    const user = makeUser();
    const folder = createFolder(user.id, "School");
    const { subject, unit, skill } = withSkill(user.id, "Geometry", "Circles", "Area of a circle", folder.id);

    const found = searchLibrary(user.id, { q: "circle" });
    expect(found.map((result) => [result.kind, result.title])).toEqual([["unit", "Circles"], ["skill", "Area of a circle"]]);
    expect(found[1]).toMatchObject({ id: skill, subjectId: subject.id, subjectName: "Geometry", path: ["School", "Geometry", "Circles"], archived: false });
    expect(found[0]).toMatchObject({ id: unit, path: ["School", "Geometry"] });
    expect(titles(user.id, "geom")).toEqual(["Geometry"]);
  });

  test("a folder result carries the ids that open it on the orbit", () => {
    const user = makeUser();
    const outer = createFolder(user.id, "Outer");
    const inner = createFolder(user.id, "Inner folder", "#ff9600", outer.id);
    const [result] = searchLibrary(user.id, { q: "inner" });
    expect(result).toMatchObject({ kind: "folder", id: inner.id, path: ["Outer"], folderIds: [outer.id, inner.id], subjectId: null });
  });

  test("trackers are labelled as such", () => {
    const user = makeUser();
    put(user.id, { op: "putSubject", subject: { name: "Piano", type: "tracker" } });
    expect(searchLibrary(user.id, { q: "piano" })[0]).toMatchObject({ kind: "tracker", title: "Piano" });
  });

  test("better matches come first, and the description counts a little", () => {
    const user = makeUser();
    plain(user.id, "Spanish verbs");
    plain(user.id, "Verbs");
    plain(user.id, "Grammar", null, "all about verbs");
    expect(titles(user.id, "verbs")).toEqual(["Verbs", "Spanish verbs", "Grammar"]);
  });

  test("never returns the trash, a trashed folder's contents, or other users' items", () => {
    const user = makeUser();
    const bin = createFolder(user.id, "Secret bin");
    withSkill(user.id, "Alpha kept", "Unit", "Alpha kept skill");
    const trashed = withSkill(user.id, "Alpha trashed", "Unit", "Alpha trashed skill");
    withSkill(user.id, "Alpha binned", "Unit", "Alpha binned skill", bin.id);
    trashItem(user.id, "subject", trashed.subject.id);
    trashItem(user.id, "folder", bin.id);
    withSkill(makeUser().id, "Alpha stranger", "Unit", "Alpha stranger skill");

    expect(titles(user.id, "alpha")).toEqual(["Alpha kept", "Alpha kept skill"]);
    expect(titles(user.id, "secret")).toEqual([]);
  });

  test("archived items are found but marked, and rank a little lower", () => {
    const user = makeUser();
    const archivedSubject = plain(user.id, "Chemistry basics");
    plain(user.id, "Chemistry basics 2");
    const folder = createFolder(user.id, "Old chemistry");
    withSkill(user.id, "Inside", "Unit", "Chemistry in archived folder", folder.id);
    setArchived(user.id, "subject", archivedSubject.id, true);
    setArchived(user.id, "folder", folder.id, true);

    const found = searchLibrary(user.id, { q: "chemistry" });
    expect(found.find((result) => result.id === archivedSubject.id)?.archived).toBe(true);
    expect(found.find((result) => result.title === "Chemistry in archived folder")?.archived).toBe(true);
    expect(found.find((result) => result.title === "Chemistry basics 2")?.archived).toBe(false);
    expect(found[0]!.title).toBe("Chemistry basics 2");
  });

  test("empty or odd queries return nothing, and the limit is respected", () => {
    const user = makeUser();
    for (let index = 0; index < 8; index += 1) plain(user.id, `Topic ${index}`);
    expect(searchLibrary(user.id, { q: "" })).toEqual([]);
    expect(searchLibrary(user.id, { q: "   " })).toEqual([]);
    expect(searchLibrary(user.id, { q: 42 })).toEqual([]);
    expect(searchLibrary(user.id, {})).toEqual([]);
    expect(searchLibrary(user.id, { q: "topic", limit: "3" })).toHaveLength(3);
    expect(searchLibrary(user.id, { q: "topic", limit: "nonsense" })).toHaveLength(8);
    expect(searchLibrary(user.id, { q: "x".repeat(5000) })).toEqual([]);
  });

  test("a search term with SQL or regex characters is just text", () => {
    const user = makeUser();
    plain(user.id, "100% (sure) [a-z]");
    expect(titles(user.id, "100% (sure")).toEqual(["100% (sure) [a-z]"]);
    expect(titles(user.id, "'; DROP TABLE subjects; --")).toEqual([]);
  });
});
