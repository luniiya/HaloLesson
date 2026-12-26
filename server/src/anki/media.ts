import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, extname } from "node:path";
import { unzipSync } from "fflate";
import { db } from "../db";
import { Collection } from "./collection";
import type { SyncClient } from "./protocol";
import { getAccount, mirrorPath } from "./store";
import { stripped } from "./text";

const maxFile = 100 * 1024 ** 2;
const maxUser = 2 * 1024 ** 3;
const valid = (name: string) => !!name && !/[/\\:\x00-\x1f]|^\.\.?$/.test(name);
const folder = (userId: string) => mirrorPath(userId).replace(/\.anki2$/, ".media");

db.exec(
  "CREATE TABLE IF NOT EXISTS anki_media (user_id TEXT REFERENCES anki_accounts(user_id) ON DELETE CASCADE,name TEXT, remote TEXT, sha TEXT, PRIMARY KEY(user_id,name));" +
    "CREATE TABLE IF NOT EXISTS anki_media_cursor (user_id TEXT PRIMARY KEY REFERENCES anki_accounts(user_id) ON DELETE CASCADE,usn INTEGER)",
);

export function rewriteMedia(html: string, names?: Set<string>) {
  function url(raw: string) {
    let name = stripped(raw);
    try {
      name = decodeURIComponent(name);
    } catch {
      /* literal % */
    }
    if (!valid(name) || name.includes("{{") || name.startsWith("#")) return raw;
    names?.add(name.normalize());
    return "/api/anki/media/" + encodeURIComponent(name).replaceAll("'", "%27");
  }
  if (/<(?:img|audio|video|source|object|embed)\b/i.test(html)) {
    html = new HTMLRewriter()
      .on("img,audio,video,source,object,embed", {
        element(el) {
          for (const attr of ["src", "poster", "data"]) {
            const value = el.getAttribute(attr);
            if (!value) continue;
            const path = url(value);
            if (path !== value) el.setAttribute(attr, path);
          }
        },
      })
      .transform(html);
  }
  return html.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (_, quote, name) => "url(" + quote + url(name.trim()) + quote + ")");
}

function references(userId: string) {
  const col = new Collection(mirrorPath(userId), true);
  const names = new Set<string>();
  function scan(html: string) {
    rewriteMedia(html, names);
    for (const m of html.matchAll(/\[sound:([^\]]+)\]/gi)) names.add(stripped(m[1]).normalize());
  }
  try {
    for (const row of col.db.query<{ flds: string }, []>("SELECT flds FROM notes").iterate()) scan(row.flds);
    for (const type of col.notetypes().values()) {
      scan(type.css);
      for (const t of type.templates) {
        scan(t.qfmt);
        scan(t.afmt);
      }
    }
    return names;
  } finally {
    col.close();
  }
}

type Entry = { name: string; remote: string; sha: string };
const active = new Map<string, symbol>();
// A separate best-effort job. Never propagate media failures to collection sync.
export async function syncMedia(userId: string, client: SyncClient): Promise<void> {
  const token = Symbol();
  active.set(userId, token);
  try {
    const account = getAccount(userId);
    if (!account) return;
    function check() {
      if (active.get(userId) !== token || getAccount(userId)?.host_key_enc !== account?.host_key_enc)
        throw new Error("Media sync superseded");
    }
    // SyncClient resolves relative URLs under /sync/. Reuse its session and zstd framing.
    async function request<T>(method: "begin" | "mediaChanges", body: object) {
      const result = await client.json<{ data: T; err: string }>("../msync/" + method, body);
      check();
      if (result.err) throw new Error(result.err);
      return result.data;
    }
    const { usn } = await request<{ usn: number }>("begin", { v: "HaloLesson" });
    let lastUsn = db.query<{ usn: number }, [string]>("SELECT usn FROM anki_media_cursor WHERE user_id=?").get(userId)?.usn ?? 0;
    if (usn < lastUsn) {
      db.run("DELETE FROM anki_media WHERE user_id=?", [userId]);
      lastUsn = 0;
    }
    while (true) {
      const changes = await request<[string, number, string][]>("mediaChanges", { lastUsn });
      if (!changes.length) break;
      const previous = lastUsn;
      db.transaction(() => {
        for (const [remote, id, hash] of changes) {
          if (!Number.isSafeInteger(id) || id <= previous) throw new Error("Invalid media cursor");
          lastUsn = Math.max(lastUsn, id);
          if (!valid(remote)) continue;
          const name = remote.normalize();
          if (!hash) db.run("DELETE FROM anki_media WHERE user_id=? AND name=?", [userId, name]);
          else if (/^[a-f0-9]{40}$/i.test(hash))
            db.run("INSERT OR REPLACE INTO anki_media VALUES (?,?,?,?)", [userId, name, remote, hash.toLowerCase()]);
        }
        db.run("INSERT OR REPLACE INTO anki_media_cursor VALUES (?,?)", [userId, lastUsn]);
      })();
    }
    await downloadReferenced(userId, client, check);
  } catch (error) {
    if (active.get(userId) === token) console.warn("Anki media sync failed", error instanceof Error ? error.name : "error");
  } finally {
    if (active.get(userId) === token) active.delete(userId);
  }
}

