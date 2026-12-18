// infra/stream.sh, fm-stream's command, run against a stub ffmpeg that records its arguments, echoes a message
// with the output URL (as the real one does when the connection fails) and exits with the code it is told.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "..", "infra", "stream.sh");
const KEY = "abcd-efgh-ijkl-mnop-qrst";

function run(t, opts = {}) {
  // An explicit key: undefined runs it with no YT_STREAM_KEY at all.
  const key = "key" in opts ? opts.key : KEY;
  const code = opts.code ?? 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-stream-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const argsFile = path.join(dir, "args");
  const stub = path.join(dir, "ffmpeg");
  fs.writeFileSync(
    stub,
    [
      "#!/usr/bin/env bash",
      `printf '%s\\n' "$@" > ${JSON.stringify(argsFile)}`,
      'last="${!#}"',
      'echo "[flv @ 0x1] Failed to connect to $last: Connection refused" >&2',
      'echo "progress to $last"',
      `exit ${code}`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const env = { PATH: process.env.PATH, FFMPEG: stub };
  if (key !== undefined) env.YT_STREAM_KEY = key;
  if (opts.display !== undefined) env.DISPLAY = opts.display;
  if (opts.frame !== undefined) env.FM_ONAIR_FRAME = opts.frame;
  const r = spawnSync("bash", [SCRIPT], { env, encoding: "utf8" });
  const args = fs.existsSync(argsFile) ? fs.readFileSync(argsFile, "utf8").trimEnd().split("\n") : [];
  return { ...r, args };
}

// The value that follows a flag.
const after = (args, flag) => args[args.indexOf(flag) + 1];

test("stream.sh runs SPEC 4.3's ffmpeg: the display at 1280x720 30 fps, the sink, H.264 and AAC to YouTube with the key (C1)", (t) => {
  const r = run(t);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.args, [
    "-hide_banner", "-nostats", "-loglevel", "warning",
    "-thread_queue_size", "128", "-f", "x11grab", "-draw_mouse", "0", "-framerate", "30", "-video_size", "1280x720", "-i", ":99",
    "-thread_queue_size", "1024", "-f", "pulse", "-i", "fm.monitor",
    "-c:v", "libx264", "-preset", "veryfast", "-b:v", "3000k", "-maxrate", "3000k", "-bufsize", "6000k",
    "-pix_fmt", "yuv420p", "-g", "60",
    "-af", "aresample=async=1:first_pts=0",
    "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
    "-f", "flv", `rtmp://a.rtmp.youtube.com/live2/${KEY}`,
  ]);
});

test("stream.sh encodes to null while YT_STREAM_KEY is empty, and says so (C1)", (t) => {
  for (const key of [undefined, ""]) {
    const r = run(t, { key });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.args.slice(-3), ["-f", "null", "-"]);
    assert.ok(!r.args.some((a) => a.startsWith("rtmp://")));
    assert.match(r.stderr, /YT_STREAM_KEY is empty/);
  }
});

test("stream.sh holds the stream steady: 3000 kbps constant, keyframe every 2 s at 30 fps, veryfast preset (C2)", (t) => {
  const { args } = run(t);
  assert.equal(after(args, "-b:v"), "3000k");
  assert.equal(after(args, "-maxrate"), "3000k");
  assert.equal(after(args, "-bufsize"), "6000k");
  assert.equal(Number(after(args, "-g")) / Number(after(args, "-framerate")), 2);
  assert.equal(after(args, "-preset"), "veryfast");
  assert.equal(after(args, "-b:a"), "128k");
});

test("stream.sh ends with ffmpeg's exit code, so Restart=always brings the live back (C4)", (t) => {
  for (const code of [0, 1, 255]) assert.equal(run(t, { code }).status, code);
});

test("stream.sh never lets the stream key out: ffmpeg's messages reach the log with it masked (C5)", (t) => {
  const r = run(t, { code: 1 });
  const out = r.stdout + r.stderr;
  assert.ok(!out.includes(KEY), out);
  assert.match(r.stderr, /Failed to connect to rtmp:\/\/a\.rtmp\.youtube\.com\/live2\/<stream key>: Connection refused/);
  assert.match(r.stderr, /progress to rtmp:\/\/a\.rtmp\.youtube\.com\/live2\/<stream key>/);
  // A key with characters a pattern would read as special is masked literally too.
  const odd = "a.b*c[d]e?f";
  const r2 = run(t, { key: odd, code: 1 });
  assert.ok(!(r2.stdout + r2.stderr).includes(odd), r2.stderr);
  assert.match(r2.stderr, /live2\/<stream key>/);
});

