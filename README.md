# DiluxOne FM

24/7 generative YouTube live stream from a beach in Mar de Ajó. The scene and the music are generated in real time with code, Estelita is the star, and the chat votes on changes in rounds that Claude decides.

- Permanent repo rules: [`AGENTS.md`](AGENTS.md)
- Technical specification: [`docs/SPEC.md`](docs/SPEC.md)
- Brain system prompt: [`prompts/round.md`](prompts/round.md)
- Output contract: [`schema/round.schema.json`](schema/round.schema.json)

## Run the scene on the laptop

```bash
npm install
npm run scene          # http://127.0.0.1:8080 (FM_SCENE_PORT to change it)
```

- `http://127.0.0.1:8080/?panel=1` opens the debug panel: Estelita's states, time of day, waves, genre, vibe, BPM, sample round, greetings, next track and nap. It never shows without `?panel=1`.
- `?demo=1` fills the overlay with sample data.
- The browser blocks audio until a click: press "Tocá para escuchar". On the VM, Chromium runs with `--autoplay-policy=no-user-gesture-required` and the button never shows.
- Without a WebSocket the scene runs on autopilot (the hourly schedule).

To try the WebSocket messages, in another terminal:

```bash
npm run fake-round -- --every 20             # ws://127.0.0.1:8081 (FM_WS_PORT to change it)
npm run fake-round -- --every 20 --autopilot # also shows "Estelita está de siesta"
```

If you change a port, pass the WebSocket URL to the scene: `?ws=ws://127.0.0.1:<port>`.

## Chat simulator

Emulates the YouTube chat and runs the real rounds with the real brain (`claude -p` with the subscription you are logged in with), so you can watch what changes on screen and what the bot answers. Needs Node 22.18+ and the `claude` CLI logged in.

```bash
npm run simulate       # open http://localhost:8182
```

- The scene plays on the left (click it once to hear the music), the live chat on the right.
- Type as any user (the ↻ button picks another one) or use the quick buttons: requests in Spanish, English and Portuguese, music requests and "¿qué música hay?", an injection attempt, spam, greetings, a forced tie, a burst of viewers, and "Multitud" (300 viewers at once, to see the summarized reply).
- Music is asked for as a genre (lofi, bossa, cumbia, reggae, electrónica, jazz) and a vibe (tranqui, arriba, de noche), plus "más rápido" / "más lento".
- Every 30 s a round runs if there were valid messages; "Ronda ahora" forces one. Below the scene: grouped requests and votes, filtered messages with their reason, what the brain received and what it decided, and how long it took.
- "Romper cerebro" makes the brain fail: after 3 failed rounds the scene shows "Estelita está de siesta" and runs on autopilot; a good round brings it back.
- Each round spends a little of your Claude plan (Haiku). Rounds only run when there are messages, at most 20 per hour.
- Ports and round length: `FM_SCENE_PORT` (8180), `FM_WS_PORT` (8181), `FM_SIM_PORT` (8182), `ROUND_SECONDS` (30), `ROUNDS_MAX_PER_HOUR` (20).

## Test stream with OBS

1. Sources → Browser: URL `http://127.0.0.1:8080`, width 1280, height 720, "Control audio via OBS" on.
2. Settings → Video: base and output 1280×720, 30 fps.
3. Settings → Output: x264, 3000 kbps CBR, keyframe interval 2 s, AAC 128 kbps.
4. Stream to YouTube with a test key.

## Tests

```bash
npm test
```

`npm run vendor` copies Tone.js from `node_modules` into `scene/vendor/` after a version bump.
