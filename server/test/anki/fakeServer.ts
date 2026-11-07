// An in-memory stand-in for an Anki sync server, speaking protocol v11 over a
// Fetcher. It keeps a real collection file and applies what clients send, so
// tests check the rows that land and the sanity counts, like Anki's server would.
import { Database } from "bun:sqlite";
import { copyFileSync, readFileSync } from "node:fs";
import type { Fetcher } from "../../src/anki/protocol";

export interface FakeServer {
  fetcher: Fetcher;
  path: string;
  calls: string[];
  // Make the next call to this method fail with the status.
  failNext: Map<string, number>;
  db(): Database;
  meta(): { usn: number; mod: number; scm: number };
}

export function fakeServer(path: string, account = { username: "tester", password: "secret-pass", key: "hostkey-123" }): FakeServer {
  const calls: string[] = [];
  const failNext = new Map<string, number>();
  let backup: string | null = null;
  let minUsn = 0;
  let pendingChunks: { done: boolean; cards: unknown[]; notes: unknown[]; revlog: unknown[] } | null = null;
  const open = () => new Database(path, { strict: true });

  const col = () => {
    const db = open();
    try {
      return db.query<{ usn: number; mod: number; scm: number }, []>("SELECT usn, mod, scm FROM col").get()!;
    } finally {
      db.close();
    }
  };
  const reply = (value: unknown, status = 200) =>
    new Response(status === 200 ? Bun.zstdCompressSync(new TextEncoder().encode(JSON.stringify(value))) : String(value), { status });

  const handle = (method: string, body: Record<string, unknown>, key: string): Response => {
    if (method === "hostKey") {
      return body.u === account.username && body.p === account.password ? reply({ key: account.key }) : reply("invalid user/pass", 403);
    }
    if (key !== account.key) return reply("invalid key", 403);
    const db = open();
    try {
      switch (method) {
        case "meta": {
          const { usn, mod, scm } = col();
          return reply({ mod, scm, usn, ts: Math.floor(Date.now() / 1000), msg: "", cont: true, hostNum: 0, empty: false, media_usn: 0 });
        }
        case "download": {
          // Like Anki: serving a download bumps the usn and mod.
          db.run("UPDATE col SET usn = usn + 1, mod = mod + 1");
          db.close();
          return new Response(Bun.zstdCompressSync(readFileSync(path)));
        }
        case "start": {
          backup = `${path}.backup`;
          db.close();
          copyFileSync(path, backup);
          minUsn = Number(body.minUsn);
          const reopened = open();
          try {
            const graves = { cards: [] as number[], notes: [] as number[], decks: [] as number[] };
            for (const row of reopened.query<{ oid: number; type: number }, [number]>("SELECT oid, type FROM graves WHERE usn >= ?").all(minUsn)) {
              (row.type === 0 ? graves.cards : row.type === 1 ? graves.notes : graves.decks).push(row.oid);
            }
            const cards = reopened.query("SELECT * FROM cards WHERE usn >= ?").values(minUsn);
            const notes = reopened.query("SELECT * FROM notes WHERE usn >= ?").values(minUsn);
            const revlog = reopened.query("SELECT * FROM revlog WHERE usn >= ?").values(minUsn);
            pendingChunks = { done: true, cards, notes, revlog };
            return reply(graves);
          } finally {
            reopened.close();
          }
        }
        case "applyChanges":
          return reply({ models: [], decks: [[], []], tags: [] });
        case "chunk": {
          const chunk = pendingChunks ?? { done: true, cards: [], notes: [], revlog: [] };
          pendingChunks = null;
          return reply(chunk);
        }
        case "applyChunk": {
          const chunk = body.chunk as { revlog?: unknown[][]; cards?: unknown[][]; notes?: unknown[][] };
          db.transaction(() => {
            for (const row of chunk.revlog ?? []) db.run("INSERT OR IGNORE INTO revlog VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", row as never);
            for (const row of chunk.cards ?? []) db.run("INSERT OR REPLACE INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", row as never);
            for (const row of chunk.notes ?? []) {
              const values = [...row];
              values[7] = String(values[6]).split("\x1f")[0];
              values[8] = 0;
              db.run("INSERT OR REPLACE INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", values as never);
            }
          })();
          return reply(null);
        }
        case "sanityCheck2": {
          const client = body.client as number[];
          const count = (table: string) => db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()!.n;
          const server = [count("cards"), count("notes"), count("revlog"), count("notetypes"), count("decks"), count("deck_config")];
          const sent = [client[1], client[2], client[3], client[5], client[6], client[7]];
          return reply({ status: JSON.stringify(server) === JSON.stringify(sent) ? "ok" : "bad", c: client, s: server });
        }
        case "finish": {
          const mod = Date.now();
          db.run("UPDATE col SET usn = usn + 1, mod = ?", [mod]);
          backup = null;
          return reply(mod);
        }
        case "abort": {
          if (backup) {
            db.close();
            copyFileSync(backup, path);
            backup = null;
          }
          return reply(null);
        }
        default:
          return reply(`unknown method ${method}`, 404);
      }
    } finally {
      try {
        db.close();
      } catch {
        // already closed
      }
    }
  };

  const fetcher: Fetcher = async (input, init) => {
    const method = new URL(input).pathname.split("/").at(-1)!;
    calls.push(method);
    const failure = failNext.get(method);
    if (failure) {
      failNext.delete(method);
      return new Response("injected failure", { status: failure });
    }
    const header = JSON.parse(new Headers(init.headers).get("anki-sync") ?? "{}") as { k?: string };
    const raw = new Uint8Array(await new Response(init.body).arrayBuffer());
    const body = raw.length ? (JSON.parse(new TextDecoder().decode(Bun.zstdDecompressSync(raw))) as Record<string, unknown>) : {};
    return handle(method, body, header.k ?? "");
  };

  return {
    fetcher,
    path,
    calls,
    failNext,
    db: open,
    meta: col,
  };
}
