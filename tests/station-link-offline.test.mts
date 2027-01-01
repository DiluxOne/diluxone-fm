// The admin down (#598): the station's radio does not depend on it. Ten minutes on the fake clock with nobody at the
// admin's address: the blocks turn, the votes count, the tracks change, the scene (the stream's browser) stays
// connected, and the link only tries again, more and more slowly, up to once a minute. When the admin is back, the
// station connects to it by itself and tells it what it missed.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { ENGINE_DEFAULTS } from "../controller/engine-settings.ts";
import { SettingsStore } from "../controller/settings.ts";
import { startStationLink, type StationLinkOptions } from "../controller/station-link.ts";
import { startTestAdmin, stationToken } from "./helpers/admin-app.mts";
import { openTestStorage } from "./helpers/pg.mts";
import { radioWith } from "./helpers/vote-radio.mts";

const MINUTE = 60_000;
type Ctx = { after(fn: () => unknown): void };

// The admin's address, the test's own from start to end (no port is picked and released, #503): with nobody behind it
// every connection is cut, as with the admin down; once the admin is up it goes through to it.
async function anAddress(t: Ctx) {
  let target: number | null = null;
  const server = net.createServer((from) => {
    from.on("error", () => {});
    if (target === null) return from.destroy();
    const to = net.connect(target, "127.0.0.1");
    to.on("error", () => from.destroy());
    from.on("close", () => to.destroy());
    to.on("close", () => from.destroy());
    from.pipe(to).pipe(from);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  return { port: (server.address() as net.AddressInfo).port, up: (port: number) => (target = port), down: () => (target = null) };
}

async function radioWithLink(t: Ctx, port: number, o: Partial<StationLinkOptions> = {}) {
  // A block of 10 minutes whose vote closes 2 before: ten minutes hold a whole vote and the block it decides.
  const settings = new SettingsStore({ defaults: { blocks: { blockMinutes: 10, passMinutes: 5, closeMinutes: 2 } } });
  const radio = await radioWith(t, ["cumbia", "rock", "pop"], settings);
  const attempts: number[] = [];
  const lines: string[] = [];
  const link = startStationLink({
    url: `ws://127.0.0.1:${port}`,
    station: "mar-de-ajo",
    token: async () => (attempts.push(radio.clock.now()), stationToken()),
    controller: radio.controller,
    chat: radio.chat,
    clock: radio.clock,
    extras: () => ({ chat: { source: "simulated", connected: true }, youtube: null, streamKeys: { live: true, test: false }, engine: ENGINE_DEFAULTS, credentials: { api: true, subscription: false }, deploy: null, librarySync: null, lastBackup: null }),
    log: (l) => lines.push(l),
    ...o,
  });
  t.after(() => link.stop());
  return { ...radio, link, attempts, lines };
}
// The clock moved in steps, so a connection refused for real has its time to be heard.
async function run(clock: { advance(ms: number): Promise<void> }, ms: number, step = 5_000) {
  for (let done = 0; done < ms; done += step) await clock.advance(step);
}

test("C4: ten minutes with the admin down: the music, the votes and the scene go on, and the station reconnects when it is back", async (t) => {
  const address = await anAddress(t);
  const { controller, chat, clock, messages, lastVote, link, attempts } = await radioWithLink(t, address.port);
  const block = controller.block().number;
  const start = clock.now();
  const options = lastVote().options.map((o: { value: string }) => o.value);

  chat.post("@vale", "2");
  chat.post("@nico", "2");
  await run(clock, 6 * MINUTE);
  assert.equal(link.connected(), false);
  const counted = lastVote().options.map((o: { votes: number }) => o.votes);
  assert.deepEqual(counted, options.map((_: string, i: number) => (i === 1 ? 2 : 0)), "the votes are counted");
  await run(clock, 4 * MINUTE + 10_000);

  assert.equal(controller.block().number, block + 1, "the block turned");
  const music = controller.music();
  assert.equal(music.genre, options[1].split("/")[0], "and the voted music plays");
  assert.equal(controller.musicSource().playing, "library");
  assert.equal(controller.sceneClients(), 1, "the scene that goes on air never lost its socket");
  assert.ok(messages.some((m) => m.type === "library_track" || m.type === "track"), "it was sent its tracks");

  // Tried again, never more than a minute apart, and not hammering: 1, 2, 4… up to 60 s.
  const gaps = attempts.slice(1).map((at, i) => at - attempts[i]);
  assert.ok(attempts.length >= 8 && attempts.length <= 20, `${attempts.length} attempts`);
  assert.ok(gaps[0] <= 5_000 && Math.max(...gaps) <= 65_000, `gaps ${gaps}`);
  assert.ok(gaps.at(-1)! >= 55_000, `the last gap ${gaps.at(-1)}`);
  assert.ok(clock.now() - start >= 10 * MINUTE);

  // The admin is back at the same address.
  const storage = await openTestStorage();
  const admin = await startTestAdmin({ storage });
  t.after(() => admin.close());
  address.up(admin.port);
  for (let i = 0; i < 13 && !link.connected(); i++) {
    await clock.advance(5_000);
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(link.connected(), true, "within a minute");
  let config: any;
  for (let i = 0; i < 100 && !config?.station.connected; i++) {
    config = (await admin.request("GET", "/api/config")).json;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(config.block.number, block + 1);
});

test("a link that falls comes back by itself, from a second again only after it held for a while", async (t) => {
  const address = await anAddress(t);
  const admin = await startTestAdmin({ storage: await openTestStorage() });
  address.up(admin.port);
  const { clock, link, attempts } = await radioWithLink(t, address.port);
  for (let i = 0; i < 100 && !link.connected(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(link.connected(), true);
  address.down();
  await admin.close();
  for (let i = 0; i < 100 && link.connected(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(link.connected(), false);
  const again = await startTestAdmin({ storage: await openTestStorage() });
  t.after(() => again.close());
  address.up(again.port);
  await clock.advance(5_000);
  for (let i = 0; i < 100 && !link.connected(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(link.connected(), true);
  assert.equal(attempts.length, 2);
});

test("a machine whose identity gives no token, or never answers, tries again and never breaks the radio", async (t) => {
  let asked = 0;
  const { clock, link, controller, lines } = await radioWithLink(t, 9, { token: () => (++asked % 2 ? Promise.reject(new Error("secret-ish detail")) : new Promise(() => {})) });
  await run(clock, 3 * MINUTE);
  assert.ok(asked >= 4, `asked ${asked} times`);
  assert.equal(link.connected(), false);
  assert.equal(controller.sceneClients(), 1);
  assert.ok(!lines.join("\n").includes("secret-ish"), "the log says the kind of error, never its message");
  assert.ok(lines.length <= 3, `one line when it goes down, not one per attempt: ${lines.length}`);
});

test("a station that stops leaves no timer trying", async (t) => {
  const { clock, link, attempts } = await radioWithLink(t, 9);
  await run(clock, 10_000);
  link.stop();
  const tried = attempts.length;
  await run(clock, 3 * MINUTE);
  assert.equal(attempts.length, tried);
});

test("a save made in the admin while the link is down reaches the station within 30 s, from the database", async (t) => {
  const storage = await openTestStorage();
  const open = () => SettingsStore.open({ db: storage.db, station: storage.station });
  const station = await open();
  const radio = await radioWith(t, ["cumbia"], station);
  const link = startStationLink({ url: "ws://127.0.0.1:9", station: storage.station, token: async () => "t", controller: radio.controller, chat: radio.chat, clock: radio.clock, extras: () => assert.fail("nothing is sent"), log: () => {} });
  t.after(() => link.stop());
  await (await open()).save({ rounds: { repliesPerDay: 42 } }, { by: "dilo@example.com" });
  await run(radio.clock, 35_000);
  await station.flush();
  assert.equal(station.get().rounds.repliesPerDay, 42);
});