async function downloadReferenced(userId: string, client: SyncClient, check: () => void) {
  const wanted = references(userId);
  const entries = db
    .query<Entry, [string]>("SELECT name,remote,sha FROM anki_media WHERE user_id=?")
    .all(userId)
    .filter((e) => wanted.has(e.name));
  const hashes = new Set(entries.map((e) => e.sha));
  const dir = folder(userId);
  mkdirSync(dir, { recursive: true });
  let size = 0;
  for (const file of readdirSync(dir)) {
    const path = join(dir, file);
    if (!hashes.has(file)) rmSync(path, { force: true });
    else size += statSync(path).size;
  }
  const missing = entries.filter((e) => !existsSync(join(dir, e.sha)));
  while (missing.length && size < maxUser) {
    const requested = missing.splice(0, 25);
    const batch = new Map(requested.map((e) => [e.remote, e.sha]));
    const zip = await client.raw("../msync/downloadFiles", { files: [...batch.keys()] });
    check();
    const meta = unzipSync(zip, { filter: (f) => f.name === "_meta" && f.originalSize <= 1024 * 1024 })._meta;
    const mapping = JSON.parse(new TextDecoder().decode(meta));
    // Large files can cause Anki to return only a prefix of the batch.
    const returned = new Set<string>();
    for (const [key, name] of Object.entries(mapping)) {
      const sha = typeof name === "string" && batch.get(name);
      if (typeof name === "string" && sha) returned.add(name);
      if (!sha || !/^\d+$/.test(key) || existsSync(join(dir, sha))) continue;
      const bytes = unzipSync(zip, { filter: (f) => f.name === key && f.originalSize <= Math.min(maxFile, maxUser - size) })[key];
      if (!bytes || bytes.length > maxFile || size + bytes.length > maxUser || Bun.SHA1.hash(bytes, "hex") !== sha) continue;
      writeFileSync(join(dir, sha), bytes, { flag: "wx" });
      size += bytes.length;
    }
    if (returned.size && returned.size < batch.size) {
      for (const entry of requested) if (!returned.has(entry.remote)) missing.push(entry);
    }
  }
}

const types = new Map(
  Object.entries({
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    avif: "image/avif",
    svg: "image/svg+xml",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    m4a: "audio/mp4",
    flac: "audio/flac",
    mp4: "video/mp4",
    webm: "video/webm",
    ttf: "font/ttf",
    otf: "font/otf",
    woff: "font/woff",
    woff2: "font/woff2",
  }),
);

export function mediaResponse(userId: string, name: string): Response {
  const row =
    valid(name) &&
    db.query<{ sha: string }, [string, string]>("SELECT sha FROM anki_media WHERE user_id=? AND name=?").get(userId, name.normalize());
  if (!row || !/^[a-f0-9]{40}$/.test(row.sha)) return new Response(null, { status: 404 });
  const path = join(folder(userId), row.sha);
  if (!existsSync(path)) return new Response(null, { status: 404 });
  const type = types.get(extname(name).slice(1).toLowerCase());
  const headers = new Headers({
    "Content-Type": type ?? "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-cache",
  });
  if (!type || type === "image/svg+xml") headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  return new Response(Bun.file(path), { headers });
}
