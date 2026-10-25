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

## Control center

One app, two modes. Needs Node 22.18+ and the `claude` CLI logged in.

```bash
npm run dev            # development: open http://localhost:8182 (npm run simulate does the same)
npm run control        # production-like: open http://localhost:8083, as it will run on the VM
```

Both have the control tabs:

- **Estado:** the last round in detail (what Claude received, what it filtered and decided, tokens) and the history.
- **Claude:** switch it on or off, a temporary exception ("Prender 1 hora", "Apagar 8 horas"), a weekly schedule in Argentina time, the round length and caps, and today's usage (tokens read and written, API-equivalent cost, latency). With Claude off nothing is spent: the radio runs on its own and greetings still show.
- **En pantalla:** which viewer messages may appear: greetings (free), kind messages for Estelita and dedications (picked by Claude).
- **Moderación:** blocked users and words.
- **Resumen:** the last 7 days, without storing the chat.

Settings are saved in `data/settings.json` (`data/dev/` for development; `FM_DATA_DIR` on the VM) and apply at once.

Development adds the emulation:

- On the right, the live chat exactly as YouTube would show it: write as anyone ("Otra persona" picks another viewer).
- Under the video, the round status with badges (Claude on/off and why, autopilot, who controls Estelita, the music and the clock), "Ronda ahora" and "Empezar transmisión nueva" (asks once, then clears the chat, the rounds and everything emulated, as if a new stream started; the settings stay), and one line with the latest activity on the beach.
- After "Emular":
  - **Audiencia:** how many people, one batch or a stream (messages per minute, for how long), what they write (music, Estelita and the beach, questions, chatter and greetings, spam, manipulation attempts), languages and how much they agree. Presets fill it in; "Empezar" starts it and the counters show what was sent.
  - **Estelita:** actions (each button says what it does) and states that hold "a mano" until "Automático".
  - **Playa y vida**, **Hora y clima** (time of day, a fake clock, forced or real weather) and **Música** (genre, vibe, BPM, "Automático", next track, mute).
- Every button gives feedback (a busy state and a toast), and the scene reports what happens ("Pasa un perro suelto (labrador) →", "Estelita ladró") in the activity feed of the Estado tab.
- "Simular caída de Claude" (Claude tab): after 3 failed rounds the scene shows "Estelita está de siesta" and runs on autopilot; a good round brings it back.
- Music is asked for as a genre (lofi, bossa, cumbia, reggae, electrónica, jazz) and a vibe (tranqui, arriba, de noche), plus "más rápido" / "más lento".
- Each round spends a little of your Claude plan (Haiku). Rounds only run when there are messages, at most 20 per hour unless you raise the cap.
- Development ports and round length: `FM_SCENE_PORT` (8180), `FM_WS_PORT` (8181), `FM_SIM_PORT` (8182), `ROUND_SECONDS` (30), `ROUNDS_MAX_PER_HOUR` (20). Production-like: `FM_SCENE_PORT` (8080), `FM_WS_PORT` (8081), `FM_CONTROL_PORT` (8083), `FM_DATA_DIR`, `FM_SPAWN_SCENE=0` when the scene runs as its own service.
- `FM_MODE`: production is the default (unset or anything but `development`). `npm run dev` runs in development and refuses `FM_MODE=production`; `npm run control` refuses `FM_MODE=development`. The page header shows the mode: PRODUCCIÓN in red, DESARROLLO in yellow.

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

`node scripts/build-samples.js [--check]` rebuilds `scene/samples/` from the CC0 libraries listed in `scene/samples/LICENSES.md` (needs ffmpeg with libvorbis; `--check` verifies each sample's pitch). Dev-time only: the scene never fetches samples from the internet.

## Music

Each track is a sheet (`schema/track.schema.json`): Claude composes it through the controller (`prompts/track.md`), or the procedural generator (`scene/sheet.js`) does when Claude is off or fails. In the dev center, the Música tab has the creative controls (creativity, motif repetition, complexity, surprises, track length), who composes and the model, "Componer tema nuevo", and the last composition with its time, tokens and cost.
