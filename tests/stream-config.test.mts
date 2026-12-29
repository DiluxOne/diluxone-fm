// C4 (#597): a transmission change saved in Administración writes FM_RUN_DIR/stream.json and restarts the stream
// through the browser step's trigger (streamRestarter's file), or the stack step's when the resolution changed; and
// infra/stream.sh builds its ffmpeg command line from that file, falling back to today's 720p30 when it is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SettingsStore } from "../controller/settings.ts";
import { streamKeyCheck, watchTransmission } from "../controller/stream-config.ts";
import { restartFiles, streamConfigFile, streamRestarter } from "../controller/paths.ts";

const STREAM_SH = fileURLToPath(new URL("../infra/stream.sh", import.meta.url));
const SCREEN_SH = fileURLToPath(new URL("../infra/lib/screen-size.sh", import.meta.url));
const LIVE_KEY = "live-key-1234-abcd";
const TEST_KEY = "test-key-9876-wxyz";

function runDir(t: { after: (fn: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-stream-config-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // The station's own folder (#599): FM_RUN_DIR/mar-de-ajo when FM_STATION_ID is unset.
  fs.mkdirSync(path.join(dir, "mar-de-ajo"));
  return dir;
}

function printCommand(dir: string, env: Record<string, string> = {}) {
  const r = spawnSync("bash", [STREAM_SH, "--print-command"], { env: { PATH: process.env.PATH!, FM_RUN_DIR: dir, YT_STREAM_KEY: LIVE_KEY, YT_TEST_STREAM_KEY: TEST_KEY, ...env }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test("C4: a bitrate change writes stream.json, touches the browser step's trigger, and stream.sh uses the new value", (t) => {
  const dir = runDir(t);
  const env = { FM_RUN_DIR: dir, YT_STREAM_KEY: LIVE_KEY };
  const store = new SettingsStore();
  const stop = watchTransmission(store, env);
  t.after(stop);
  const triggers = restartFiles(env);
  // At start: the file, and no restart.
  assert.deepEqual(JSON.parse(fs.readFileSync(streamConfigFile(env), "utf8")), { width: 1280, height: 720, fps: 30, videoKbps: 3000, audioKbps: 128, keyframeSeconds: 2, streamKey: "live" });
  assert.equal(fs.existsSync(triggers.browser), false);
  assert.match(printCommand(dir), /-video_size 1280x720 .*-b:v 3000k -maxrate 3000k -bufsize 6000k .*-g 60 .*-b:a 128k/);

  store.update({ transmission: { videoKbps: 4500, keyframeSeconds: 3, audioKbps: 160 } });
  assert.equal(JSON.parse(fs.readFileSync(streamConfigFile(env), "utf8")).videoKbps, 4500);
  assert.ok(fs.existsSync(triggers.browser), "the browser step's trigger was touched by the save");
  assert.equal(fs.existsSync(triggers.stack), false, "not the stack's");
  // The browser step's trigger is streamRestarter's file (the one the broadcast recovery touches), and only it.
  let touched = "";
  const original = fs.writeFileSync;
  t.mock.method(fs, "writeFileSync", (file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
    touched = String(file);
    return (original as (...a: unknown[]) => void)(file, ...rest);
  });
  streamRestarter(env)();
  t.mock.restoreAll();
  assert.equal(touched, triggers.browser, "the file the save touched is streamRestarter's");
  const line = printCommand(dir);
  assert.match(line, /-b:v 4500k -maxrate 4500k -bufsize 9000k/);
  assert.match(line, /-g 90 /, "30 fps × 3 s");
  assert.match(line, /-b:a 160k/);
  assert.match(line, /-video_size 1280x720/);
  assert.ok(!line.includes(LIVE_KEY) && !line.includes(TEST_KEY), "the key is masked");
  assert.match(line, /<stream key>$/);
});

test("C4: a resolution change touches the stack step's trigger, and the display and the kiosk go 1920x1080", (t) => {
  const dir = runDir(t);
  const env = { FM_RUN_DIR: dir };
  const store = new SettingsStore();
  t.after(watchTransmission(store, env));
  const triggers = restartFiles(env);
  assert.throws(() => store.update({ transmission: { resolution: "1080p30" } }), /confirm1080/, "1080p needs its confirmation");
  assert.equal(fs.existsSync(triggers.stack), false, "a refused change restarts nothing");
  store.update({ transmission: { resolution: "1080p30", confirm1080: true } });
  assert.ok(fs.existsSync(triggers.stack), "the stack step's trigger");
  assert.equal(fs.existsSync(triggers.browser), false, "not the browser's alone");
  const line = printCommand(dir);
  assert.match(line, /-thread_queue_size 64 -f x11grab -draw_mouse 0 -framerate 30 -video_size 1920x1080 /);
  const sized = (cmd: string[]) => spawnSync("bash", [SCREEN_SH, ...cmd], { env: { PATH: process.env.PATH!, FM_RUN_DIR: dir, FM_SCREEN_SIZE_PRINT: "1" }, encoding: "utf8" }).stdout.trim();
  assert.equal(sized(["/usr/bin/Xvfb", ":99", "-screen", "0", "1280x720x24", "-nolisten", "tcp"]), "/usr/bin/Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp");
  assert.equal(sized(["/opt/diluxone/bin/chromium", "--kiosk", "--window-size=1280,722"]), "/opt/diluxone/bin/chromium --kiosk --window-size=1920,1082");
});

test("C4: a missing or invalid stream.json keeps today's 720p30, 3000k and 2 s keyframes, value by value", (t) => {
  const dir = runDir(t);
  const today = /-thread_queue_size 128 -f x11grab -draw_mouse 0 -framerate 30 -video_size 1280x720 .*-b:v 3000k -maxrate 3000k -bufsize 6000k -pix_fmt yuv420p -g 60 .*-b:a 128k/;
  assert.match(printCommand(dir), today, "no file");
  fs.writeFileSync(path.join(dir, "mar-de-ajo", "stream.json"), "{ not json");
  assert.match(printCommand(dir), today, "broken file");
  fs.writeFileSync(path.join(dir, "mar-de-ajo", "stream.json"), JSON.stringify({ width: 640, height: 480, fps: 60, videoKbps: 99_999, audioKbps: 100, keyframeSeconds: "$(touch /tmp/x)", streamKey: "other" }));
  assert.match(printCommand(dir), today, "every value out of bounds");
  fs.writeFileSync(path.join(dir, "mar-de-ajo", "stream.json"), JSON.stringify({ videoKbps: 2000 }));
  assert.match(printCommand(dir), /-video_size 1280x720 .*-b:v 2000k .*-g 60 /, "a good value alone is taken");
  const sized = spawnSync("bash", [SCREEN_SH, "/usr/bin/Xvfb", "1280x720x24"], { env: { PATH: process.env.PATH!, FM_RUN_DIR: dir, FM_SCREEN_SIZE_PRINT: "1" }, encoding: "utf8" }).stdout.trim();
  assert.equal(sized, "/usr/bin/Xvfb 1280x720x24");
});

test("C4: the test key is used only when chosen and loaded; choosing a missing key is refused and the previous choice stays", (t) => {
  const dir = runDir(t);
  fs.writeFileSync(path.join(dir, "mar-de-ajo", "stream.json"), JSON.stringify({ streamKey: "test" }));
  const r = spawnSync("bash", [STREAM_SH, "--print-command"], { env: { PATH: process.env.PATH!, FM_RUN_DIR: dir, YT_STREAM_KEY: LIVE_KEY, YT_TEST_STREAM_KEY: TEST_KEY, FM_STREAM_URL_BASE: "rtmp://example.invalid/live2" }, encoding: "utf8" });
  assert.match(r.stdout, /-f flv rtmp:\/\/example\.invalid\/live2\/<stream key>/);
  assert.ok(!r.stdout.includes(TEST_KEY) && !r.stderr.includes(TEST_KEY));

  const noTest = new SettingsStore({ check: streamKeyCheck({ YT_STREAM_KEY: LIVE_KEY }) });
  assert.throws(() => noTest.update({ transmission: { streamKey: "test" } }), /No hay clave de prueba cargada en esta radio/);
  assert.equal(noTest.get().transmission.streamKey, "live");
  const withTest = new SettingsStore({ check: streamKeyCheck({ YT_STREAM_KEY: LIVE_KEY, YT_TEST_STREAM_KEY: TEST_KEY }) });
  assert.equal(withTest.update({ transmission: { streamKey: "test" } }).transmission.streamKey, "test");
  // Another save leaves the key alone: it is checked only when it changes.
  const noKeys = new SettingsStore({ check: streamKeyCheck({}) });
  assert.equal(noKeys.update({ transmission: { videoKbps: 2500 } }).transmission.videoKbps, 2500);
});
