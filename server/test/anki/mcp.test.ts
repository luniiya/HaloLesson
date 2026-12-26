import { test, expect } from "bun:test";
import { copyFileSync } from "node:fs";
import { ankiRest, authorRoutes } from "../../src/agent/anki";
import { createAgentToken } from "../../src/agent/tokens";
import { withAnkiEvents, saveAccount, mirrorPath } from "../../src/anki/store";
import { eventStream, notifyLibrary, libraryRevision } from "../../src/events";
import { makeUser } from "../helpers";
import { buildCollection, DECK_ID } from "./fixture";
import { callTool, toolNames } from "./mcp";

function setup() {
  const { id } = makeUser();
  saveAccount(id, "test", "http://anki.test/", "fake");
  copyFileSync(buildCollection({ notes: [] }).path, mirrorPath(id));
  const { secret } = createAgentToken(id, "author");
  return { id, secret };
}

test("all ten MCP tools and both sets of REST handlers, isolated without library revisions", async () => {
  const { id, secret } = setup();
  const other = setup();
  const revision = libraryRevision(id);
  const names = await toolNames(secret);
  for (const op of ["answer", "undo", "sync", "download", "link", "unlink"]) expect(names).not.toContain("hl_anki_" + op);
  const basic = { deck: DECK_ID, notetype: "Basic" };
  for (const mode of ["mcp", "agent", "web"]) {
    const web = mode === "web",
      prefix = web ? "/api/anki" : "/api/agent/anki";
    const routes = authorRoutes(
      prefix,
      (op) => async (req) => Response.json(await ankiRest(id, op, req, web)),
      async () => new Response(),
    );
    const run = async (op: string, method: string, path: string, input: Record<string, unknown> = {}) => {
      if (mode === "mcp") {
        const r = await callTool(secret, "hl_anki_" + op, input);
        expect(r.isError).toBe(false);
        return r.data;
      }
      const req = new Request("http://test" + prefix + path + (method === "GET" ? "?q=" + (input.query ?? "") : ""), {
        method,
        body: method === "GET" ? undefined : JSON.stringify(input),
      });
      const handler = routes[prefix + path][method as "GET" | "PATCH" | "POST"]!;
      return (await (await handler(req)).json()) as Record<string, any>;
    };
    expect((await run("list_notetypes", "GET", "/notetypes")).length).toBeGreaterThan(0);
    const deck = (await run("create_deck", "POST", "/decks", { name: "Nested::" + mode })).deckId;
    const args = { ...basic, fields: { Front: mode }, requestId: crypto.randomUUID() };
    const added = await run("add_note", "POST", "/notes", args);
    expect(added.created).toBe(1);
    expect((await run("add_note", "POST", "/notes", args)).replayed).toBe(true);
    const { noteId, cardIds } = added.results[0];
    expect((await run("find_notes", "GET", "/notes", { query: mode })).noteIds).toEqual([noteId]);
    expect((await run("add_notes", "POST", "/notes/batch", { ...basic, notes: [{ fields: { Front: "more " + mode } }] })).created).toBe(1);
    expect((await run("update_notes", "PATCH", "/notes", { notes: [{ id: noteId, fields: { Back: "answer" } }] })).updated).toBe(1);
    expect((await run("update_tags", "POST", "/notes/tags", { noteIds: [noteId], add: ["tag"] })).updated).toBe(1);
    expect((await run("move_cards", "POST", "/cards/move", { cardIds, deck })).updated).toBe(1);
    expect((await run("card_action", "POST", "/cards/action", { cardIds, action: "flag", flag: 6 })).updated).toBe(1);
    expect((await run("notes_info", "POST", "/notes/info", { noteIds: [noteId] }))[0]).toMatchObject({
      fields: { Back: { value: "answer", truncated: false } },
      tags: ["tag"],
      cards: [{ deckId: deck, flag: 6 }],
    });
    expect((await callTool(other.secret, "hl_anki_notes_info", { noteIds: [noteId] })).isError).toBe(true);
  }
  expect(libraryRevision(id)).toBe(revision);
});

test("SSE distinguishes Anki changes from library events and ignores previews and replays", async () => {
  const { id, secret } = setup();
  const controller = new AbortController();
  const response = withAnkiEvents(eventStream(new Request("http://test/api/events", { signal: controller.signal }), id), id);
  const reader = response.body!.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  try {
    expect(await read()).toContain("event: ready");
    const args = { deck: DECK_ID, notetype: "basic", fields: { Front: "live" }, requestId: crypto.randomUUID() };
    await callTool(secret, "hl_anki_add_note", { ...args, requestId: undefined, dryRun: true });
    const result = await callTool(secret, "hl_anki_add_note", args);
    expect(await read()).toContain("event: anki");
    await callTool(secret, "hl_anki_add_note", args);
    const conflict = await callTool(secret, "hl_anki_update_notes", {
      notes: [{ id: result.data.results[0].noteId, expectedMod: 0, fields: { Back: "stale" } }],
    });
    expect(conflict.data.code).toBe("ANKI_CONFLICT");
    notifyLibrary(id, { revision: 1, subjectId: null });
    expect(await read()).toContain("event: library");
  } finally {
    controller.abort();
  }
});
