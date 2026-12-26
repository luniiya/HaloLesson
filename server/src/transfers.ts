import { MAX_IMPORT_BYTES } from "@halolesson/shared";
import { buildExport, parseImport } from "./dataExport";
import { db } from "./db";
import { AgentError } from "./errors";
import { record, text } from "./exerciseInput";
import { readUpload, toHalolesson } from "./halolessonFile";
import { subjectState } from "./library";

export interface TransferLink { url: string; method: "PUT" | "GET"; uploadId?: string; expiresAt: string; example: string }

const hash = (token: string) => new Bun.CryptoHasher("sha256").update(token).digest("hex");
const expires = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const invalid = () => new AgentError("This link is invalid, expired or already used", 404, "NOT_FOUND");

export function purgeTransfers(): void {
  db.run("DELETE FROM transfers WHERE expires_at <= ? OR (kind = 'export' AND used_at IS NOT NULL)", [new Date().toISOString()]);
}

export function createTransfer(auth: { userId: string; tokenId: string }, origin: string, input: unknown): TransferLink {
  purgeTransfers();
  const { kind, subjectId, format = "halolesson" } = record(input, "Transfer");
  if (kind !== "import" && kind !== "export") throw new Error("kind must be import or export");
  if (format !== "json" && format !== "halolesson") throw new Error("format must be json or halolesson");
  const subject = subjectId === undefined ? null : text(subjectId, "subjectId", 100, true);
  if (subject) {
    const state = subjectState(auth.userId, subject);
    if (!state || state === "trashed") throw new Error("Subject not found");
  }
  const id = crypto.randomUUID();
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const expiresAt = expires(15);
  const result = db.run(`INSERT INTO transfers (id, token_hash, user_id, agent_token_id, kind, subject_id, format, created_at, expires_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM transfers WHERE user_id = ? AND used_at IS NULL) < 5`,
    [id, hash(token), auth.userId, auth.tokenId, kind, subject, format, new Date().toISOString(), expiresAt, auth.userId]);
  if (!result.changes) throw new Error("You can have at most 5 open transfers");
  const url = `${origin.replace(/\/$/, "")}/api/transfers/${token}`;
  return kind === "import"
    ? { url, expiresAt, method: "PUT", uploadId: id, example: `curl --fail-with-body -T subject.json '${url}'` }
    : { url, expiresAt, method: "GET", example: `curl --fail-with-body -o export.${format} '${url}'` };
}

interface Transfer { id: string; user_id: string; subject_id: string | null; format: string }

function lookup(token: string, kind: string): Transfer {
  const row = db.query<Transfer, [string, string, string]>(`SELECT id, user_id, subject_id, format FROM transfers
    WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?`).get(hash(token), kind, new Date().toISOString());
  if (!row) throw invalid();
  return row;
}

// Recheck expiry and single use after any asynchronous body reads.
function claim(id: string, data?: Uint8Array) {
  const now = new Date().toISOString();
  const expiresAt = data ? expires(60) : now;
  const result = db.run("UPDATE transfers SET used_at = ?, data = ?, expires_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?",
    [now, data ?? null, expiresAt, id, now]);
  if (!result.changes) throw invalid();
  return expiresAt;
}

export async function receiveUpload(token: string, req: Request): Promise<{ uploadId: string; bytes: number; items: number; expiresAt: string }> {
  if (req.method !== "PUT") throw invalid();
  const { id } = lookup(token, "import");
  const tooLarge = "Import files must be 10 MB or smaller";
  if (Number(req.headers.get("content-length")) > MAX_IMPORT_BYTES) throw new Error(tooLarge);
  if (!req.body) throw new Error("Missing file");
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  for await (const chunk of req.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_IMPORT_BYTES) throw new Error(tooLarge);
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks, bytes);
  const items = parseImport(readUpload(data)).subjects.length;
  return { uploadId: id, bytes, items, expiresAt: claim(id, data) };
}

export function sendDownload(token: string): Response {
  const row = lookup(token, "export");
  const file = buildExport(row.user_id, row.subject_id ?? undefined);
  const json = row.format === "json";
  const response = new Response(json ? JSON.stringify(file, null, 2) : Buffer.from(toHalolesson(file)), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": json ? "application/json" : "application/zip",
      "Content-Disposition": `attachment; filename="export.${row.format}"`,
    },
  });
  claim(row.id);
  return response;
}

export function readTransferUpload(userId: string, uploadId: string): unknown {
  const row = db.query<{ data: Uint8Array }, [string, string, string]>(`SELECT data FROM transfers
    WHERE user_id = ? AND id = ? AND kind = 'import' AND data IS NOT NULL AND expires_at > ?`)
    .get(userId, uploadId, new Date().toISOString());
  if (!row) throw new Error("Upload not found");
  return readUpload(row.data);
}

export function finishUpload(userId: string, uploadId: string): void {
  const deleted = db.run("DELETE FROM transfers WHERE user_id = ? AND id = ? AND data IS NOT NULL AND expires_at > ?",
    [userId, uploadId, new Date().toISOString()]);
  if (!deleted.changes) throw new Error("Upload not found");
}
