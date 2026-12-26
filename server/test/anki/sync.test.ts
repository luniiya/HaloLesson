// The whole Anki link against a fake sync server: link, download, study,
// push reviews with a normal sync, and the safety paths (conflict, a failed
// sanity check, unlinking with reviews pending). No network.
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { DEFAULT_ANKI_REVIEW_KEYS } from "@halolesson/shared";
import { db } from "../../src/db";
import { createAgentToken } from "../../src/agent/tokens";
import { buildExport } from "../../src/dataExport";
import {
  authorAnki,
  undoAnki,
  forgetMirror,
  sweepOrphans,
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
import { Collection } from "../../src/anki/collection";
import { ankiOperation } from "../../src/agent/ops";
import { unsyncedPath, mirrorPath } from "../../src/anki/store";
import { startSync, setFetcher } from "../../src/anki/sync";
import { makeUser } from "../helpers";
import { fakeServer, type FakeServer } from "./fakeServer";
import { buildCollection, DECK_ID, createDeckIndex } from "./fixture";
import { callTool, toolNames } from "./mcp";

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
    expect(backup.anki).toEqual({ endpoint: ENDPOINT, username: "tester", linkedAt: expect.any(String), reviewKeys: DEFAULT_ANKI_REVIEW_KEYS });
    expect(JSON.stringify(backup)).not.toContain("hostkey-123");
  });
});

