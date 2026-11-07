// The whole Anki link against a fake sync server: link, download, study,
// push reviews with a normal sync, and the safety paths (conflict, a failed
// sanity check, unlinking with reviews pending). No network.
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { db } from "../../src/db";
import { handleMcp } from "../../src/agent/mcp";
import { createAgentToken } from "../../src/agent/tokens";
import { buildExport } from "../../src/dataExport";
import {
  ankiDecks,
  ankiNextCard,
  ankiStatsFor,
  ankiStatus,
  answerAnkiCard,
  linkAnki,
  redownloadAnki,
  syncAnki,
  unlinkAnki,
  waitForJob,
} from "../../src/anki";
import { mirrorPath } from "../../src/anki/store";
import { setFetcher } from "../../src/anki/sync";
import { makeUser } from "../helpers";
import { fakeServer, type FakeServer } from "./fakeServer";
import { buildCollection, DECK_ID } from "./fixture";

const ENDPOINT = "http://anki.test/";

afterEach(() => setFetcher(null));

async function linked(options: Parameters<typeof buildCollection>[0] = {}) {
  const server = fakeServer(buildCollection(options).path);
  setFetcher(server.fetcher);
  const user = makeUser();
  await linkAnki(user.id, { endpoint: ENDPOINT, username: "tester", password: "secret-pass" });
  await waitForJob(user.id);
  return { user, server };
}

function studyOne(userId: string, rating = 3) {
  const queue = ankiNextCard(userId, { deckId: DECK_ID });
  const card = queue.card!;
  return answerAnkiCard(userId, { cardId: card.cardId, rating, reps: card.reps, takenMs: 4000 });
}

const count = (server: FakeServer, table: string) => {
  const handle = server.db();
  try {
    return handle.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()!.n;
  } finally {
    handle.close();
  }
};

describe("linking", () => {
  test("a wrong password links nothing, the right one downloads the collection", async () => {
    const server = fakeServer(buildCollection().path);
    setFetcher(server.fetcher);
    const user = makeUser();
    await expect(linkAnki(user.id, { endpoint: ENDPOINT, username: "tester", password: "nope" })).rejects.toThrow();
    expect(ankiStatus(user.id).linked).toBe(false);

    const status = await linkAnki(user.id, { endpoint: "anki.test/sync", username: "tester", password: "secret-pass" });
    expect(status).toMatchObject({ linked: true, username: "tester", endpoint: "https://anki.test/", ankiWeb: false });
    await waitForJob(user.id);
    expect(ankiStatus(user.id)).toMatchObject({ ready: true, status: "idle", pendingReviews: 0, busy: false });
    await expect(linkAnki(user.id, { username: "tester", password: "secret-pass" })).rejects.toThrow("already linked");
  });

  test("the host key is encrypted at rest and never leaves the server", async () => {
    const { user } = await linked();
    const row = db.query<{ host_key_enc: string }, [string]>("SELECT host_key_enc FROM anki_accounts WHERE user_id = ?").get(user.id)!;
    expect(row.host_key_enc).not.toContain("hostkey-123");
    expect(JSON.stringify(ankiStatus(user.id))).not.toContain("hostkey-123");
    const backup = buildExport(user.id);
    expect(backup.anki).toEqual({ endpoint: ENDPOINT, username: "tester", linkedAt: expect.any(String) });
    expect(JSON.stringify(backup)).not.toContain("hostkey-123");
  });
});

