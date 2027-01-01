# Dilo Radio

Música y Contenido con IA. Dilo Radio (formerly DiloFM and DiluxOne FM; the repository keeps the old name) is a 24/7 generative YouTube live stream from a beach in Mar de Ajó. The scene and the music are generated in real time with code, Estelita is the star, and the chat votes live: the music changes per block by count, and Claude reads what the counting could not.

- Permanent repo rules: [`AGENTS.md`](AGENTS.md)
- Technical specification: [`docs/SPEC.md`](docs/SPEC.md)
- Brain system prompt: [`prompts/round.md`](prompts/round.md)
- Output contract: [`schema/round.schema.json`](schema/round.schema.json)

## Run the scene on the laptop

```bash
npm ci --ignore-scripts   # no dependency runs its install script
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

One app, two modes. Needs Node 26.13.1+ (`nvm use` reads `.nvmrc`) and the `claude` CLI logged in.

```bash
npm run dev            # development: open http://localhost:8182 (npm run simulate does the same)
npm run control        # production-like: open http://localhost:8083, as it will run on the VM
npm run admin          # production's admin on its own, for an Azure App Service (infra/README.md)
```

The admin can run away from the radio (#598): `npm run admin` serves the same page over the records' database, behind Entra ID, and the radio connects out to it (`FM_ADMIN_URL`) and serves no control center of its own. Without that variable the radio keeps its own, on `127.0.0.1`.

Both open on **Administración**: a sidebar grouped by what an admin tunes: Inicio (health at a glance), Monitor (the stream and the chat side by side), Al aire (what shows on screen and the strip's messages), Música (Bloques y sonido: blocks, passes, the vote, the repertoire and audio quality; and the Sala de escucha), Chat (replies per day and moderation), Claude (on/off, schedule, today's usage, budgets and the account it is paid with), Reportes (Resumen, Costos, Registros of every pass with what Claude received and decided, Seguridad and Pedidos sin cubrir) and Datos y retención. Old links (`#/pantalla`, `#/mensajes`, `#/moderacion`, `#/configuracion`) still open the page that holds their control. With Claude off nothing is spent: the radio runs on its own and greetings still show. Settings are saved in `data/settings.json` (`data/dev/` for development; `FM_DATA_DIR` on the VM) and apply at once.

The top bar shows the environment: **PRODUCCIÓN** in red (locked), or **DESARROLLO** in yellow with a switch to the **Laboratorio**, where all the emulation lives and never mixes with Administración:

- The scene and the emulated chat side by side (drag the line between them): write as anyone ("Otra persona" picks another viewer).
- The round status bar: badges (Claude on/off and why, autopilot, who controls Estelita, the music and the clock), "Ronda ahora", "Simular caída de Claude" (after 3 failed rounds the scene shows "Estelita está de siesta" and runs on autopilot) and "Empezar transmisión nueva" (asks once, then clears the chat, the rounds and everything emulated; the settings stay).
- The activity on the beach ("Pasa un perro suelto (labrador) →", "Estelita ladró"), latest first.
- The tools:
  - **Audiencia:** how many people, one batch or a stream (messages per minute, for how long), what they write (music, Estelita and the beach, visits, questions, chatter and greetings, spam, manipulation attempts), languages and how much they agree. Presets fill it in; "Empezar" starts it and the counters show what was sent.
  - **Estelita y visitas:** actions (each button says what it does), states that hold "a mano" until "Automático", and visits by name.
  - **Playa y vida**, **Hora y clima** (time of day, a fake clock, forced or real weather) and **Música** (genre, vibe, BPM, "Automático", next track, mute).
