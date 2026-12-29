// The controller serves a library track to the scene (#485, C4): GET /library/<id> on the scene socket's own HTTP
// server (127.0.0.1 only), only for a track id the station approved whose file the sync checked (#596); anything else (an unknown or discarded
// id, anything shaped like a path) is 404, and nothing outside the library folder is ever read.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startSceneSocket } from "../controller/ws.ts";
import { openTestLibrary } from "./helpers/library-db.mts";
import { libraryTrack } from "./helpers/library-fixtures.mjs";

const SCENE = "http://127.0.0.1:8080";

async function serve(t: { after: (fn: () => void) => void }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-serve-"));
  const dir = path.join(root, "library");
  const tracks = [
    libraryTrack("cumbia-tranqui-01", { status: "approved" }),
    libraryTrack("cumbia-tranqui-02", { status: "pending" }),
    libraryTrack("cumbia-tranqui-03", { status: "discarded" }),
  ];
  // Files next to the library that must never be served.
  fs.writeFileSync(path.join(root, "secret.mp3"), "outside the library");
  fs.writeFileSync(path.join(root, "settings.json"), "{}");
  const library = await openTestLibrary(dir, tracks);
  const socket = await startSceneSocket(0, () => {}, () => {}, [SCENE], { library });
  t.after(() => {
    socket.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const request = (url: string, headers: Record<string, string> = {}, method = "GET") =>
    new Promise<{ status: number; body: Buffer; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port: socket.port(), path: url, method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks), headers: res.headers }));
      });
      req.on("error", reject);
      req.end();
    });
  const fileOf = (id: string) => path.join(dir, `${tracks.find((x) => x.id === id)!.sha256}.mp3`);
  return { root, dir, request, socket, fileOf };
}

test("C4: an approved track is served as audio/mpeg, with ranges and CORS for the scene's origin only", async (t) => {
  const s = await serve(t);
  const file = fs.readFileSync(s.fileOf("cumbia-tranqui-01"));
  const ok = await s.request("/library/cumbia-tranqui-01", { origin: SCENE });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["content-type"], "audio/mpeg");
  assert.equal(ok.headers["access-control-allow-origin"], SCENE);
  assert.deepEqual(ok.body, file);
  const part = await s.request("/library/cumbia-tranqui-01", { origin: SCENE, range: "bytes=10-" });
  assert.equal(part.status, 206);
  assert.deepEqual(part.body, file.subarray(10));
  // A page of another origin gets nothing.
  const other = await s.request("/library/cumbia-tranqui-01", { origin: "https://evil.example" });
  assert.equal(other.status, 403);
  assert.equal(other.headers["access-control-allow-origin"], undefined);
  // The socket still works on the same port: a plain request elsewhere is not a page.
  assert.equal((await s.request("/")).status, 426);
});

test("C4: an id not in the manifest, a pending or discarded one, or anything shaped like a path is 404, and nothing outside the library is read", async (t) => {
  const s = await serve(t);
  const touched: string[] = [];
  for (const name of ["readFileSync", "statSync", "createReadStream", "openSync", "existsSync", "realpathSync"] as const) {
    const real = (fs as any)[name];
    t.mock.method(fs, name, function (this: unknown, p: unknown, ...rest: unknown[]) {
      touched.push(String(p));
      return real.call(this, p, ...rest);
    });
  }
  for (const id of ["cumbia-tranqui-99", "cumbia-tranqui-02", "cumbia-tranqui-03"]) {
    assert.equal((await s.request(`/library/${id}`, { origin: SCENE })).status, 404, id);
  }
  const insideOnly = () => touched.every((p) => p === s.dir || p.startsWith(s.dir + path.sep));
  assert.ok(insideOnly(), `read outside the library: ${touched.filter((p) => !p.startsWith(s.dir))}`);

  touched.length = 0;
  const shaped = [
    "/library/../secret.mp3",
    "/library/..%2fsecret.mp3",
    "/library/..%2Fsettings.json",
    "/library/%2e%2e%2fsecret.mp3",
    "/library/cumbia-tranqui/cumbia-tranqui-01.mp3",
    "/library/cumbia-tranqui-01%00",
    "/library/cumbia-tranqui-01%2f..",
    "/library/CUMBIA-TRANQUI-01",
    "/library/",
    "/library",
    "/library/library.json",
    "/library/..",
  ];
  for (const url of shaped) {
    const r = await s.request(url, { origin: SCENE });
    assert.equal(r.status, 404, url);
    assert.ok(!r.body.toString().includes("outside the library"), url);
  }
  assert.deepEqual(touched, [], "a path-shaped request never touches the filesystem");
  // Only GET and HEAD.
  assert.equal((await s.request("/library/cumbia-tranqui-01", { origin: SCENE }, "POST")).status, 404);
  const head = await s.request("/library/cumbia-tranqui-01", { origin: SCENE }, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
});

test("C4: a track whose file leaves the library folder (a link) is 404", async (t) => {
  const s = await serve(t);
  const file = s.fileOf("cumbia-tranqui-01");
  fs.rmSync(file);
  fs.symlinkSync(path.join(s.root, "secret.mp3"), file);
  const r = await s.request("/library/cumbia-tranqui-01", { origin: SCENE });
  assert.equal(r.status, 404);
  assert.ok(!r.body.toString().includes("outside the library"));
});

test("C4: without a library every track request is 404", async (t) => {
  const socket = await startSceneSocket(0, () => {}, () => {}, [SCENE]);
  t.after(() => socket.close());
  const res = await fetch(`http://127.0.0.1:${socket.port()}/library/cumbia-tranqui-01`);
  assert.equal(res.status, 404);
});

test("C4: the scene's page may load media from the controller on 127.0.0.1 or localhost, and nowhere else", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "..", "scripts", "serve-scene.js"), "utf8");
  const media = /media-src ([^;]*);/.exec(source)?.[1] ?? "";
  assert.match(media, /http:\/\/127\.0\.0\.1:\*/);
  assert.match(media, /http:\/\/localhost:\*/);
  assert.doesNotMatch(media, /https?:\/\/(?!127\.0\.0\.1|localhost)[a-z]/);
});
