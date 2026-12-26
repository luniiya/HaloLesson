import { expect, test } from "bun:test";
import { MAX_IMPORT_BYTES } from "@halolesson/shared";
import { commit, readImportPreview } from "../../src/agent/ops";
import { createAgentToken, revokeAgentToken } from "../../src/agent/tokens";
import { buildExport, parseImport } from "../../src/dataExport";
import { db } from "../../src/db";
import { readUpload } from "../../src/halolessonFile";
import { createTransfer, readTransferUpload, receiveUpload, sendDownload } from "../../src/transfers";
import { makeUser } from "../helpers";
import { choice, lesson } from "../practice/lesson";

const origin = "https://example.test";
const body = JSON.stringify({ subject: { name: "Study" }, units: [] });
const invalid = "This link is invalid, expired or already used";

function agent(userId = makeUser().id) {
  const tokenId = createAgentToken(userId, "test").token.id;
  function link(input: object = { kind: "import" }) {
    const result = createTransfer({ userId, tokenId }, origin, input);
    const token = result.url.split("/").pop()!;
    const put = (data: BodyInit = body, headers = {}) =>
      receiveUpload(token, new Request(result.url, { method: "PUT", body: data, headers }));
    return { ...result, token, put };
  }
  return { link, userId, tokenId };
}

test("upload survives preview, failure and dry run, then is consumed by a real import", async () => {
  const { userId, link } = agent();
  const { put, uploadId, token } = link();
  expect(() => sendDownload(token)).toThrow(invalid);
  await expect(put("{}")).rejects.toThrow();
  const result = await put();
  expect(result).toEqual({ uploadId: uploadId!, bytes: body.length, items: 1, expiresAt: expect.any(String) });
  expect(Date.parse(result.expiresAt) - Date.now()).toBeGreaterThan(59 * 60_000);
  await expect(put()).rejects.toThrow(invalid);
  expect(() => readTransferUpload(makeUser().id, uploadId!)).toThrow("not found");
  expect(readImportPreview(userId, { uploadId }).items).toHaveLength(1);
  const command = { op: "importFile", uploadId };
  expect(() => commit(userId, { command: { ...command, choices: ["skip"] } })).toThrow();
  commit(userId, { command, dryRun: true });
  expect(buildExport(userId).subjects).toHaveLength(0);
  commit(userId, { command });
  expect(buildExport(userId).subjects).toHaveLength(1);
  expect(() => readTransferUpload(userId, uploadId!)).toThrow("not found");
});

test("reject oversized headers and bodies before claiming, then allow one concurrent winner", async () => {
  const { put, token, url } = agent().link();
  await expect(receiveUpload(token, new Request(url, { method: "POST" }))).rejects.toThrow(invalid);
  await expect(put(body, { "content-length": String(MAX_IMPORT_BYTES + 1) })).rejects.toThrow("10 MB");
  await expect(put(new Uint8Array(MAX_IMPORT_BYTES + 1), { "content-length": "1" })).rejects.toThrow("10 MB");
  const results = await Promise.allSettled([put(), put()]);
  expect(results.map(r => r.status).sort()).toEqual(["fulfilled", "rejected"]);
});

test("expiry, open limit, token revocation and pending uploads", async () => {
  const { link, userId, tokenId } = agent();
  const expired = link();
  expect(Date.parse(expired.expiresAt) - Date.now()).toBeGreaterThan(14 * 60_000);
  const pending = link();
  for (let i = 0; i < 3; i++) link();
  expect(() => link()).toThrow("5 open");
  db.run("UPDATE transfers SET expires_at = '2000-01-01' WHERE id = ?", [expired.uploadId!]);
  await expect(expired.put()).rejects.toThrow(invalid);
  const fresh = link();
  await pending.put();
  revokeAgentToken(userId, tokenId);
  await expect(fresh.put()).rejects.toThrow(invalid);
  expect(() => readTransferUpload(userId, pending.uploadId!)).toThrow("not found");
});

test("download once in either format, then upload and parse the same bytes", async () => {
  const { userId, subjectId } = lesson([choice("q")], { authorNotes: { skill: "secret" } });
  const { link } = agent(userId);
  for (const format of ["halolesson", "json"]) {
    const { token, put } = link({ kind: "export", subjectId, format });
    await expect(put()).rejects.toThrow(invalid);
    const response = sendDownload(token);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const bytes = await response.bytes();
    expect(bytes[0]).toBe(format === "json" ? 123 : 80);
    expect(JSON.stringify(readUpload(bytes))).not.toContain("secret");
    expect(() => sendDownload(token)).toThrow(invalid);
    const upload = await link().put(Buffer.from(bytes));
    expect(parseImport(readTransferUpload(userId, upload.uploadId)).subjects[0]!.id).toBe(subjectId);
  }
});