test("stream.sh grabs the display in DISPLAY, the one fm-stream gets from display.env, and :99 when it is unset (C2)", (t) => {
  const moved = run(t, { display: ":98" });
  assert.equal(moved.status, 0, moved.stderr);
  const grab = moved.args.indexOf("x11grab");
  assert.ok(grab > 0, "-f x11grab");
  assert.equal(moved.args[moved.args.indexOf("-i", grab) + 1], ":98");
  assert.ok(!moved.args.includes(":99"), "never the fixed :99 another app may hold");
  for (const display of [undefined, ""]) {
    const r = run(t, { display });
    assert.equal(r.args[r.args.indexOf("-i", r.args.indexOf("x11grab")) + 1], ":99", String(display));
  }
});

test("C3: both inputs have a raised thread queue, the video's kept small (a raw frame is 3.7 MB), and the audio goes through a resampler that keeps its timestamps monotonic; the output is unchanged", (t) => {
  const { args } = run(t);
  const grab = args.indexOf("x11grab");
  const pulse = args.indexOf("pulse");
  const queues = args.flatMap((a, i) => (a === "-thread_queue_size" ? [i] : []));
  assert.equal(queues.length, 2, "one per input");
  assert.ok(queues[0] < grab && queues[1] > grab && queues[1] < pulse, "before each input's -f");
  // The queue counts packets: a pulse packet is bytes, an x11grab packet is a raw 1280x720 bgr0 frame (3.69 MB).
  const video = Number(args[queues[0] + 1]);
  const audio = Number(args[queues[1] + 1]);
  assert.ok(video > 64 && video <= 128, `video thread_queue_size ${video}: raised from 64, at most 128 (about 470 MB)`);
  assert.ok(video * 1280 * 720 * 4 <= 500e6, "the video queue holds at most 500 MB of raw frames");
  assert.ok(audio >= 1024, `audio thread_queue_size ${audio}`);
  const filter = after(args, "-af");
  assert.match(filter || "", /^aresample=async=1(:|$)/, "the audio is resampled to keep its timestamps monotonic");
  assert.ok(args.indexOf("-af") > args.indexOf("fm.monitor"), "an output option, after the inputs");
  // The output format stays: 1280x720 at 30 fps, H.264 3000 kbps, keyframe every 2 s, AAC 128 kbps at 44.1 kHz.
  const output = args.slice(args.indexOf("-c:v")).filter((a, i, all) => a !== "-af" && all[i - 1] !== "-af");
  assert.deepEqual(output.slice(0, -3), ["-c:v", "libx264", "-preset", "veryfast", "-b:v", "3000k", "-maxrate", "3000k", "-bufsize", "6000k", "-pix_fmt", "yuv420p", "-g", "60", "-c:a", "aac", "-b:a", "128k", "-ar", "44100"]);
  assert.equal(after(args, "-video_size"), "1280x720");
  assert.equal(after(args, "-framerate"), "30");
});

test("C1: with FM_ONAIR_FRAME set, stream.sh also writes Monitor's frame from the same x11grab input it encodes; the YouTube output is unchanged", (t) => {
  const FRAME = "/run/diluxone-onair/frame.jpg";
  const plain = run(t);
  const r = run(t, { frame: FRAME });
  assert.equal(r.status, 0, r.stderr);
  // Everything up to and including the YouTube output is exactly what it was without the frame.
  assert.deepEqual(r.args.slice(0, plain.args.length), plain.args);
  assert.equal(plain.args.at(-1), `rtmp://a.rtmp.youtube.com/live2/${KEY}`);
  // Then one more output: the grab (input 0's video, no second grab of the display), one 640x360 JPEG every 2 s,
  // replaced atomically so the control server never reads half a file.
  assert.deepEqual(r.args.slice(plain.args.length), [
    "-map", "0:v", "-vf", "fps=1/2,scale=640:360", "-q:v", "6", "-f", "image2", "-update", "1", "-atomic_writing", "1", FRAME,
  ]);
  assert.equal(r.args.filter((a) => a === "x11grab").length, 1, "one grab of the display");
  // Without a key the frame is still written after the null output.
  const nokey = run(t, { key: undefined, frame: FRAME });
  assert.deepEqual(nokey.args.slice(-16, -13), ["-f", "null", "-"]);
  assert.equal(nokey.args.at(-1), FRAME);
  // An empty FM_ONAIR_FRAME adds nothing.
  assert.deepEqual(run(t, { frame: "" }).args, plain.args);
});
