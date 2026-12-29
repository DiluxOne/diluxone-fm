// Library track names from Claude (#501, C2 and C3): `npm run library:import` names the tracks it adds in one call
// through the brain's engine (no tools, structured output), and `npm run library:name` names the tracks that have
// none; each call is recorded in `calls` as kind `naming`. The input carries the catalog label, vibe, bpm and key,
// never the ACE-Step prompt; a name that fails the checks goes back once; existing names are never touched.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { LibraryRepo } from "../controller/store/repos.ts";
import { openTestLibrary, seedLibrary } from "./helpers/library-db.mts";
import { nameTracks } from "../controller/library-names.ts";
import { SettingsStore } from "../controller/settings.ts";
import { Storage } from "../controller/storage.ts";
import { fakeClaude, fakeFfmpeg, libraryTrack, mp3Bytes } from "./helpers/library-fixtures.mjs";
import { openTestStorage } from "./helpers/pg.mts";
import { startTestDatabaseServer, type TestDatabaseServer } from "./helpers/pg-server.mts";

const run = promisify(execFile);
const ROOT = path.join(import.meta.dirname, "..");
const PROMPT = "relaxed instrumental pop, SECRETPROMPTWORD, warm keys";

// Each test's folder has its own throwaway database, which the CLIs reach by FM_DATABASE_URL (started on first use).
const databases = new Map<string, Promise<TestDatabaseServer>>();
const database = (dir: string) => {
  if (!databases.has(dir)) databases.set(dir, startTestDatabaseServer());
  return databases.get(dir)!;
};

