// The flashcard study shortcuts live on the account: the web route and the
// agent tool share updateReviewKeys, and they survive unlinking.
import { describe, expect, test } from "bun:test";
import { DEFAULT_ANKI_REVIEW_KEYS } from "@halolesson/shared";
import { createAgentToken } from "../../src/agent/tokens";
import { setAnkiReviewKeys } from "../../src/agent/ops";
import { ankiStatus, updateReviewKeys } from "../../src/anki";
import { makeUser } from "../helpers";
import { callTool } from "./mcp";

describe("review keys", () => {
  test("a new account has Anki's defaults, linked or not", () => {
    expect(ankiStatus(makeUser().id).reviewKeys).toEqual(DEFAULT_ANKI_REVIEW_KEYS);
  });

  test("rebinding saves on the account and swaps with the action that held the key", () => {
    const user = makeUser();
    expect(updateReviewKeys(user.id, { action: "good", key: "G" }).reviewKeys).toEqual({ ...DEFAULT_ANKI_REVIEW_KEYS, good: "g" });
    // Space belongs to "show": giving it to "easy" hands "show" easy's old key.
    expect(updateReviewKeys(user.id, { action: "easy", key: " " }).reviewKeys).toMatchObject({ show: "4", easy: " ", good: "g" });
    expect(ankiStatus(user.id).reviewKeys).toMatchObject({ show: "4", easy: " " });
    expect(ankiStatus(makeUser().id).reviewKeys).toEqual(DEFAULT_ANKI_REVIEW_KEYS);
  });

  test("reset restores the defaults", () => {
    const user = makeUser();
    updateReviewKeys(user.id, { action: "again", key: "a" });
    expect(updateReviewKeys(user.id, { reset: true }).reviewKeys).toEqual(DEFAULT_ANKI_REVIEW_KEYS);
  });

  test("rejects unknown actions and keys that can't be bound", () => {
    const user = makeUser();
    expect(() => updateReviewKeys(user.id, { action: "skip", key: "s" })).toThrow("action must be one of");
    expect(() => updateReviewKeys(user.id, { action: "good" })).toThrow("key must be");
    expect(() => updateReviewKeys(user.id, { action: "good", key: "" })).toThrow("key must be");
    expect(() => updateReviewKeys(user.id, { action: "good", key: "x".repeat(21) })).toThrow("key must be");
    expect(() => updateReviewKeys(user.id, { action: "good", key: "Shift" })).toThrow("can't be used");
    expect(() => updateReviewKeys(user.id, { action: "good", key: "Escape" })).toThrow("can't be used");
    expect(ankiStatus(user.id).reviewKeys).toEqual(DEFAULT_ANKI_REVIEW_KEYS);
  });

  test("an agent reads and changes them without an Anki link", async () => {
    const user = makeUser();
    const { secret } = createAgentToken(user.id, "keys");
    const changed = await callTool(secret, "hl_anki_set_review_key", { action: "hard", key: "ArrowLeft" });
    expect(changed).toMatchObject({ isError: false, data: { linked: false, reviewKeys: { hard: "ArrowLeft" } } });
    expect((await callTool(secret, "hl_anki_status")).data.reviewKeys.hard).toBe("ArrowLeft");
    expect(setAnkiReviewKeys(user.id, { reset: true }).reviewKeys).toEqual(DEFAULT_ANKI_REVIEW_KEYS);
    expect(await callTool(secret, "hl_anki_set_review_key", { action: "hard", key: "Tab" })).toMatchObject({ isError: true, data: { code: "INVALID" } });
  });
});