describe("studying and syncing", () => {
  test("decks show today's counts and an answer reaches Anki on sync", async () => {
    const { user, server } = await linked();
    const spanish = ankiDecks(user.id).find((deck) => deck.id === DECK_ID)!;
    expect(spanish).toMatchObject({ name: "Spanish", newCount: 3, reviewCount: 1 });

    const queue = ankiNextCard(user.id, { deckId: DECK_ID });
    expect(queue.card!.question).toBeTruthy();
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
    // Select the due review independently of the preset's new-card mix.
    const col = new Collection(mirrorPath(user.id), true);
    const review = col.db.query<{ id: number; reps: number }, []>("SELECT id,reps FROM cards WHERE queue=2").get()!;
    col.close();
    answerAnkiCard(user.id, { cardId: review.id, reps: review.reps, rating: 1, takenMs: 4000 });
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
    expect(await redownloadAnki(user.id, { wait: true })).toMatchObject({ status: "idle", pendingReviews: 0 });
  });

  test("a failed sanity check aborts and keeps the reviews pending", async () => {
    const { user, server } = await linked();
    studyOne(user.id);
    // A card the client never hears about makes the counts disagree.
    const handle = server.db();
    handle.run(
      "INSERT INTO cards SELECT id + 1000, nid, did, ord, mod, 0, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data FROM cards LIMIT 1",
    );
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
  test("tools report no link without failing", async () => {
    const { secret } = createAgentToken(makeUser().id, "anki");
    expect((await callTool(secret, "hl_anki_status")).data).toMatchObject({ linked: false });
    expect(await callTool(secret, "hl_anki_decks")).toMatchObject({ isError: true, data: { code: "NOT_FOUND" } });
  });

  test("an agent can look at decks and cards but can't grade, sync or download", async () => {
    const { user, server } = await linked();
    const { secret } = createAgentToken(user.id, "anki");
    const collectionCalls = () => server.calls.filter((method) => !["begin", "mediaChanges", "downloadFiles"].includes(method));
    const calls = collectionCalls();
    expect((await callTool(secret, "hl_anki_decks")).isError).toBe(false);
    const next = (await callTool(secret, "hl_anki_next_card", { deckId: DECK_ID })).data;
    expect(next.card.cardId).toBeGreaterThan(0);
    expect((await callTool(secret, "hl_anki_status")).data).toMatchObject({ status: "idle", pendingReviews: 0 });
    expect(collectionCalls()).toEqual(calls);

    const names = await toolNames(secret);
    expect(names).toEqual(expect.arrayContaining(["hl_anki_status", "hl_anki_decks", "hl_anki_next_card", "hl_anki_set_review_key"]));
    for (const name of ["hl_anki_answer", "hl_anki_sync", "hl_anki_download"]) expect(names).not.toContain(name);
  });
});

function authored(userId: string) {
  authorAnki(userId, "create_deck", { name: "Math::Calc" });
  return authorAnki(userId, "add_note", { deck: "Math::Calc", notetype: "Basic", fields: { Front: "integral" }, tags: ["MathTag"] });
}
test("overlapping automatic syncs share one push after authoring and answering", async () => {
  const {
    user: { id },
    server,
  } = await linked();
  createDeckIndex(mirrorPath(id));
  expect(authored(id)).toMatchObject({ created: 1, pendingChanges: 4 });
  expect(() => unlinkAnki(id)).toThrow();
  await expect(redownloadAnki(id)).rejects.toThrow();
  studyOne(id);
  expect(ankiStatus(id)).toMatchObject({ pendingReviews: 1, pendingChanges: 4 });
  const first = startSync(id);
  expect(startSync(id)).toBe(first);
  expect(() => ankiOperation(id, "create_deck", { name: "blocked" })).toThrow("syncing");
  await Promise.all([first, syncAnki(id, { wait: true })]);
  expect(ankiStatus(id)).toMatchObject({ pendingReviews: 0, pendingChanges: 0, status: "idle" });
  expect(() => undoAnki(id, { deckId: DECK_ID })).toThrow();
  const remote = server.db();
  expect(remote.query("SELECT name FROM decks NOT INDEXED WHERE name LIKE 'Math%' ORDER BY id").all()).toEqual([
    { name: "Math" },
    { name: "Math\x1fCalc" },
  ]);
  expect(remote.query("SELECT tag FROM tags").get()).toEqual({ tag: "MathTag" });
  expect(remote.query("SELECT sfld FROM notes WHERE tags LIKE '%MathTag%'").get()).toEqual({ sfld: "integral" });
  remote.close();
  expect(count(server, "cards")).toBe(5);
  await startSync(id);
  expect(server.calls.filter((m) => m === "applyChanges")).toHaveLength(1);
});
test("failed push retains authoring and succeeds on retry", async () => {
  const {
    user: { id },
    server,
  } = await linked();
  authored(id);
  server.failNext.set("applyChanges", 500);
  expect(await syncAnki(id, { wait: true })).toMatchObject({ status: "error", pendingChanges: 4 });
  expect(await syncAnki(id, { wait: true })).toMatchObject({ status: "idle", pendingChanges: 0 });
  expect(count(server, "notes")).toBe(5);
});
for (const mismatch of [false, true])
  test("conflict restores only compatible authored notes, changed fields=" + mismatch, async () => {
    const {
      user: { id },
      server,
    } = await linked();
    authored(id);
    studyOne(id);
    const remote = server.db();
    remote.run("UPDATE col SET scm=scm+1,mod=mod+1");
    if (mismatch) remote.run("UPDATE fields SET name='Changed' WHERE name='Front'");
    remote.close();
    expect(await syncAnki(id, { wait: true })).toMatchObject({ status: "conflict" });
    expect(await redownloadAnki(id, { wait: true })).toMatchObject({
      status: "idle",
      pendingReviews: 0,
      pendingChanges: mismatch ? 2 : 4,
      unsyncedNotes: mismatch ? 1 : 0,
    });
    expect(existsSync(unsyncedPath(id))).toBe(mismatch);
    if (!mismatch) {
      await startSync(id);
      expect(count(server, "notes")).toBe(5);
    }
  });

test("a sync with no collection changes still starts background media sync", async () => {
  const { user, server } = await linked();
  const countCalls = (method: string) => server.calls.filter((m) => m === method).length;
  const downloads = countCalls("download"),
    begins = countCalls("begin");
  await startSync(user.id);
  expect(countCalls("download")).toBe(downloads);
  expect(countCalls("begin")).toBe(begins + 1);
});
test("web grading returns the next queue and permits undo before sync", async () => {
  const {
    user: { id },
  } = await linked();
  const card = ankiNextCard(id, { deckId: DECK_ID }).card!;
  const result = answerAnkiCard(id, { deckId: DECK_ID, cardId: card.cardId, reps: card.reps, rating: 3 });
  expect(result.next?.canUndo).toBe(true);
  expect(undoAnki(id, { deckId: DECK_ID }).next).toMatchObject({ canUndo: false, card: { cardId: card.cardId } });
  expect(ankiStatus(id)).toMatchObject({ pendingReviews: 0, pendingChanges: 0 });
});
test("unlink, account deletion and orphan cleanup remove cached media", async () => {
  for (const mode of ["unlink", "delete", "sweep"]) {
    const {
      user: { id },
    } = await linked();
    const folder = mirrorPath(id).replace(/\.anki2$/, ".media");
    mkdirSync(folder, { recursive: true });
    writeFileSync(folder + "/cached", "fake");
    sweepOrphans();
    expect(existsSync(folder)).toBe(true);
    if (mode === "unlink") unlinkAnki(id);
    else {
      db.run("DELETE FROM users WHERE id=?", [id]);
      if (mode === "delete") forgetMirror(id);
      else sweepOrphans();
    }
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(mirrorPath(id))).toBe(false);
  }
});

test("explicit discard bypasses recovery", async () => {
  const {
    user: { id },
    server,
  } = await linked();
  authored(id);
  const remote = server.db();
  remote.run("UPDATE col SET scm=scm+1,mod=mod+1");
  remote.close();
  expect(await syncAnki(id, { wait: true })).toMatchObject({ status: "conflict" });
  expect(await redownloadAnki(id, { discardPending: true, wait: true })).toMatchObject({ status: "idle", pendingChanges: 0, unsyncedNotes: 0 });
  expect(authorAnki(id, "find_notes", { query: "integral" })).toMatchObject({ noteIds: [] });
});