function tmp(t: { after: (fn: () => void | Promise<void>) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-library-naming-"));
  t.after(async () => {
    const server = databases.get(dir);
    databases.delete(dir);
    if (server) await (await server).close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

// Runs a CLI as npm does, in development (the subscription needs no key), with the fakes first on the PATH.
async function cli(script: string, args: string[], dir: string) {
  const bin = path.join(dir, "bin");
  fakeFfmpeg(bin, -16);
  fakeClaude(bin);
  const config = path.join(dir, "claude-config");
  fs.mkdirSync(config, { recursive: true });
  const env: Record<string, string | undefined> = { ...process.env, ...(await database(dir)).env, FM_MODE: "development", FM_DATA_DIR: path.join(dir, "data"), CLAUDE_CONFIG_DIR: config, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  delete env.FM_BRAIN_ENGINE;
  delete env.FM_BRAIN_BILLING;
  try {
    const r = await run(process.execPath, [path.join(ROOT, "scripts", script), ...args], { env });
    return { code: 0, stdout: r.stdout, stderr: r.stderr };
  } catch (err) {
    const e = err as { code: number; stdout: string; stderr: string };
    return { code: e.code, stdout: e.stdout, stderr: e.stderr };
  }
}
const calls = (dir: string) => {
  const file = path.join(dir, "claude-config", "calls.jsonl");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
};
const namingCalls = async (dir: string) => {
  const storage = await Storage.connect({ FM_DATABASE_URL: (await database(dir)).url, FM_DATABASE_POOL_MAX: "1" });
  try {
    return (await storage.calls({ startMs: 0, endMs: Date.now() + 60_000 })).filter((c) => c.kind === "naming");
  } finally {
    await storage.close();
  }
};

// The library's rows (#596) in a test's own database, as the station sees them.
const rowsOf = async (dir: string) => {
  const storage = await Storage.connect({ FM_DATABASE_URL: (await database(dir)).url, FM_DATABASE_POOL_MAX: "1" });
  try {
    return await new LibraryRepo(storage.db).view(storage.station);
  } finally {
    await storage.close();
  }
};
const rowOf = async (dir: string, id: string) => (await rowsOf(dir)).find((r) => r.id === id);
// These tracks as rows in the test's database, their files in its data folder.
const seedCli = async (dir: string, tracks: object[]) => {
  const storage = await Storage.connect({ FM_DATABASE_URL: (await database(dir)).url, FM_DATABASE_POOL_MAX: "1" });
  try {
    await seedLibrary(storage.db, path.join(dir, "data", "library"), tracks as never, storage.station);
  } finally {
    await storage.close();
  }
};

test("C2: library:import names every new track in one Claude call, unique, and records the call's usage", async (t) => {
  const dir = tmp(t);
  const src = path.join(dir, "handed");
  fs.mkdirSync(src);
  for (const [i, id] of ["pop-tranqui-01", "pop-tranqui-02", "rock-arriba-01"].entries()) {
    fs.writeFileSync(path.join(src, `${id}.mp3`), mp3Bytes(30 + i));
    fs.writeFileSync(path.join(src, `${id}.json`), JSON.stringify({ prompt: PROMPT, bpm: 96, key: "D major" }));
  }
  const r = await cli("library-import.mjs", [src], dir);
  assert.equal(r.code, 0, r.stderr);

  const rows = await rowsOf(dir);
  const names = rows.map((x) => x.name);
  assert.equal(rows.length, 3);
  assert.ok(names.every((n: unknown) => typeof n === "string" && n.length >= 1 && n.length <= 40), JSON.stringify(names));
  assert.equal(new Set(names).size, 3, "unique");

  // One call, through the brain's flags, with the label, vibe, bpm and key, never the prompt.
  const sent = calls(dir);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].args.includes("--json-schema") && sent[0].args.includes("--strict-mcp-config"));
  assert.equal(sent[0].args[sent[0].args.indexOf("--tools") + 1], "");
  assert.deepEqual(sent[0].input.tracks.map((x: { id: string }) => x.id), ["pop-tranqui-01", "pop-tranqui-02", "rock-arriba-01"]);
  assert.deepEqual(sent[0].input.tracks[0], { id: "pop-tranqui-01", label: "Pop tranqui", vibe: "tranqui", bpm: 96, key: "D major" });
  assert.doesNotMatch(JSON.stringify(sent[0].input), /SECRETPROMPTWORD/);
  assert.doesNotMatch(r.stdout + r.stderr, /SECRETPROMPTWORD/);
  assert.match(r.stdout, /named 3/);

  // Its usage is recorded as a naming call.
  const recorded = await namingCalls(dir);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].inputTokens, 700);
  assert.equal(recorded[0].outputTokens, 90);
  assert.equal(recorded[0].engine, "claude-code");
  assert.equal(recorded[0].ok, true);
});

test("C2: a sidecar's valid name is kept and needs no call; an invalid one is named by Claude", async (t) => {
  const dir = tmp(t);
  const src = path.join(dir, "handed");
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, "jazz-de-noche-01.mp3"), mp3Bytes(31));
  fs.writeFileSync(path.join(src, "jazz-de-noche-01.json"), JSON.stringify({ prompt: PROMPT, name: "Faro de medianoche" }));
  let r = await cli("library-import.mjs", [src], dir);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(calls(dir).length, 0);
  assert.equal((await rowOf(dir, "jazz-de-noche-01"))?.name, "Faro de medianoche");

  fs.writeFileSync(path.join(src, "jazz-de-noche-02.mp3"), mp3Bytes(32));
  fs.writeFileSync(path.join(src, "jazz-de-noche-02.json"), JSON.stringify({ prompt: PROMPT, name: "faro de MEDIANOCHE" }));
  r = await cli("library-import.mjs", [src], dir);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(calls(dir).length, 1);
  assert.deepEqual(calls(dir)[0].input.taken, ["Faro de medianoche"]);
  assert.equal((await rowOf(dir, "jazz-de-noche-02"))?.name, "Ola de Ajó 2");
});