describe("studying and syncing", () => {
  test("decks show today's counts and an answer reaches Anki on sync", async () => {
    const { user, server } = await linked();
    const spanish = ankiDecks(user.id).find((deck) => deck.id === DECK_ID)!;
    expect(spanish).toMatchObject({ name: "Spanish", newCount: 3, reviewCount: 1 });

    const queue = ankiNextCard(user.id, { deckId: DECK_ID, dark: true });
    expect(queue.card!.questionHtml).toContain("<!doctype html>");
    expect(queue.card!.intervals).toHaveLength(4);
    // A stale reps (the card was answered elsewhere) is refused.
    expect(() => answerAnkiCard(user.id, { cardId: queue.card!.cardId, rating: 3, reps: queue.card!.reps + 1 })).toThrow();
    expect(() => answerAnkiCard(user.id, { cardId: queue.card!.cardId, rating: 5, reps: queue.card!.reps })).toThrow("Rating");

    expect(studyOne(user.id).pendingReviews).toBe(1);
    expect(ankiStatus(user.id).pendingReviews).toBe(1);
    const revlogBefore = count(server, "revlog");
    const usnBefore = server.meta().usn;

    const status = await syncAnki(user.id, { wait: true });
    expect(status).toMatchObject({ status: "idle", error: null, pendingReviews: 0 });
    expect(count(server, "revlog")).toBe(revlogBefore + 1);
    const handle = server.db();
    const sent = handle.query<{ usn: number; ease: number }, []>("SELECT usn, ease FROM revlog ORDER BY id DESC LIMIT 1").get()!;
    handle.close();
    expect(sent).toEqual({ usn: usnBefore, ease: 3 });
    expect(server.calls).not.toContain("upload");
    expect(server.calls).not.toContain("abort");
  });

  test("statistics count Anki answers in the range", async () => {
    const { user } = await linked();
    // Anki's order puts the due review first: answering it Again is a lapse.
    studyOne(user.id, 1);
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
    const stats = ankiStatsFor(user.id, { from, to: today, tzOffset: 0 })!;
    expect(stats.anki.totals).toMatchObject({ reviews: 2, correct: 1, retention: 0.5, newCards: 1, cards: 4 });
    expect(stats.anki.daily.at(-1)).toMatchObject({ date: today, reviews: 1, correct: 0 });
    expect(stats.ankiDays.has(today)).toBe(true);
  });

  test("a schema change on the server stops the push and asks for a download", async () => {
    const { user, server } = await linked();
    studyOne(user.id);
    const handle = server.db();
    handle.run("UPDATE col SET scm = scm + 1, mod = mod + 1");
    handle.close();
    const revlogBefore = count(server, "revlog");

    const status = await syncAnki(user.id, { wait: true });
    expect(status).toMatchObject({ status: "conflict", pendingReviews: 1 });
    expect(count(server, "revlog")).toBe(revlogBefore);
    expect(() => studyOne(user.id)).toThrow();
    await expect(redownloadAnki(user.id, { wait: true })).rejects.toThrow("haven't reached Anki");

    expect(await redownloadAnki(user.id, { discardPending: true, wait: true })).toMatchObject({ status: "idle", pendingReviews: 0 });
  });

  test("a failed sanity check aborts and keeps the reviews pending", async () => {
    const { user, server } = await linked();
    studyOne(user.id);
    // A card the client never hears about makes the counts disagree.
    const handle = server.db();
    handle.run("INSERT INTO cards SELECT id + 1000, nid, did, ord, mod, 0, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data FROM cards LIMIT 1");
    handle.close();
    const revlogBefore = count(server, "revlog");

    const status = await syncAnki(user.id, { wait: true });
    expect(status.status).toBe("error");
    expect(status.error).toContain("safety check");
    expect(status.pendingReviews).toBe(1);
    expect(server.calls).toContain("abort");
    expect(count(server, "revlog")).toBe(revlogBefore);
  });

  test("a server error leaves the reviews pending for the next sync", async () => {
    const { user, server } = await linked();
    studyOne(user.id);
    server.failNext.set("applyChunk", 500);
    expect((await syncAnki(user.id, { wait: true })).status).toBe("error");
    expect(ankiStatus(user.id).pendingReviews).toBe(1);
    expect((await syncAnki(user.id, { wait: true })).pendingReviews).toBe(0);
  });
});

describe("unlinking", () => {
  test("refuses to drop pending reviews unless asked, then removes the key and the collection", async () => {
    const { user } = await linked();
    studyOne(user.id);
    expect(() => unlinkAnki(user.id)).toThrow("haven't reached Anki");
    expect(unlinkAnki(user.id, { discardPending: true }).linked).toBe(false);
    expect(existsSync(mirrorPath(user.id))).toBe(false);
    expect(db.query("SELECT 1 FROM anki_accounts WHERE user_id = ?").get(user.id)).toBeNull();
  });
});

describe("agent interface", () => {
  async function callTool(secret: string, name: string, args: Record<string, unknown> = {}) {
    const response = await handleMcp(
      new Request("http://test/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${secret}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const { result } = (await response.json()) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    return { isError: result.isError ?? false, data: JSON.parse(result.content[0]!.text) as Record<string, any> };
  }

  test("tools report no link without failing", async () => {
    const { secret } = createAgentToken(makeUser().id, "anki");
    expect((await callTool(secret, "hl_anki_status")).data).toMatchObject({ linked: false });
    expect(await callTool(secret, "hl_anki_decks")).toMatchObject({ isError: true, data: { code: "NOT_FOUND" } });
  });

  test("an agent studies, syncs, and can't discard pending reviews", async () => {
    const { user, server } = await linked();
    const { secret } = createAgentToken(user.id, "anki");
    const decks = await callTool(secret, "hl_anki_decks");
    expect(decks.isError).toBe(false);
    const next = (await callTool(secret, "hl_anki_next_card", { deckId: DECK_ID })).data;
    const answered = await callTool(secret, "hl_anki_answer", { cardId: next.card.cardId, rating: 4, reps: next.card.reps });
    expect(answered).toMatchObject({ isError: false, data: { pendingReviews: 1 } });
    expect(await callTool(secret, "hl_anki_download")).toMatchObject({ isError: true, data: { code: "INVALID" } });

    await callTool(secret, "hl_anki_sync");
    await waitForJob(user.id);
    expect((await callTool(secret, "hl_anki_status")).data).toMatchObject({ status: "idle", pendingReviews: 0 });
    expect(server.calls).toContain("finish");
    expect(readFileSync(server.path).length).toBeGreaterThan(0);
  });
});
