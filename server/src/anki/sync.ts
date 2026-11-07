// Keeps the mirror (DATA_DIR/anki/<user>.anki2) in step with the user's Anki
// sync server, using only the two safe parts of Anki's protocol:
// - full download: replaces the mirror with the server's collection. It never
//   changes anything on the server.
// - normal (incremental) sync: pushes the web reviews (cards, revlog, a leech
//   tag) the same way Anki desktop does, then downloads again.
// A full upload, which would replace the server's collection, is never sent.
//
// When anything looks off (the server's schema changed, the sanity check
// fails, an unexpected error), the server transaction is aborted, which rolls
// it back with no effect, and the reviews stay pending in the mirror.
import { existsSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { Collection } from "./collection";
import { AnkiSyncError, SyncClient, type CardTuple, type Fetcher, type NoteTuple, type RevlogTuple, type SanityCounts } from "./protocol";
import { getAccount, hostKeyFor, mirrorPath, removeMirrorFiles, updateAccount, type AccountRow } from "./store";

export type SyncStatus = "idle" | "downloading" | "syncing" | "error" | "needs_download" | "conflict";

let fetcher: Fetcher = fetch;
// Tests swap in a fake sync server.
export function setFetcher(next: Fetcher | null) {
  fetcher = next ?? fetch;
}

export function getFetcher() {
  return fetcher;
}

const running = new Map<string, Promise<void>>();

export function isBusy(userId: string) {
  return running.has(userId);
}

// Runs one sync job per user at a time. A second request while one runs gets
// the running job.
function exclusive(userId: string, job: () => Promise<void>): Promise<void> {
  const existing = running.get(userId);
  if (existing) return existing;
  const promise = job().finally(() => running.delete(userId));
  running.set(userId, promise);
  return promise;
}

export function waitForJob(userId: string) {
  return running.get(userId) ?? Promise.resolve();
}

function clientFor(account: AccountRow) {
  return new SyncClient(account.endpoint, hostKeyFor(account), fetcher);
}

// AnkiWeb may move an account to another shard (308 redirect); keep the new address.
function rememberEndpoint(userId: string, account: AccountRow, client: SyncClient) {
  if (client.endpoint !== account.endpoint) updateAccount(userId, { endpoint: client.endpoint });
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message.slice(0, 300) : "Anki sync failed";
}

// Downloads the server's collection into the mirror. Only call while holding
// the user's job slot.
async function downloadInto(userId: string, client: SyncClient) {
  const meta = await client.meta();
  if (!meta.cont) throw new AnkiSyncError(meta.msg || "The sync server refused this client", 400);
  const bytes = await client.download();
  if (bytes.length < 100 || new TextDecoder().decode(bytes.subarray(0, 15)) !== "SQLite format 3") {
    throw new AnkiSyncError("The sync server sent something that isn't an Anki collection", 502);
  }
  const target = mirrorPath(userId);
  const temp = `${target}.tmp`;
  let fileMod = meta.mod;
  try {
    writeFileSync(temp, bytes, { mode: 0o600 });
    Collection.prepare(temp);
    const col = new Collection(temp, true);
    try {
      // Serving a download bumps the server's usn and mod, so the file's own
      // values (not the earlier meta) describe the server now.
      fileMod = col.col().mod;
      col.decks();
    } finally {
      col.close();
    }
    for (const suffix of ["-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
    for (const suffix of ["-wal", "-shm", "-journal"]) rmSync(`${temp}${suffix}`, { force: true });
  }
  return { ...meta, mod: fileMod };
}

function pendingOf(path: string) {
  if (!existsSync(path)) return 0;
  const col = new Collection(path, true);
  try {
    const counts = col.pendingCounts();
    return counts.cards + counts.revlog + counts.notes;
  } finally {
    col.close();
  }
}

export function pendingReviews(userId: string) {
  const path = mirrorPath(userId);
  if (!existsSync(path)) return 0;
  const col = new Collection(path, true);
  try {
    return col.pendingCounts().revlog;
  } finally {
    col.close();
  }
}

export function mirrorBytes(userId: string) {
  const path = mirrorPath(userId);
  return existsSync(path) ? statSync(path).size : 0;
}

// Replaces the mirror with the server's copy. Refuses while web reviews are
// waiting to be pushed unless discardPending is set.
export function startDownload(userId: string, discardPending = false): Promise<void> {
  const account = getAccount(userId);
  if (!account) throw new Error("No Anki account is linked");
  if (!discardPending && pendingOf(mirrorPath(userId)) > 0) {
    throw new Error("Some web reviews haven't reached Anki yet. Sync first, or choose to discard them");
  }
  return exclusive(userId, async () => {
    updateAccount(userId, { status: "downloading", error: null });
    const client = clientFor(account);
    try {
      const meta = await downloadInto(userId, client);
      rememberEndpoint(userId, account, client);
      const now = new Date().toISOString();
      updateAccount(userId, { status: "idle", error: null, server_mod: meta.mod, downloaded_at: now, synced_at: now });
    } catch (error) {
      updateAccount(userId, { status: existsSync(mirrorPath(userId)) ? "error" : "needs_download", error: errorText(error) });
      throw error;
    }
  });
}

// Brings the mirror up to date and pushes pending web reviews.
export function startSync(userId: string): Promise<void> {
  const account = getAccount(userId);
  if (!account) throw new Error("No Anki account is linked");
  return exclusive(userId, async () => {
    const path = mirrorPath(userId);
    const client = clientFor(account);
    updateAccount(userId, { status: "syncing", error: null });
    try {
      if (!existsSync(path)) {
        const meta = await downloadInto(userId, client);
        const now = new Date().toISOString();
        updateAccount(userId, { status: "idle", server_mod: meta.mod, downloaded_at: now, synced_at: now });
        return;
      }
      const meta = await client.meta();
      if (!meta.cont) throw new AnkiSyncError(meta.msg || "The sync server refused this client", 400);
      if (pendingOf(path) === 0) {
        if (meta.mod !== account.server_mod) {
          await downloadInto(userId, client);
          updateAccount(userId, { server_mod: meta.mod, downloaded_at: new Date().toISOString() });
        }
      } else {
        const local = readMirrorCol(path);
        if (meta.scm !== local.scm || meta.empty) {
          updateAccount(userId, {
            status: "conflict",
            error: "Your Anki collection changed in a way that needs a full sync (for example a note type was edited), so the web reviews can't be merged. Download the collection again to continue; reviews done here since the last sync will be lost",
          });
          return;
        }
        await pushReviews(path, client, meta.usn);
        // Load the merged result: any change from other devices, and the
        // server's view of what we just sent.
        try {
          const fresh = await downloadInto(userId, client);
          updateAccount(userId, { server_mod: fresh.mod, downloaded_at: new Date().toISOString() });
        } catch (error) {
          updateAccount(userId, { status: "needs_download", error: `Reviews were saved to Anki, but loading the collection again failed: ${errorText(error)}` });
          return;
        }
      }
      rememberEndpoint(userId, account, client);
      updateAccount(userId, { status: "idle", error: null, synced_at: new Date().toISOString() });
    } catch (error) {
      updateAccount(userId, { status: "error", error: errorText(error) });
      throw error;
    }
  });
}

function readMirrorCol(path: string) {
  const col = new Collection(path, true);
  try {
    return col.col();
  } finally {
    col.close();
  }
}

const CHUNK_SIZE = 250;

interface Pending {
  revlog: RevlogTuple[];
  cards: CardTuple[];
  notes: NoteTuple[];
  leechTag: boolean;
}

// One normal sync that sends the mirror's pending rows. Mirrors Anki's
// NormalSyncer: start, (no local graves), applyChanges, pull chunks, push
// chunks, sanity check, finish. Exported for tests.
export async function pushReviews(path: string, client: SyncClient, serverUsn: number) {
  const col = new Collection(path);
  let started = false;
  try {
    const local = col.col();
    const graves = await client.start(local.usn, false);
    started = true;
    const graveCards = new Set((graves.cards ?? []).map(Number));
    const graveNotes = new Set((graves.notes ?? []).map(Number));
    const graveDecks = new Set((graves.decks ?? []).map(Number));

    const pending = readPending(col, serverUsn);
    const server = await client.applyChanges({ models: [], decks: [[], []], tags: pending.leechTag ? ["leech"] : [] });

    // Pull the server's changes. They're applied by the re-download later;
    // here they only decide what we send and what the counts will be.
    const serverCards = new Map<number, number>(); // id -> mtime
    const serverNotes = new Map<number, number>();
    const serverRevlog = new Set<number>();
    for (let guard = 0; guard < 100_000; guard++) {
      const chunk = await client.chunk();
      for (const row of chunk.cards ?? []) serverCards.set(Number(row[0]), Number(row[4]));
      for (const row of chunk.notes ?? []) serverNotes.set(Number(row[0]), Number(row[3]));
      for (const row of chunk.revlog ?? []) serverRevlog.add(Number(row[0]));
      if (chunk.done) break;
    }

    // Anki's client rule: a newer change from the server replaces a pending
    // local one. Cards and notes deleted on the server are never sent back.
    const cardNote = new Map<number, number>();
    for (const row of col.db.query<{ id: number; nid: number }, []>("SELECT id, nid FROM cards WHERE usn = -1").all()) cardNote.set(row.id, row.nid);
    const cards = pending.cards.filter((row) => {
      const id = row[0];
      if (graveCards.has(id) || graveNotes.has(cardNote.get(id) ?? -1)) return false;
      const serverMod = serverCards.get(id);
      return serverMod === undefined || serverMod <= row[4];
    });
    const notes = pending.notes.filter((row) => {
      if (graveNotes.has(row[0])) return false;
      const serverMod = serverNotes.get(row[0]);
      return serverMod === undefined || serverMod <= row[3];
    });

    // Send in chunks the way Anki does (up to 250 rows each).
    const queues = { revlog: [...pending.revlog], notes, cards: [...cards] };
    for (;;) {
      let limit = CHUNK_SIZE;
      const chunk = { done: false, revlog: [] as RevlogTuple[], cards: [] as CardTuple[], notes: [] as NoteTuple[] };
      while (limit > 0) {
        const before = limit;
        const revlog = queues.revlog.pop();
        if (revlog) (chunk.revlog.push(revlog), limit--);
        const note = queues.notes.pop();
        if (note) (chunk.notes.push(note), limit--);
        const card = queues.cards.pop();
        if (card) (chunk.cards.push(card), limit--);
        if (limit === before) break;
      }
      chunk.done = limit > 0;
      await client.applyChunk(chunk);
      if (chunk.done) break;
    }

    const counts = sanityCounts(col, {
      newCards: [...serverCards.keys()],
      newNotes: [...serverNotes.keys()],
      newRevlog: [...serverRevlog],
      graveCards,
      graveNotes,
      graveDecks,
      models: (server.models ?? []).map((model) => Number(model.id)),
      decks: (server.decks?.[0] ?? []).map((deck) => Number(deck.id)),
      deckConfigs: (server.decks?.[1] ?? []).map((config) => Number(config.id)),
    });
    const check = await client.sanityCheck(counts);
    if (check.status !== "ok") {
      throw new AnkiSyncError("Anki's safety check found the collections out of step, so nothing was saved. Try again after syncing in Anki, or download the collection again", 409);
    }
    const mtime = await client.finish();
    started = false;
    // The server has them now: stop treating them as pending, so a failed
    // re-download can't send them twice.
    col.db.transaction(() => {
      for (const table of ["cards", "notes", "revlog"]) col.db.run(`UPDATE ${table} SET usn = ? WHERE usn = -1`, [serverUsn]);
      col.db.run("UPDATE col SET usn = ?, mod = ?, ls = ?", [serverUsn + 1, mtime, mtime]);
    })();
  } catch (error) {
    if (started) await client.abort();
    throw error;
  } finally {
    col.close();
  }
}

function readPending(col: Collection, serverUsn: number): Pending {
  const revlog = col.db
    .query<RevlogTupleRow, []>("SELECT id, cid, usn, ease, ivl, lastIvl, factor, time, type FROM revlog WHERE usn = -1 ORDER BY id")
    .all()
    .map((row): RevlogTuple => [row.id, row.cid, serverUsn, row.ease, row.ivl, row.lastIvl, row.factor, row.time, row.type]);
  const cards = col.db
    .query<CardTupleRow, []>("SELECT * FROM cards WHERE usn = -1 ORDER BY id")
    .all()
    .map((row): CardTuple => [
      row.id, row.nid, row.did, row.ord, row.mod, serverUsn, row.type, row.queue, row.due,
      row.ivl, row.factor, row.reps, row.lapses, row.left, row.odue, row.odid, row.flags, row.data,
    ]);
  const notes = col.db
    .query<NoteTupleRow, []>("SELECT id, guid, mid, mod, tags, flds, flags, data FROM notes WHERE usn = -1 ORDER BY id")
    .all()
    .map((row): NoteTuple => [row.id, row.guid, row.mid, row.mod, serverUsn, row.tags, row.flds, "", "", row.flags, row.data]);
  const leechTag = notes.some((note) => note[5].split(" ").some((tag) => tag.toLowerCase() === "leech"));
  return { revlog, cards, notes, leechTag };
}

interface RevlogTupleRow { id: number; cid: number; ease: number; ivl: number; lastIvl: number; factor: number; time: number; type: number }
interface CardTupleRow {
  id: number; nid: number; did: number; ord: number; mod: number; type: number; queue: number; due: number; ivl: number;
  factor: number; reps: number; lapses: number; left: number; odue: number; odid: number; flags: number; data: string;
}
interface NoteTupleRow { id: number; guid: string; mid: number; mod: number; tags: string; flds: string; flags: number; data: string }

interface ServerSide {
  newCards: number[];
  newNotes: number[];
  newRevlog: number[];
  graveCards: Set<number>;
  graveNotes: Set<number>;
  graveDecks: Set<number>;
  models: number[];
  decks: number[];
  deckConfigs: number[];
}

// What the server's collection will hold once the sync is applied, computed
// from the mirror plus the server's changes (the server compares these to
// its own counts; due counts and graves are ignored).
export function sanityCounts(col: Collection, server: ServerSide): SanityCounts {
  const ids = (sql: string) => new Set(col.db.query<{ id: number }, []>(sql).all().map((row) => row.id));
  const count = (local: Set<number>, added: number[], removed: Set<number>) => {
    let total = local.size;
    for (const id of new Set(added)) if (!local.has(id) && !removed.has(id)) total++;
    for (const id of removed) if (local.has(id)) total--;
    return total;
  };
  const cards = ids("SELECT id FROM cards");
  const notes = ids("SELECT id FROM notes");
  // Cards of deleted notes go with them.
  const cardsOfGraveNotes = new Set(
    col.db.query<{ id: number; nid: number }, []>("SELECT id, nid FROM cards").all().filter((row) => server.graveNotes.has(row.nid)).map((row) => row.id),
  );
  const removedCards = new Set([...server.graveCards, ...cardsOfGraveNotes]);
  const revlog = col.db.query<{ n: number }, []>("SELECT count(*) AS n FROM revlog").get()!.n;
  const revlogIds = server.newRevlog.length ? ids("SELECT id FROM revlog") : new Set<number>();
  return {
    counts: [0, 0, 0],
    cards: count(cards, server.newCards, removedCards),
    notes: count(notes, server.newNotes, server.graveNotes),
    revlog: revlog + new Set(server.newRevlog.filter((id) => !revlogIds.has(id))).size,
    graves: 0,
    models: count(ids("SELECT id FROM notetypes NOT INDEXED"), server.models, new Set()),
    decks: count(ids("SELECT id FROM decks NOT INDEXED"), server.decks, server.graveDecks),
    deckConfig: count(ids("SELECT id FROM deck_config NOT INDEXED"), server.deckConfigs, new Set()),
  };
}

// Used when unlinking: nothing to tell the server, just forget local state.
export function forgetMirror(userId: string) {
  removeMirrorFiles(userId);
}
