import { describe, expect, test } from "bun:test";
import { callTool, rpc } from "./mcpClient";
import { readLibrary } from "../../src/agent/ops";
import { createAgentToken } from "../../src/agent/tokens";
import { makeUser } from "../helpers";

describe("MCP endpoint", () => {
  test("rejects requests without a valid token", async () => {
    expect((await rpc(null, "tools/list")).status).toBe(401);
    expect((await rpc("hla_bogus", "tools/list")).status).toBe(401);
  });

  test("initialize and list tools", async () => {
    const { secret } = createAgentToken(makeUser().id, "mcp");
    const init = await rpc(secret, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(((await init.json()) as any).result.serverInfo.name).toBe("halolesson");
    const list = (await (await rpc(secret, "tools/list")).json()) as { result: { tools: Array<{ name: string }> } };
    expect(list.result.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["hl_put_skill", "hl_get_skill", "hl_find_exercises", "hl_patch_exercises", "hl_add_exercises", "hl_delete_exercises", "hl_lint", "hl_create_upload_link", "hl_create_download_link"]));
  });

  test("tools build a subject end to end", async () => {
    const user = makeUser();
    const { secret } = createAgentToken(user.id, "mcp");
    const subject = await callTool(secret, "hl_put_subject", { subject: { name: "Chem" } });
    const unit = await callTool(secret, "hl_put_unit", { unit: { subjectId: subject.data.result.id, title: "Moles" } });
    const skill = await callTool(secret, "hl_put_skill", {
      skill: { unitId: unit.data.result.id, title: "Molar mass", exercises: [{ type: "free_text", prompt: "H2O?", answers: ["18", "18 g/mol"] }] },
    });
    expect(skill.isError).toBe(false);
    const read = await callTool(secret, "hl_get_subject", { subjectId: subject.data.result.id });
    expect(read.data.units[0].skills[0].exercises[0].answers).toEqual(["18", "18 g/mol"]);
    expect(readLibrary(user.id).subjects).toHaveLength(1);
  });

  test("hl_edit_cheatsheet appends and replaces in place", async () => {
    const user = makeUser();
    const { secret } = createAgentToken(user.id, "mcp");
    const subject = await callTool(secret, "hl_put_subject", { subject: { name: "Math" } });
    const unit = await callTool(secret, "hl_put_unit", { unit: { subjectId: subject.data.result.id, title: "Rules" } });
    const skill = await callTool(secret, "hl_put_skill", { skill: { unitId: unit.data.result.id, title: "Quotient", cheatsheet: "one" } });
    const skillId = skill.data.result.id;
    expect((await callTool(secret, "hl_edit_cheatsheet", { skillId, append: "two" })).isError).toBe(false);
    expect((await callTool(secret, "hl_edit_cheatsheet", { skillId, find: "one", replace: "1" })).isError).toBe(false);
    const read = await callTool(secret, "hl_get_subject", { subjectId: subject.data.result.id });
    expect(read.data.units[0].skills[0].cheatsheet).toBe("1\n\ntwo");
    expect(await callTool(secret, "hl_edit_cheatsheet", { skillId, find: "nope", replace: "x" })).toMatchObject({ isError: true, data: { code: "INVALID" } });
  });

  test("errors come back as tool errors with a code", async () => {
    const { secret } = createAgentToken(makeUser().id, "mcp");
    const missing = await callTool(secret, "hl_get_subject", { subjectId: "nope" });
    expect(missing).toMatchObject({ isError: true, data: { code: "NOT_FOUND" } });
    const badKind = await callTool(secret, "hl_delete", { kind: "planet", id: "x" });
    expect(badKind).toMatchObject({ isError: true, data: { code: "UNKNOWN_OP" } });
  });

  test("library tools organise, trash and restore, but never delete for good", async () => {
    const { secret } = createAgentToken(makeUser().id, "mcp");
    const names = ((await (await rpc(secret, "tools/list")).json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["hl_put_folder", "hl_move", "hl_archive", "hl_trash", "hl_restore"]));
    const folder = (await callTool(secret, "hl_put_folder", { folder: { name: "Languages" } })).data.result.id as string;
    const subject = (await callTool(secret, "hl_put_subject", { subject: { name: "French", folderId: folder, icon: "language" } })).data.result.id as string;
    await callTool(secret, "hl_trash", { kind: "subject", id: subject });
    const library = (await callTool(secret, "hl_get_library")).data as any;
    expect(library.subjects[0]).toMatchObject({ id: subject, folderId: folder, icon: "language", state: "trashed" });
    await callTool(secret, "hl_restore", { kind: "subject", id: subject });
    expect(((await callTool(secret, "hl_get_library")).data as any).subjects[0].state).toBe("active");
    expect((await callTool(secret, "hl_archive", { kind: "planet", id: subject })).isError).toBe(true);
  });
});
