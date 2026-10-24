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

- `http://127.0.0.1:8080/?panel=1` opens the debug panel: Estelita's states, time of day, waves, mood, BPM, sample round, greetings, next track and nap. It never shows without `?panel=1`.
- `?demo=1` fills the overlay with sample data.
- The browser blocks audio until a click: press "Tocá para escuchar". On the VM, Chromium runs with `--autoplay-policy=no-user-gesture-required` and the button never shows.
- Without a WebSocket the scene runs on autopilot (the hourly schedule).

To try the WebSocket messages, in another terminal:

```bash
npm run fake-round -- --every 20             # ws://127.0.0.1:8081 (FM_WS_PORT to change it)
npm run fake-round -- --every 20 --autopilot # also shows "Estelita está de siesta"
```

If you change a port, pass the WebSocket URL to the scene: `?ws=ws://127.0.0.1:<port>`.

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