- Every button gives feedback (a busy state and a toast).
- Music is asked for as a genre (lofi, bossa, cumbia, reggae, electrónica, jazz, rock, pop, cuarteto, chacarera, zamba) and a vibe (tranqui, arriba, de noche), plus "más rápido" / "más lento".
- Each round spends a little of your Claude plan (Haiku). Rounds only run when there are messages, at most 20 per hour unless you raise the cap.
- Development ports and pass interval: `FM_SCENE_PORT` (8180), `FM_WS_PORT` (8181), `FM_SIM_PORT` (8182), `FM_PASS_MINUTES` (1, unless settings.json has one). Production-like: `FM_SCENE_PORT` (8080), `FM_WS_PORT` (8081), `FM_CONTROL_PORT` (8083), `FM_DATA_DIR`, `FM_SPAWN_SCENE=0` when the scene runs as its own service (the VM's control unit sets it, so the scene runs without the secrets file); a spawned scene gets only `PATH` and `FM_SCENE_PORT`.
- `FM_MODE`: production is the default (unset or anything but `development`). `npm run dev` runs in development and refuses `FM_MODE=production`; `npm run control` refuses `FM_MODE=development`. 

## Claude: Claude Code or the API, and what it costs

- Two engines (`docs/SPEC.md` 5): `claude-code` (`claude -p`, as before) or `api` (the Messages API directly, without Claude Code's own prompt around ours). In development switch them in Laboratorio → Música → "Cómo se llama a Claude"; in production set `FM_BRAIN_ENGINE=claude-code` or `api`. Production always uses an API key.
- Put your key in a git-ignored `.env.local` at the repo root (`ANTHROPIC_API_KEY=sk-ant-…`); `npm run dev` loads it without overriding the shell. `npm run control` runs in production and never reads it: export the key in the shell for it.
- Measure how well the radio understands the chat: `npm run eval:understanding` (options: `-- --set cases|holdout --engines api,claude-code --classifier-only --no-hints --limit 100 --max-usd 2 --report-dir <folder>`). It runs the golden dataset (`tests/understanding/cases.jsonl`, built by `scripts/build-understanding-cases.mjs`) or the held-out set (`holdout.jsonl`, never used to tune the classifier) through the pre-classifier and through real rounds, scores each field, lists the worst failures and writes `data/dev/eval/<set>-<time>.json` and a Spanish `.md`.
- Measure costs with real calls: `npm run bench:brain` (options: `-- --engines claude-code,api --tracks 10 --rounds 3 --max-usd 2`) or the "Medir costos" button in Laboratorio → Música. It composes tracks and runs rounds for the Tarde tranquila, Hora pico and Viral audiences on each engine, projects the cost per hour and per month with the adaptive round interval, stops at the spend cap and writes `data/dev/bench/<time>.json` and `.md`.

## Test stream with OBS

1. Sources → Browser: URL `http://127.0.0.1:8080`, width 1280, height 720, "Control audio via OBS" on.
2. Settings → Video: base and output 1280×720, 30 fps.
3. Settings → Output: x264, 3000 kbps CBR, keyframe interval 2 s, AAC 128 kbps.
4. Stream to YouTube with a test key.

## Tests

The offline render tests use the devDependency node-web-audio-api, which loads PipeWire's client library on Linux (no PipeWire daemon is needed). On Ubuntu or Debian, install it once before running the tests (`libpipewire-0.3-0` on releases before 24.04); `make pre-pr` installs it itself where it can without a password (as root or with passwordless `sudo`), and otherwise stops before the tests with this command:

```bash
sudo apt-get install libpipewire-0.3-0t64
npm test
```

`npm test` runs every unit test and ends with the files that took longest. Only some files: `npm test -- tests/filter.test.mts`. CI runs them in 4 parts at the same time, each on its own machine; `npm test -- --part=2/4` runs one of them, and `--list` says what would run without running it (`scripts/unit-tests.mjs`).

`npm run vendor` copies Tone.js from `node_modules` into `scene/vendor/` after a version bump.

`node scripts/build-samples.js [--check] [--inventory]` rebuilds `scene/samples/` from the CC0 libraries listed in `scene/samples/LICENSES.md` (needs ffmpeg with libvorbis; `--check` verifies each sample's pitch). Dev-time only: the scene never fetches samples from the internet.

## Music

Each genre is a preset (`presets/genres/*.json`, from the research bible in `docs/music/research/`); after editing one, run `node scripts/build-genres.js`. Each track is a sheet (`schema/track.schema.json`): Claude composes it through the controller (`prompts/track.md`), or the procedural generator (`scene/sheet.js`) does when Claude is off or fails. In production, Administración > Claude > Música sets the creativity, repetition, complexity and the composer model (Haiku or Sonnet), saved in `settings.json`. In the dev center, the Música tab has the creative controls (creativity, motif repetition, complexity, surprises, track length), who composes and the model, "Componer tema nuevo", and the last composition with its time, tokens and cost.
