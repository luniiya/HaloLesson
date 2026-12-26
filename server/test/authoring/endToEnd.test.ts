import { expect, test } from "bun:test";
import { createAgentToken } from "../../src/agent/tokens";
import { db } from "../../src/db";
import { answerSession, startSession } from "../../src/practice";
import { receiveUpload, sendDownload } from "../../src/transfers";
import { authoringFixture, question } from "../agent/authoringFixture";
import { callTool } from "../agent/mcpClient";

test("MCP edits one exercise in a large skill and guards replacement", async () => {
  const { userId, subjectId, skillId } = authoringFixture([]);
  const { secret } = createAgentToken(userId, "mcp");
  const call = (name: string, args: Record<string, unknown>) => callTool(secret, "hl_" + name, args).then(r => r.data);
  const skill = { id: skillId, authorNotes: { skill: "Plan" }, exercises: Array.from({ length: 60 }, (_, i) => ({ ...question, prompt: String(i) })) };
  const saved = await call("put_skill", { skill });
  expect(saved.result.exercises).toHaveLength(60);
  const id = saved.result.exerciseIds[0];
  const session = startSession(userId, skillId);
  expect(session.queue.map(q => q.id)).toEqual(saved.result.exerciseIds);
  expect(JSON.stringify(session)).not.toContain("Plan");
  for (const exercise of session.queue) {
    expect(answerSession(userId, session.id, exercise.id, "Value").correct).toBe(true);
  }
  const attempts = () => db.query("SELECT * FROM attempts WHERE user_id = ? ORDER BY exercise_id").all(userId);
  const history = attempts();
  expect(history).toHaveLength(60);
  const before = await call("get_skill", { skillId, limit: 100 });
  expect(before.skill.authorNotes).toEqual({ skill: "Plan" });
  expect((await call("patch_exercises", { exercises: [{ id, prompt: "Fixed" }] })).result.exercises[0].id).toBe(id);
  const after = await call("find_exercises", { subjectId, limit: 100 });
  expect(attempts()).toEqual(history);
  expect(after.exercises.slice(1)).toEqual(before.exercises.slice(1));
  expect(after.exercises[0].prompt).toBe("Fixed");
  expect(await call("put_skill", { skill: { id: skillId, exercises: [after.exercises[0]] } })).toMatchObject({ code: "WOULD_DELETE", wouldDeleteCount: 59 });
  const outline = await call("get_subject", { subjectId, view: "outline" });
  expect(outline.units[0].skills[0].tierCounts.easy).toBe(60);
  expect(JSON.stringify(outline)).not.toContain("Plan");
  expect(outline.units[0].skills[0]).not.toHaveProperty("exercises");
  expect((await call("lint", { skillId })).checked).toBe(60);
  const added = await call("add_exercises", { skillId, exercises: [question] });
  const remove = { ids: [added.result.exercises[0].id] };
  expect((await call("delete_exercises", { ...remove, dryRun: "true" })).code).toBe("INVALID");
  expect((await call("delete_exercises", remove)).result.exercises).toHaveLength(1);
  const replacement = { skill: { id: skillId, exercises: [after.exercises[0]] }, replace: true };
  expect((await call("put_skill", { ...replacement, dryRun: true })).dryRun).toBe(true);
  expect(attempts()).toEqual(history);
  expect((await call("put_skill", replacement)).result.exerciseIds).toEqual([id]);
  expect(attempts()).toHaveLength(1);
});

test("MCP one-time links support preview and dry-run before consuming an upload", async () => {
  const { userId, subjectId } = authoringFixture();
  const { secret } = createAgentToken(userId, "mcp");
  const download = (await callTool(secret, "hl_create_download_link", { subjectId, format: "json" })).data;
  const upload = (await callTool(secret, "hl_create_upload_link")).data;
  const token = (url: string) => new URL(url).pathname.split("/").pop()!;
  const file = await sendDownload(token(download.url)).text();
  expect(() => sendDownload(token(download.url))).toThrow("already used");
  const put = () => receiveUpload(token(upload.url), new Request(upload.url, { method: "PUT", body: file }));
  await put();
  await expect(put()).rejects.toThrow("already used");
  const args = { uploadId: upload.uploadId };
  expect((await callTool(secret, "hl_preview_import", { ...args, file: {} })).data.code).toBe("INVALID");
  expect((await callTool(secret, "hl_preview_import", args)).data.items).toHaveLength(1);
  expect((await callTool(secret, "hl_import", { ...args, dryRun: true })).data.dryRun).toBe(true);
  expect((await callTool(secret, "hl_import", args)).data.result.exerciseCount).toBe(1);
  expect((await callTool(secret, "hl_preview_import", args)).data.code).toBe("NOT_FOUND");
});