test("C2: a name that fails the checks goes back once with its reason; Claude off makes no call", async (t) => {
  const dir = tmp(t);
  const library = await openTestLibrary(path.join(dir, "library"), [libraryTrack("pop-tranqui-01"), libraryTrack("pop-tranqui-02")]);
  const storage = await openTestStorage();
  t.after(() => storage.close());
  const settings = new SettingsStore();
  const inputs: any[] = [];
  const answers = [
    { names: [{ id: "pop-tranqui-01", name: "Una de Soda Stereo" }, { id: "pop-tranqui-02", name: "Médano azul" }] },
    { names: [{ id: "pop-tranqui-01", name: "Médano azul" }] },
  ];
  const brain = async (input: unknown) => {
    inputs.push(input);
    return { ok: true as const, decision: answers[inputs.length - 1], durationMs: 5, usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.001, model: "haiku", engine: "claude-code" as const } };
  };
  const result = await nameTracks(library, brain, { storage, settings: settings.get(), now: () => Date.now() });
  assert.equal(inputs.length, 2);
  assert.deepEqual(inputs[1].tracks.map((x: { id: string }) => x.id), ["pop-tranqui-01"]);
  assert.match(inputs[1].tracks[0].problem, /names/);
  assert.deepEqual(result.named, [{ id: "pop-tranqui-02", name: "Médano azul" }]);
  assert.deepEqual(result.unnamed.map((u) => u.id), ["pop-tranqui-01"]);
  assert.match(result.unnamed[0].reason, /already/);
  assert.equal(library.get("pop-tranqui-01")?.name, undefined);
  assert.equal((await storage.calls({ startMs: 0, endMs: Date.now() + 1 })).filter((c) => c.kind === "naming").length, 2);

  // Claude switched off by hand: no call, every track listed as unnamed.
  settings.update({ brain: { enabled: false } });
  inputs.length = 0;
  const off = await nameTracks(library, brain, { storage, settings: settings.get(), now: () => Date.now() });
  assert.equal(inputs.length, 0);
  assert.deepEqual(off.unnamed.map((u) => u.id), ["pop-tranqui-01"]);
  assert.match(off.unnamed[0].reason, /off/);
});

test("C3: library:name names only the unnamed tracks, keeps existing names byte for byte, and a second run makes no call", async (t) => {
  const dir = tmp(t);
  await seedCli(dir, [
    libraryTrack("pop-tranqui-01", { name: "Brisa en la rambla" }),
    libraryTrack("pop-tranqui-02"),
    libraryTrack("rock-arriba-01", { name: "Médanos al sol" }),
    libraryTrack("cumbia-de-noche-01"),
  ]);
  const before = await rowsOf(dir);

  const first = await cli("library-name.mjs", [], dir);
  assert.equal(first.code, 0, first.stderr);
  const sent = calls(dir);
  assert.equal(sent.length, 1);
  // The library's order (#596): by import time, then id.
  assert.deepEqual(sent[0].input.tracks.map((x: { id: string }) => x.id), ["cumbia-de-noche-01", "pop-tranqui-02"]);
  assert.deepEqual(sent[0].input.taken, ["Brisa en la rambla", "Médanos al sol"]);
  assert.doesNotMatch(JSON.stringify(sent[0].input) + first.stdout, /instrumental test track/);

  const after = await rowsOf(dir);
  const nameOf = (id: string) => after.find((x) => x.id === id)?.name;
  assert.equal(nameOf("pop-tranqui-01"), "Brisa en la rambla");
  assert.equal(nameOf("rock-arriba-01"), "Médanos al sol");
  assert.equal(nameOf("cumbia-de-noche-01"), "Ola de Ajó 3");
  assert.equal(nameOf("pop-tranqui-02"), "Ola de Ajó 4");
  // Everything else of every track stays as it was.
  for (const [i, track] of after.entries()) {
    const { name: _n, ...rest } = track;
    const { name: _o, ...was } = before[i];
    assert.deepEqual(rest, was);
  }
  assert.equal((await namingCalls(dir)).length, 1);

  const rows = JSON.stringify(after);
  const second = await cli("library-name.mjs", [], dir);
  assert.equal(second.code, 0, second.stderr);
  assert.equal(calls(dir).length, 1, "no call when every track has a name");
  assert.equal(JSON.stringify(await rowsOf(dir)), rows);
  assert.equal((await namingCalls(dir)).length, 1);
  assert.match(second.stdout, /named 0, unnamed 0, 0 Claude calls/);
});

test("C3: the package runs the naming as library:name, and a refused name is retried once by the CLI too", async (t) => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts["library:name"], "node scripts/library-name.mjs");
  const dir = tmp(t);
  await seedCli(dir, [libraryTrack("pop-tranqui-01")]);
  fs.mkdirSync(path.join(dir, "claude-config"), { recursive: true });
  fs.writeFileSync(path.join(dir, "claude-config", "bad"), "");
  const r = await cli("library-name.mjs", [], dir);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(calls(dir).length, 2);
  assert.match(calls(dir)[1].input.tracks[0].problem, /names/);
  assert.equal((await rowOf(dir, "pop-tranqui-01"))?.name, "Ola de Ajó 1");
  assert.doesNotMatch(r.stdout, /Soda/);
});
