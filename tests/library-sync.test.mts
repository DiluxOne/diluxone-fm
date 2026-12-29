// The library's sync (#596): the station plays only from its own disk, and only a file it checked. An approved track
// whose file is not local is downloaded from the storage's `library` container, checked against its sha256 and only
// then playable (C2); a download that is not its sha256 is deleted and reported, never played.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { memoryBlobStore } from "../controller/blob-store.ts";
import { libraryBucket, pickLibraryTrack } from "../controller/library.ts";
import { libraryTrack, trackBytes } from "./helpers/library-fixtures.mjs";
import { openTestLibrary } from "./helpers/library-db.mts";

function tmp(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-sync-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "library");
}

test("C2: an approved track whose file is not local is downloaded, checked against its sha256, and only then picked", async (t) => {
  const dir = tmp(t);
  const track = libraryTrack("cumbia-tranqui-01", { status: "approved" });
  const blobs = memoryBlobStore();
  await blobs.upload("library", `${track.sha256}.mp3`, trackBytes(track.id));
  // Before the sync: the row is there, the file is not, so nothing plays.
  const library = await openTestLibrary(dir, [track], { blobs, files: false, sync: false });
  assert.equal(library.resolve(track.id), null);
  assert.equal(libraryBucket(library, "cumbia-tranqui", 1), null);

  const status = await library.syncNow();
  assert.equal(status.downloaded, 1);
  assert.equal(status.storage, "ok");
  const file = path.join(dir, `${track.sha256}.mp3`);
  assert.deepEqual(fs.readFileSync(file), trackBytes(track.id));
  assert.equal(library.resolve(track.id)?.file, file);
  const bucket = libraryBucket(library, "cumbia-tranqui", 1);
  assert.equal(pickLibraryTrack(bucket!, [], Date.now(), { repeatHours: 6, block: null })?.id, track.id);
  // No temporary file is left behind.
  assert.deepEqual(fs.readdirSync(dir), [`${track.sha256}.mp3`]);
});

test("C2: a download whose sha256 does not match is deleted and reported, and never played", async (t) => {
  const dir = tmp(t);
  const track = libraryTrack("rock-arriba-01", { status: "approved" });
  const blobs = memoryBlobStore();
  await blobs.upload("library", `${track.sha256}.mp3`, Buffer.from("not the track"));
  const reports: { type: string; id: string }[] = [];
  const library = await openTestLibrary(dir, [track], { blobs, files: false, sync: false, report: (type, d) => reports.push({ type, id: d.id }) });
  const status = await library.syncNow();
  assert.equal(status.mismatches, 1);
  assert.equal(status.downloaded, 0);
  assert.deepEqual(reports, [{ type: "library_sync_mismatch", id: track.id }]);
  assert.deepEqual(fs.readdirSync(dir), [], "the bad download is deleted");
  assert.equal(library.resolve(track.id), null);
  assert.equal(libraryBucket(library, "rock-arriba", 1), null);
});

test("C2: a local file that is not its sha256 is deleted and reported too; a pending track is not downloaded", async (t) => {
  const dir = tmp(t);
  const bad = libraryTrack("pop-tranqui-01", { status: "approved" });
  const pending = libraryTrack("pop-tranqui-02", { status: "pending" });
  const blobs = memoryBlobStore();
  await blobs.upload("library", `${pending.sha256}.mp3`, trackBytes(pending.id));
  const reports: string[] = [];
  const library = await openTestLibrary(dir, [bad, pending], { blobs, files: false, sync: false, report: (_type, d) => reports.push(d.id) });
  fs.writeFileSync(path.join(dir, `${bad.sha256}.mp3`), "tampered");
  await library.syncNow();
  assert.deepEqual(reports, [bad.id]);
  assert.ok(!fs.existsSync(path.join(dir, `${bad.sha256}.mp3`)));
  assert.ok(!fs.existsSync(path.join(dir, `${pending.sha256}.mp3`)), "only approved tracks are brought");
  assert.equal(library.resolve(bad.id), null);
});

test("C2: a file changed after it was checked is no longer played", async (t) => {
  const dir = tmp(t);
  const track = libraryTrack("jazz-de-noche-01", { status: "approved" });
  const library = await openTestLibrary(dir, [track]);
  assert.ok(library.resolve(track.id));
  fs.appendFileSync(path.join(dir, `${track.sha256}.mp3`), "more");
  assert.equal(library.resolve(track.id), null);
});

