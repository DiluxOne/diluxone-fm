// The link of #598 end to end, in one process: a real station (the controller and controller/station-link.ts) and the
// real admin (controller/admin-app.ts), and a fake station for what a real one never says. What the station has reaches
// the admin's state and its live stream; what is not in the closed list, or comes from a link that is not the
// station's any more, changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startController } from "../controller/controller.ts";
import { SimulatedChat } from "../controller/chat.ts";
import { ENGINE_DEFAULTS } from "../controller/engine-settings.ts";
import { LINK_MAX_BYTES, readStationMessage } from "../controller/link-protocol.ts";
import { adminLinkFromEnv, managedToken, startStationLink, type StationLinkOptions } from "../controller/station-link.ts";
import { SettingsStore } from "../controller/settings.ts";
import { startTestAdmin, stationToken, userToken, type TestAdminOptions } from "./helpers/admin-app.mts";
import { chatLine, connectStation, emptyHistory, jpeg, stationValues } from "./helpers/fake-station.mts";
import { openTestStorage } from "./helpers/pg.mts";

type Ctx = { after(fn: () => unknown): void };
async function until<T>(what: string, check: () => T | Promise<T>, ms = 5_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got) return got as NonNullable<T>;
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
async function anAdmin(t: Ctx, o: Partial<TestAdminOptions> = {}) {
  const storage = o.storage ?? (await openTestStorage());
  const lines: string[] = [];
  const admin = await startTestAdmin({ storage, log: (l) => lines.push(l), ...o });
  t.after(() => admin.close());
  const config = async () => (await admin.request("GET", "/api/config")).json;
  return { admin, storage, lines, config };
}
// The admin's live stream as a page hears it.
async function pageStream(t: Ctx, port: number) {
  const events: { name: string; data: any }[] = [];
  const stop = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}/api/events`, { headers: { "x-ms-token-aad-id-token": userToken() }, signal: stop.signal });
  t.after(() => stop.abort());
  void (async () => {
    let text = "";
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      text += Buffer.from(chunk).toString();
      for (let end; (end = text.indexOf("\n\n")) >= 0; text = text.slice(end + 2)) {
        const [, name, data] = /^event: (.+)\ndata: (.+)$/.exec(text.slice(0, end)) ?? [];
        if (name) events.push({ name, data: JSON.parse(data) });
      }
    }
  })().catch(() => {});
  return events;
}
async function aStation(t: Ctx, url: string, storage: Awaited<ReturnType<typeof openTestStorage>>, o: Partial<StationLinkOptions> = {}) {
  const settings = await SettingsStore.open({ db: storage.db, station: storage.station });
  const chat = new SimulatedChat();
  const brain = async () => ({ ok: false as const, error: "unused", usageLimit: false, durationMs: 0 });
  const controller = await startController({ chat, sink: chat, brain, wsPort: 0, weather: false, log: () => {}, mode: "production", settings });
  const extras: StationLinkOptions["extras"] = () => ({
    chat: { source: "simulated", connected: true }, youtube: null, streamKeys: { live: true, test: true }, engine: ENGINE_DEFAULTS,
    credentials: { api: true, subscription: false }, deploy: null, librarySync: null, lastBackup: null,
  });
  const link = startStationLink({ url, station: storage.station, token: async () => stationToken(), controller, chat, extras, log: () => {}, ...o });
  t.after(() => {
    link.stop();
    controller.close();
  });
  return { link, controller, chat, settings };
}

test("a real station's state, chat, passes, beach log and frames reach the admin and the page's live stream", async (t) => {
  const { admin, storage, config } = await anAdmin(t);
  const events = await pageStream(t, admin.port);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-link-frame-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const frame = path.join(dir, "frame.jpg");
  fs.writeFileSync(frame, jpeg(1));
  const { controller, chat } = await aStation(t, admin.linkUrl, storage, { frame });

  const c = await until("the station", async () => ((await config()).station.connected ? await config() : null));
  assert.equal(c.block.number, controller.block().number);
  assert.deepEqual(c.brain, controller.brainStatus());
  assert.deepEqual(c.streamKeys, { live: true, test: true });
  assert.deepEqual(c.health.musicSource, controller.musicSource());
  assert.equal(c.health.chat.source, "simulated");
  assert.equal((await admin.request("GET", "/api/account")).json.credentials.api.present, true);

  chat.emit("message", { ...chatLine("a1", "@vale", "hola estelita"), secret: "stays" });
  chat.emit("reply", { id: "a2", author: "Dilo Radio (IA)", channel: chat.botChannel, text: "🤖 Dilo Radio (IA): hola", at: 1 });
  controller.emit("report", { at: 5, accepted: [], dropped: [], greetings: [], mode: "normal", input: { messages: ["what Claude got"] } });
  controller.emit("beach_log", { kind: "visit", text: "Alguien del chat saludó a Estelita" });
  const [one, two] = await until("the chat", () => ((l) => (l.length === 2 ? l : null))(events.filter((e) => e.name === "chat")));
  assert.equal(one.data.text, "hola estelita");
  assert.equal("secret" in one.data, false);
  assert.equal(two.data.bot, true, "the bot's line is told by the radio's own channel");
  const report = await until("the pass", () => events.find((e) => e.name === "report"));
  assert.equal("input" in report.data, false);
  const beach = await until("the beach log", () => events.find((e) => e.name === "activity"));
  assert.equal(beach.data.line, "Alguien del chat saludó a Estelita");

  await until("the frame", async () => (await admin.request("GET", "/api/monitor/frame-status")).json.state === "live");
  assert.ok((await admin.request("GET", "/api/monitor/frame")).bytes.equals(jpeg(1)));

  // A page that opens now gets what was said before it.
  const later = await pageStream(t, admin.port);
  const hello = await until("the hello", () => later.find((e) => e.name === "hello"));
  assert.deepEqual(hello.data.history.map((m: { id: string }) => m.id), ["a1", "a2"]);
  assert.equal(hello.data.reports.length, 1);
});

test("what the station saves on its own shows in the admin, and the page hears it", async (t) => {
  const { admin, storage, config } = await anAdmin(t);
  const { link, settings } = await aStation(t, admin.linkUrl, storage);
  await until("the link", () => link.connected());
  const events = await pageStream(t, admin.port);
  await until("the hello", () => events.length);
  settings.update((s) => ({ moderation: { blockedChannels: [...s.moderation.blockedChannels, "UCtroll"] } }));
  const pushed = await until("the settings", () => events.find((e) => e.name === "settings"));
  assert.deepEqual(pushed.data.settings.moderation.blockedChannels, ["UCtroll"]);
  assert.deepEqual((await config()).settings.moderation.blockedChannels, ["UCtroll"]);
});

test("a message out of the closed list changes nothing, and is said by its kind only", async (t) => {
  const { admin, lines, config } = await anAdmin(t);
  const station = await connectStation(admin.linkUrl, { token: stationToken() });
  t.after(() => station.close());
  await until("the station", async () => (await config()).station.connected);
  const bad = [
    "not json", "[]", { type: "exec", cmd: "rm" }, { type: "values", values: { ...stationValues(), extra: 1 } }, { type: "values", values: { ...stationValues(), nextAt: "soon" } },
    { type: "event", event: "hello", data: {} }, { type: "event", event: "chat", data: { id: "x", author: "@a", channel: "c", text: 5, at: 1 } }, { type: "event", event: "report", data: { at: 1 } },
    { type: "event", event: "block", data: { html: "<b>" } }, { type: "event", event: "constructor" },
  ];
  for (const m of bad) station.send(m);
  station.frame(Buffer.from("GIF89a not a jpeg"));
  station.event("block", undefined, stationValues({ block: { ...stationValues().block!, number: 9 } }));
  await until("the good one after them", async () => (await config()).block?.number === 9);
  assert.equal((await admin.request("GET", "/api/monitor/frame-status")).json.state, "no-signal");
  const said = lines.filter((l) => l.includes("dropped"));
  assert.deepEqual(said.map((l) => JSON.parse(l)), [{ station: "mar-de-ajo", link: "dropped", what: "message" }], "one line a minute, with no content");
});

test("a second link of the station replaces the first, whose late words no longer count", async (t) => {
  const { admin, config } = await anAdmin(t);
  const first = await connectStation(admin.linkUrl, { token: stationToken() });
  await until("the first", async () => (await config()).station.connected);
  const second = await connectStation(admin.linkUrl, { token: stationToken(), values: { block: { ...stationValues().block!, number: 20 } }, history: { chat: [chatLine("n1", "@new", "hola")] } });
  t.after(() => second.close());
  assert.equal(await first.closed, 4000);
  const c = await config();
  assert.equal(c.station.connected, true);
  assert.equal(c.block.number, 20);
});

test("a link says its snapshot first: before it, nothing it says counts", async (t) => {
  const { admin, config } = await anAdmin(t);
  const station = await connectStation(admin.linkUrl, { token: stationToken(), snapshot: false });
  t.after(() => station.close());
  station.values({});
  station.event("chat", chatLine("m1", "@a", "hola"));
  station.frame(jpeg(1));
  await new Promise((r) => setTimeout(r, 100));
  const c = await config();
  assert.equal(c.station.connected, false);
  assert.equal(c.block, null);
});

test("a new session's history replaces the last one's: no chat of another session stays", async (t) => {
  const { admin, config } = await anAdmin(t);
  const first = await connectStation(admin.linkUrl, { token: stationToken(), history: { chat: [chatLine("old", "@old", "vieja")] } });
  await until("the first", async () => (await config()).station.connected);
  await first.close();
  await until("it gone", async () => !(await config()).station.connected);
  const second = await connectStation(admin.linkUrl, { token: stationToken(), history: { chat: [chatLine("new", "@new", "nueva")] } });
  t.after(() => second.close());
  await until("the second", async () => (await config()).station.connected);
  const events = await pageStream(t, admin.port);
  const hello = await until("the hello", () => events.find((e) => e.name === "hello"));
  assert.deepEqual(hello.data.history.map((m: { id: string }) => m.id), ["new"]);
});

test("a link that goes silent is closed, and one that answers its pings is not", async (t) => {
  const { admin, config } = await anAdmin(t, { link: { pingMs: 30, silentMs: 150 } });
  const station = await connectStation(admin.linkUrl, { token: stationToken() });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await config()).station.connected, true);
  station.ws.pause(); // no pong comes back any more
  await until("the close", async () => !(await config()).station.connected);
  station.ws.resume();
  await station.closed;
});

test("the link closes when its token expires, so the station comes back with a new one", async (t) => {
  const { admin } = await anAdmin(t);
  const soon = Math.floor(Date.now() / 1000) + 1;
  const station = await connectStation(admin.linkUrl, { token: stationToken({ exp: soon }) });
  assert.equal(await station.closed, 4001);
});

test("a command waits for the station's answer; a refusal and a link that falls are both a no", async (t) => {
  const { admin, config } = await anAdmin(t);
  const station = await connectStation(admin.linkUrl, { token: stationToken() });
  await until("the station", async () => (await config()).station.connected);
  assert.equal((await admin.request("POST", "/api/station/music-rebuild", {})).status, 200);
  assert.equal((await admin.request("POST", "/api/station/restart", { step: "audio" })).status, 200);
  assert.equal((await admin.request("POST", "/api/round-now", {})).status, 200);
  assert.deepEqual(station.commands.map(({ id: _, ...c }) => c), [{ type: "music_rebuild" }, { type: "restart", step: "audio" }, { type: "round_now" }]);
  const audit = (await admin.request("GET", "/api/audit?pageSize=50")).json.items.filter((a: any) => /^(station|round)\./.test(a.action));
  assert.deepEqual(audit.map((a: any) => [a.action, a.actor]).sort(), [["round.now", "dilo@example.com"], ["station.music_rebuild", "dilo@example.com"], ["station.restart", "dilo@example.com"]]);
  assert.deepEqual(audit.find((a: any) => a.action === "station.restart").details, { step: "audio" });

  station.ws.removeAllListeners("message");
  station.ws.on("message", (data) => station.send({ type: "result", id: JSON.parse(String(data)).id, ok: false }));
  assert.equal((await admin.request("POST", "/api/station/restart", { step: "stack" })).status, 503);
  station.ws.removeAllListeners("message");
  station.ws.on("message", () => station.ws.terminate());
  assert.equal((await admin.request("POST", "/api/station/music-rebuild", {})).status, 503);
});

test("the stream key follows what the station said of its own", async (t) => {
  const { admin, config } = await anAdmin(t);
  const station = await connectStation(admin.linkUrl, { token: stationToken(), values: { streamKeys: { live: true, test: false } } });
  t.after(() => station.close());
  await until("the station", async () => (await config()).station.connected);
  const refused = await admin.save({ transmission: { streamKey: "test" } });
  assert.equal(refused.status, 400);
  assert.match(refused.json.error, /No hay clave de prueba/);
  station.values({ streamKeys: { live: true, test: true } });
  await until("the key", async () => (await config()).streamKeys.test);
  assert.equal((await admin.save({ transmission: { streamKey: "test" } })).status, 200);
});

test("an approval in the admin tells the station to read its library again", async (t) => {
  const { admin, storage, config } = await anAdmin(t);
  const { LibraryRepo } = await import("../controller/store/repos.ts");
  const { libraryTrack } = await import("./helpers/library-fixtures.mjs");
  const { file: _, ...track } = libraryTrack("cumbia-arriba-01");
  await new LibraryRepo(storage.db).insert({ ...track, sizeBytes: 1, status: "pending", rating: null }, null);
  await admin.library!.reload();
  const station = await connectStation(admin.linkUrl, { token: stationToken() });
  t.after(() => station.close());
  await until("the station", async () => (await config()).station.connected);
  assert.equal((await admin.request("POST", "/api/library/approve", { id: "cumbia-arriba-01" })).status, 200);
  await until("the command", () => station.commands.some((c) => c.type === "library_changed"));
});

test("the snapshot leaves out its oldest lines until it fits in one message", async (t) => {
  const { admin, storage, config } = await anAdmin(t);
  const url = "ws://127.0.0.1:9"; // nobody there: the history builds up first
  const { chat, link, controller } = await aStation(t, url, storage);
  link.stop();
  let open!: (token: string) => void;
  const token = new Promise<string>((r) => (open = r));
  const second = startStationLink({ url: admin.linkUrl, station: storage.station, token: () => token, controller, chat, extras: () => ({ chat: { source: "simulated", connected: true }, youtube: null, streamKeys: { live: true, test: true }, engine: ENGINE_DEFAULTS, credentials: { api: true, subscription: false }, deploy: null, librarySync: null, lastBackup: null }), log: () => {} });
  t.after(() => second.stop());
  for (let i = 0; i < 300; i++) chat.emit("message", chatLine(`big${i}`, "@a", "x".repeat(4900)));
  open(stationToken());
  await until("the station", async () => (await config()).station.connected);
  const events = await pageStream(t, admin.port);
  const hello = await until("the hello", () => events.find((e) => e.name === "hello"));
  const ids = hello.data.history.map((m: { id: string }) => m.id);
  assert.equal(ids.at(-1), "big299");
  assert.ok(ids.length > 50 && ids.length < 300, `${ids.length} lines`);
});

test("a message over the limit is not read", () => {
  const chat = Array.from({ length: 300 }, (_, i) => chatLine(String(i), "@a", "x".repeat(4900)));
  assert.equal(readStationMessage(JSON.stringify({ type: "snapshot", values: stationValues(), history: emptyHistory({ chat }) })), null);
  assert.ok(LINK_MAX_BYTES <= 1 << 20);
});

test("FM_ADMIN_URL: only a bare wss:// origin, with its audience; without it there is no link", () => {
  assert.equal(adminLinkFromEnv({}), null);
  const env = { FM_ADMIN_URL: "wss://admin.example.com", FM_ADMIN_AUDIENCE: "api://app" };
  assert.deepEqual(adminLinkFromEnv(env), { url: "wss://admin.example.com", audience: "api://app" });
  assert.deepEqual(adminLinkFromEnv({ ...env, FM_ADMIN_URL: "wss://admin.example.com:8443" })?.url, "wss://admin.example.com:8443");
  for (const url of ["ws://admin.example.com", "https://admin.example.com", "wss://admin.example.com/", "wss://admin.example.com/x", "wss://u:p@admin.example.com", "wss://admin.example.com?x=1", "admin.example.com"]) {
    assert.throws(() => adminLinkFromEnv({ ...env, FM_ADMIN_URL: url }), (err: Error) => /FM_ADMIN_URL/.test(err.message) && !err.message.includes("u:p"), url);
  }
  assert.throws(() => adminLinkFromEnv({ FM_ADMIN_URL: env.FM_ADMIN_URL }), /FM_ADMIN_AUDIENCE/);
});

test("the station's token is asked for the admin's app, and none is an error", async () => {
  const asked: string[] = [];
  const token = managedToken("api://app", { getToken: async (scope) => (asked.push(scope), { token: "t" }) });
  assert.equal(await token(), "t");
  assert.deepEqual(asked, ["api://app/.default"]);
  await assert.rejects(managedToken("api://app", { getToken: async () => null })(), /no token/);
});
