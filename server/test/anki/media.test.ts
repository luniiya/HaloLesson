import { test, expect } from "bun:test";
import { mkdirSync, copyFileSync, readdirSync } from "node:fs";
import { makeUser } from "../helpers";
import { fakeServer } from "./fakeServer";
import { buildCollection } from "./fixture";
import { ankiDir, mirrorPath, saveAccount, getAccount } from "../../src/anki/store";
import { SyncClient } from "../../src/anki/protocol";
import { mediaResponse, syncMedia } from "../../src/anki/media";

function setup() {
  const { id } = makeUser();
  const path = buildCollection({ notes: [{ fields: ['<img src="é.svg"><img src="../bad.png">', "[sound:file.mp3]"] }] }).path;
  const server = fakeServer(path);
  const client = new SyncClient("http://anki.test/", "hostkey-123", server.fetcher);
  mkdirSync(ankiDir, { recursive: true });
  saveAccount(id, "tester", client.endpoint, client.hostKey);
  copyFileSync(path, mirrorPath(id));
  return { id, client, server };
}
test("paged metadata, zip mapping, NFC, sandbox, traversal and user isolation, deletion", async () => {
  const { id, server, client } = setup();
  server.mediaPageSize = 1;
  server.setMedia("é.svg", "svg");
  server.setMedia("file.mp3", "audio");
  server.setMedia("../bad.png", "bad");
  server.setMedia("unused.mp3", "unused");
  await syncMedia(id, client);
  expect(server.calls.filter((m) => m === "mediaChanges")).toHaveLength(5);
  const res = mediaResponse(id, "e\u0301.svg");
  expect(res.headers.get("content-security-policy")).toContain("sandbox");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await res.text()).toBe("svg");
  expect(await mediaResponse(id, "file.mp3").text()).toBe("audio");
  expect(mediaResponse(makeUser().id, "file.mp3").status).toBe(404);
  for (const name of ["../bad.png", "unused.mp3"]) expect(mediaResponse(id, name).status).toBe(404);
  expect(readdirSync(ankiDir + "/" + id + ".media")).toHaveLength(2);
  server.setMedia("file.mp3", null);
  await syncMedia(id, client);
  expect(mediaResponse(id, "file.mp3").status).toBe(404);
  expect(readdirSync(ankiDir + "/" + id + ".media")).toHaveLength(1);
  expect(server.calls).not.toContain("uploadChanges");
});
test("failed downloads leave the collection idle and retry on the next sync", async () => {
  const { id, server, client } = setup();
  server.setMedia("file.mp3", "ok");
  server.failNext.set("downloadFiles", 500);
  await syncMedia(id, client);
  expect(getAccount(id)?.status).toBe("idle");
  expect(mediaResponse(id, "file.mp3").status).toBe(404);
  await syncMedia(id, client);
  expect(await mediaResponse(id, "file.mp3").text()).toBe("ok");
});