// Storage down (C3): every call fails, as an unreachable account does.
const downStore = () => {
  const fail = async () => {
    throw new Error("getaddrinfo ENOTFOUND");
  };
  return { exists: fail, upload: fail, download: fail, remove: fail };
};

test("C3: with storage unreachable a block still picks a local approved file; the sync says so and never throws", async (t) => {
  const dir = tmp(t);
  const local = libraryTrack("cumbia-tranqui-01", { status: "approved" });
  const remote = libraryTrack("cumbia-tranqui-02", { status: "approved" });
  const library = await openTestLibrary(dir, [local, remote], { blobs: downStore(), sync: false });
  fs.rmSync(path.join(dir, `${remote.sha256}.mp3`));
  const status = await library.syncNow();
  assert.equal(status.storage, "unreachable");
  assert.equal(status.verified, 1);
  assert.equal(status.missing, 1);
  // The block's pick: the bucket holds only what is local and checked, and the player gets that file.
  const bucket = libraryBucket(library, "cumbia-tranqui", 1);
  assert.deepEqual(bucket?.map((x) => x.id), [local.id]);
  for (let i = 0; i < 5; i++) assert.equal(pickLibraryTrack(bucket!, [], Date.now(), { repeatHours: 6, block: null }, () => i / 5)?.id, local.id);
  assert.equal(library.resolve(local.id)?.file, path.join(dir, `${local.sha256}.mp3`));
  assert.equal(library.resolve(remote.id), null);
  // A second run (the 60 s timer) still plays what is local.
  await library.syncNow();
  assert.ok(library.resolve(local.id));
});

// Sala de escucha must play a pending track before anyone approves it, and the sync brings only approved ones: the
// admin's player (resolveChecked, GET /api/library/<id>/audio) downloads a file that is only in storage, checks it and
// puts it in place, within a bounded time. It never makes the track playable on air: that still asks for approval.
test("a pending track whose file is only in storage plays through the admin route, downloaded and checked", async (t) => {
  const dir = tmp(t);
  const track = libraryTrack("cumbia-arriba-01", { status: "pending" });
  const blobs = memoryBlobStore();
  await blobs.upload("library", `${track.sha256}.mp3`, trackBytes(track.id));
  const library = await openTestLibrary(dir, [track], { blobs, files: false });
  t.after(() => library.stop());
  assert.equal(library.resolve(track.id), null, "not local yet");
  const { handleLibrary } = await import("../controller/library-api.ts");
  const http = await import("node:http");
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    void handleLibrary(`${req.method} ${url.pathname}`, url, req, res, { library, settings: () => ({ library: { minApproved: 1 } }) as never, who: {} as never, readBody: async () => ({}) });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const res = await fetch(`http://127.0.0.1:${port}/api/library/${track.id}/audio`);
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), trackBytes(track.id));
  assert.deepEqual(fs.readdirSync(dir), [`${track.sha256}.mp3`], "in place, no temporary file left");
  assert.equal(libraryBucket(library, "cumbia-arriba", 1), null, "still pending: not on air");
});

test("the admin's download of a file that is not its sha256 is deleted and reported, never served", async (t) => {
  const dir = tmp(t);
  const track = libraryTrack("rock-tranqui-01", { status: "pending" });
  const blobs = memoryBlobStore();
  await blobs.upload("library", `${track.sha256}.mp3`, Buffer.from("not the track"));
  const reports: string[] = [];
  const library = await openTestLibrary(dir, [track], { blobs, files: false, report: (_type, d) => reports.push(d.id) });
  t.after(() => library.stop());
  assert.equal(await library.resolveChecked(track.id), null);
  assert.deepEqual(reports, [track.id]);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("the admin's download gives up within its time limit when storage hangs, and leaves nothing behind", async (t) => {
  const dir = tmp(t);
  const track = libraryTrack("jazz-tranqui-01", { status: "pending" });
  const blobs = { ...memoryBlobStore(), download: () => new Promise<void>(() => {}) };
  const library = await openTestLibrary(dir, [track], { blobs, files: false });
  t.after(() => library.stop());
  const started = Date.now();
  assert.equal(await library.resolveChecked(track.id, { timeoutMs: 100 }), null);
  assert.ok(Date.now() - started < 2_000);
  assert.deepEqual(fs.readdirSync(dir), []);
});
