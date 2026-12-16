# DiloFM · Technical specification v1

Reference document to build DiloFM (formerly DiluxOne FM, #421; the repository, units and identifiers keep the old name). The decisions in this document are made: they are not reopened unless Dilo asks. The permanent rules of the system live in `AGENTS.md`.

## 1. What it is

A 24/7 live stream on YouTube. It shows a beach scene of the Atlantic coast (Mar de Ajó) drawn with code, with real-time generative music. The star is Estelita, Dilo's dog. The audience asks for changes in the chat, in any language; every 3 minutes the system gathers the requests, Claude groups them and decides, and the scene, the music and the banner change. The bot replies once per round in the chat.

## 2. Decisions made

| Topic | Decision |
|---|---|
| Infrastructure | A single Azure VM does everything: scene, music, encoding, streaming and rounds |
| Azure subscription | `MVP 2026` (every resource of the radio goes there) |
| Region | East US |
| VM | `Standard_D2pls_v5` (2 ARM64 vCPU, 4 GiB). No B-series: they are burstable and run out of credits under sustained CPU |
| Operating system | Ubuntu 24.04 LTS ARM64 |
| Public IP | Standard SKU with routing preference `Internet` (cheapest egress) |
| Disk | 32 GB StandardSSD_LRS |
| Resolution | 1280×720 at 30 fps |
| Video | H.264 (libx264, preset veryfast), 3000 kbps CBR, keyframe every 2 s |
| Audio | AAC 128 kbps, 44.1 kHz, stereo |
| Capture | No OBS. Chromium on Xvfb + PulseAudio + ffmpeg straight to RTMP |
| On-screen text | HTML/CSS layer of the scene page itself |
| Music | Tone.js (MIT) in the browser |
| Drawing | Canvas 2D, fixed internal resolution 1280×720 |
| Brain | Headless Claude Code (`claude -p`) with Dilo's subscription through `CLAUDE_CODE_OAUTH_TOKEN`. No API key |
| Model | `haiku` |
| Controller | Node.js 26.13.1+ with TypeScript, run directly through Node's type stripping (erasable syntax only, no build step) |
| Blocks and passes | The music changes per block (30 min; its vote closes 5 min before the end) by the chat's live count; Claude speaks once a pass (every 5 min), only if there were valid messages and only to read what the classifier could not (`controller/block.ts`) |
| Chat | YouTube Data API v3: `liveChatMessages.streamList` (gRPC) to read, with `liveChatMessages.list` polling as fallback; `liveChatMessages.insert` to reply |
| Language | Code, contracts and docs in English. On-air text in Rioplatense Spanish. The chat may write in any language |

Estimated 24/7 cost: about US$ 128 per month (VM US$ 50, egress US$ 73, disk and IP US$ 6). Claude stays within the subscription.

## 3. Architecture

```
                         VM Standard_D2pls_v5 · East US
┌────────────────────────────────────────────────────────────────────────┐
│  VIDEO (always on)                                                     │
│  scene/ ──http:8080──> Chromium kiosk (Xvfb :99, 1280x720)             │
│                              │ audio → PulseAudio sink "fm"            │
│                              ▼                                         │
│                         ffmpeg x11grab + pulse ──RTMP──> YouTube Live  │
│                                                                        │
│  BLOCKS (30 min) AND PASSES (5 min, if there was chat)                 │
│  YouTube chat ──streamList──> controller/                              │
│     filter → live count → pass: claude -p (no tools) → validation      │
│        └──WebSocket :8081──> scene         └──insert──> YouTube chat   │
│                                                                        │
│  AUTOPILOT: if the brain fails, the scene follows the hourly schedule  │
└────────────────────────────────────────────────────────────────────────┘
```

All ports (8080, 8081) listen only on `127.0.0.1`. The only way in from the internet is SSH, restricted to Dilo's IP.

## 4. Components

### 4.1 Scene (`scene/`)

Static page opened in Chromium. Three stacked layers:

1. **Background canvas** (1280×720 internal, scaled with CSS): sky, sun or moon, sea, waves, shoreline with foam, wet and dry sand, dune with grass, the Mar de Ajó pier, a yellow beach umbrella, Estelita.

**The pier** (`scene/pier.js`): the real one opened in 1936, 270 m of reinforced concrete, the longest in La Costa. It is built in meters and projected with the shared camera (`scene/space.js`): it runs straight out to sea on the left of the frame, rooted on the sand behind the dune with a short stair up from the beach, a 3 m deck 1.5 m above the sand (lower than the real one so its surface reads from the beach camera), rows of piles every 6 m with tie beams, white rails on both sides that converge on the vanishing point, lamp posts every 30 m on the far side and a wider platform at the end. The water rises and falls at the piles with a ring of foam, and the swash reaches the root's footings now and then. The concrete takes the light of the moment and darkens when wet; far parts fade into the haze, much sooner in fog; the lamps glow from dusk, with a pool on the deck and a reflection on the water. The static structure is drawn into two offscreen layers (behind and in front of the fisherman), redrawn only when the light, the fog or the wetness change.
2. **HTML overlay layer**: text and graphics that change with the chat.
3. **Debug panel**: only visible with `?panel=1`. Sliders and buttons for every parameter. It never appears on the stream.

**Scene parameters** (the same as the round contract):

- `waves`: 0.0 to 1.0. Height and frequency of the waves, and volume of the sea sound.
- `estelita`: `sitting` | `watching_sea` | `trotting` | `chasing_foam` | `sleeping`.
- `time_of_day`: `auto` | `day` | `dusk` | `night`. The field stays in the contract, but the sky, the hour and the rain are **always real** (Mar de Ajó, Argentina time): the deterministic decision (`controller/decide.ts`) keeps `auto` on every round and counts such requests as `real_time` in `decided`, so the brain (and the template reply) answer with humor that it is real time. Only the dev center can force a period (`dev` `clock`/`time`). On `auto` the period follows the real sunrise and sunset of the day (from the weather reading; 6:30 and 19:30 without one), `scene/weather-model.js` `periodAt`: dawn from 0.6 h before sunrise to 0.9 h after, dusk from 0.6 h before sunset to 0.8 h after, day between them, night the rest. The coast faces east: the sun rises out of the sea and sets behind the beach.
- `waves` follow the chat within what the real weather allows (`weatherModel.clampWaves`, applied in `controller/decide.ts` on every round): without a reading the chat decides; in a storm (WMO 95–99) at least 0.75; otherwise at most `0.45 + wind_kmh / 45` (capped at 1) and at least `wind_kmh / 90`.

**Transitions**: every parameter change is interpolated over 4 to 8 seconds. Changing `time_of_day` fades the palette over at least 10 seconds.

**Estelita's character sheet** (mandatory for the drawing; reference photo in `docs/estelita.jpg`):

- Shiny black coat; darker and with highlights when wet.
- Big ears, upright and pointed, with a dark pink inside.
- Narrow vertical white stripe on the chest, with a small horizontal cross.
- Long, thin legs; the toes of all four paws are white.
- Long sighthound muzzle with grey hairs at the tip. Black nose.
- Honey-colored eyes. Almost always with the tongue out.
- Sighthound body: deep chest, tucked waist, long thin tail.
- The tail wags to the music's BPM. Visible breathing.
- States: `sitting` (sighthound sit: hindquarters tucked, front legs straight, tail curled around her side), `watching_sea` (standing near the water, facing the sea, ears alert), `trotting` (wanders the whole beach in depth along curved paths, with pauses to sniff), `chasing_foam` (runs toward the foam when the wave pulls back and comes back), `sleeping` (sits, lies down, rests her head on her paws on the dune, slow breathing).

**Estelita in depth** (`scene/estelita.js`): she is a small 3D model projected onto the beach, so the same body shows in profile, three-quarters, facing the camera or walking away; she grows when she comes toward the camera. She turns along arcs (head first, then shoulders, then hips), never flips, and every change runs on continuous curves and springs. Now and then she looks at the camera and tilts her head; she barks now and then and when another dog shows up. She never settles under the overlay cards.

**Real sizes, one perspective** (`scene/space.js`): a pinhole camera 2.4 m above the sand. On ground row y something is (y − horizon) / 2.4 pixels per meter tall, and every figure is sized in meters with it: Estelita 0.76 m at the withers and about 1.06 m to the ear tips (a little bigger than life, so she reads well next to people), adults 1.55–1.90 m, other dogs by breed, gulls 0.42 m, sanderlings 0.16 m, the umbrella 2.1 m. Everyone has a footprint on the ground (Estelita 0.42 m, a person 0.28 m); nobody walks through anybody (steering around, slowing down, then a final separation in meters), interactions stop at a natural distance, and figures are drawn far to near by their ground row over one shared shadow layer. A test measures the drawn sizes at several depths and another one checks that no footprints overlap with the beach full.

**Chasing the foam**: like the real Estelita, she runs after the water when it pulls back, dashes side to side along the foam line biting at it (head lunges, snapping jaws, foam bits), play-bows between dashes, and hops back when a wave comes in, all on the real swash. A bite is a short burst of snaps, each straight down to the foam and back up, and she snaps on the run too; she never holds her head down at the water, and never sniffs there: a sniff asked at the water line is done after a few steps up the beach (#398). She shakes the water off only after she has been in the sea.

**People** (`scene/human.js`): a 3D-lite model about 7.5 heads tall with a real walk (planted feet, heel-to-toe roll, knees bending forward from IK, two bobs per cycle, counter-swinging arms, steady head), a jog with a flight phase, a crouch with a hip hinge to pet her, a wave with the elbow up, and sitting on a beach chair; profile, three-quarter, front and back views.

**Life on the beach** (`scene/life.js`): gulls and sanderlings that land, run with the foam and fly off when she comes close; other dogs of different breeds, loose or on a leash; people walking, jogging, with a mate or a beach chair (some sit for a while), with a flashlight at night; a fisherman at dawn (or from the dev center) who walks in behind the dune, climbs the pier's stair, walks out along the deck, casts over the near rail, stands with the rod (casting again now and then) and walks back off when life sends him home; his feet stay on the deck, his size follows the depth, and the near rail covers him. Now and then someone stops to greet her: she goes over, sits and gets petted. Walkers, with or without a dog on the leash, never start on a lane through where Estelita lies when another is free, and coming toward her they go round her at a walk, the leashed dog on its person's side; with no free lane they take the nearest way round, slowed, and never turn back because of her (#429). Everything is random, capped (at most 2 people, 1 loose dog, 1 flock of each kind at a time), quieter at night, and kept above the overlay cards. Barks are recorded takes (`scene/samples/barks/`, CC0, built by `scripts/build-samples.js`) played by `scene/sfx.js` under the music: singles and a double, a playful yip while Estelita plays and a soft one at night, each bark a different take or pitch (±1 semitone, the other dogs shifted by their size) and a slightly different gain; until the takes load a bark is skipped, never synthesized.

**Dev API** (no UI in the scene): `FM.estelita.act(action)` with `FM.estelita.ACTIONS` (`bark`, `look_at_camera`, `head_tilt`, `shake`, `sniff`, `sit`, `lie_down`, `zoomies`, `wander`); `FM.life.trigger(kind)` with `FM.life.TRIGGERS` (`seagulls`, `shorebirds`, `dog`, `person`, `person_greets`, `jogger`, `leash`, `mate`, `chair`, `fisherman`); `FM.life.setDensity(0..2)`; `FM.life.clear()`.

**Overlay** (48 px safe margins). The scene is what people came to see, often on a big screen: the overlay is quiet, nothing ever sits in the middle, and nothing covers Estelita.

- Always on screen, and nothing else: the small text logo "DiloFM" ("Dilo" with the "FM" badge) at the top left, as far from the top edge as the pill, with "Radio con IA" under it (small, the AI disclosure, always), and at the top right, against the frame's top edge, one small subtle pill "● En vivo · Mar de Ajó · 8:54 PM" (Argentina time in AM/PM). Whenever the controller provides the weather, one fixed line right under the pill, right-aligned with it, smaller (18 px, the type scale's floor, #441) and fainter (0.92) than the pill's text, shows it: "12 °C · nublado · Clima: Open-Meteo.com", with its attribution in the same line (Open-Meteo's data is CC BY 4.0 and asks for attribution next to it), built from the latest reading (`weatherModel.lineText`), always on while there is a reading and hidden with no gap while there is none (#437). The pill and the weather line never cover the moon or the sun: both fade out together while either would (#430, #437). In the chat every bot reply starts with the prefix `🤖 DiloFM (IA): ` (`BOT_PREFIX`, built from `BOT_NAME` in `controller/chat.ts` and added by each sink right before it posts), because YouTube shows the reply under the streaming channel's name, which may be any (the owner's personal channel); the channel description (`docs/youtube-description.es.md`) says it too.
- Bottom left: a slim strip that carries the radio's activity (`scene/ticker.js`, #443) and never goes empty while an activity kind is on: between the moments and the rotating messages, an idle cycle of what plays ("Suena: cumbia tranqui"), the vote ("Votación: cumbia 4 · reggae 2 · cierra en 3:12", labels and counts only, while there are votes) and how to take part ("Escribí un género: cumbia, jazz, lofi…", "Saludá a Estelita y salís en pantalla"), each its own kind in Mensajes en pantalla. When the bot replied in the chat after a pass, the fixed line "La radio le respondió al chat" (the controller's fieldless `chat_replied`, never the reply's text). The moments come with a fade and slide: a round result, with no round number ("Ganó la cumbia", 10 s, interrupts anything else), a new track ("♪ Cumbia arriba · Estelita baila con la espuma", 10 s), the nap note while on autopilot ("Estelita está de siesta · la radio sigue sola", 10 s, again every 4 minutes), and, rotating, the messages of Administración > Mensajes en pantalla (`scene/strip-messages.js`: the AI disclosure "Esta música es creada con inteligencia artificial en tiempo real" about every 5 minutes, the nap note, custom ones; each with its own on/off, text, interval and duration), and every few minutes a tip ("Pedí en el chat: «que Estelita duerma»", 8 s; `scene/help.js`, never the same twice in a row). While it shows, it carries the "próxima ronda en m:ss" countdown.
- The strip shows every message whole (#318): it stays in the left two thirds of the frame (right edge at most 853px at 1280×720), at 24px (#373) the tips and the nap note sit on one line and the AI disclosure on two, a longer one wraps to at most two lines, never an ellipsis; a message is limited to what fits in two lines (`LIMITS.textMax`, 90 characters, in `scene/strip-messages.js`), and a text saved under the old 110-character limit is shortened at a word boundary on load, with no ellipsis, and recorded in the settings audit (`settings.shorten`).
- Bottom right: chat greetings as small bubbles that slide in one at a time, stay as long as the greetings kind of Mensajes en pantalla says (10 s by default, at least 8) and fade (at most two at once, 2 s apart); every greeting shows within 10 s of arriving: while others wait a bubble leaves after 8 s, and when even so one would wait longer (a burst of 5 or more), the waiting ones fold into one summary bubble "N personas saludaron a Estelita" ("1 persona saludó a Estelita" for one viewer) followed by the latest (3 at most) that still show in time. The box is capped so it never reaches the frame's middle third. Only when it has been quiet for a while, now and then and briefly, an invitation ("Mandá tus saludos y salen en pantalla", varied).
- Out of Estelita's way: five times a second the scene checks her screen box (and anyone standing next to her); a strip or a greeting that would cover them fades out meanwhile.
- Sizes favor short text over big text: legible on a phone, discreet on a TV.

Fonts downloaded into `scene/fonts/` (OFL license). Nothing in the scene depends on the internet.

**WebSocket client**: connects to `ws://127.0.0.1:8081` and reconnects by itself with backoff. Messages it accepts:

```json
{ "type": "round", "round": 32, "scene": {...}, "music": {...}, "screen": "..." }
{ "type": "greetings", "items": [{ "author": "@lean", "text": "saludos desde Córdoba" }] }
{ "type": "track", "title": "Estelita persigue la espuma", "number": 12 }
{ "type": "hello", "mode": "development" | "production" }
{ "type": "status", "mode": "normal" | "autopilot" | "off" }
{ "type": "next_pass", "seconds": 300 }
{ "type": "block", "endsAt": 1793212800000, "closesAt": 1793212500000 }
{ "type": "vote", "fields": [{ "field": "music.genre", "onAir": { "value": "bossa", "label": "bossa nova" }, "values": [{ "value": "cumbia", "label": "cumbia", "votes": 12, "share": 0.8 }] }], "endsAt": 1793212800000, "closesAt": 1793212500000 }
{ "type": "weather", "temperature": 12, "description": "nublado", "code": 3, "cloud": 90,
  "precipitation": { "rain": 0.4, "showers": 0, "snow": 0 }, "wind": { "speed": 23, "direction": 158, "gusts": 47 },
  "visibility": 37460, "isDay": false, "sunrise": "05:49", "sunset": "19:12", "moon": 0.42, "forced": true }
{ "type": "track_sheet", "number": 12, "sheet": { ... } }
```

`track_sheet` carries the sheet of the track that starts now (section 6.4), validated by `scene/sheet.js`; the scene plays it only if it is for the genre and vibe playing (`sheet.fits`): a sheet never changes the genre. The controller composes for the music the scene plays: the latest round's, the autopilot's for the hour before the first round (the scene also runs the autopilot until it sees a round), or the dev center's "a mano", which goes through the controller (`setManualMusic`, re-sent to a scene that reloads). In dev mode the scene reports `track_started` (when the track really crossfades in) or `track_skipped` (with why) as activity lines carrying the track number; the controller emits them as `track_result`. `next_pass` says when the next pass is; `block` when the block's music changes ("la música cambia en 12:30" on the strip) and when its vote closes; `vote` is the live count (4.4), drawn by `scene/vote.js` as small bars at the bottom left, next to what is on air, fading while they would cover Estelita, every text through `textContent`. None of them carries a handle. `weather` comes from the controller (`controller/weather.ts`), which polls Open-Meteo (free, no key) for Mar de Ajó every 10 minutes: temperature, WMO code (described in plain Spanish), cloud cover in %, precipitation in mm (rain, showers, snow), wind at 10 m (km/h, the direction it comes from in degrees, gusts), visibility in m, `isDay`, and the day's sunrise and sunset (local "HH:MM", America/Argentina/Buenos_Aires). The moon phase (0 new, 0.5 full) is computed locally (`weatherModel.moonPhase`, mean synodic month). Every field but temperature and description is optional, so the old minimal message stays valid; `scene/weather-model.js` `validate` is the single validator (scene and dev center). `forced: true` marks a dev-center simulation. Without it there is no weather line under the pill and the sky is clear.

The scene draws the reading (`scene/sky-weather.js`, eased over about 6 s, 1.5 s for a dev-center simulation): one "veil" (how covered the sky is: cloud cover, any rain, a storm or fog) drives the light, so an overcast or rainy sky is grey with no blue left and no sun or moon (a thin overcast leaves only a diffuse glow), a storm is dark slate with a low heavy shelf of cloud over the sea, and the sea, the sand and the light go darker and duller with it; cloud layers from cloud cover (few to overcast), drizzle, rain and showers as a bounded pool of slanted streaks with splashes and darker wet sand with puddle sheen, storms (dark sky, lightning over the sea, rough waves), fog from visibility (one smooth vertical veil over the whole scene, never a band: the sky and its clouds washed white-grey, the horizon and the pier's end gone, far figures sinking into it, the near sand nearly clear), wind (grass sway, cloud drift, rain slant, and on the sea a short chop, whitecaps and streaks on the breaker's foam from a moderate breeze up, eased over a few seconds in `scene/beach.js`, none on calm water), the moon phase as seen from the southern hemisphere, and stars hidden by clouds. The particles live in fixed typed arrays (320 drops, 40 splashes): nothing is allocated per frame. For the rest of the scene it exposes `FM.weather.current()`: `{ precipitation, drizzle, snow, storm, cloud, fog, wind, windKmh, windX, gust, wetness, temperature, description, forced }`, all eased and 0..1 except `windKmh` and `temperature` (°C), `windX` −1..1 (screen direction the wind blows to), `wetness` rising with rain and drying slowly after it, and `FM.weather.onThunder(fn)`, called a few seconds after each lightning with its strength: `scene/main.js` plays it as `sfx.thunder(strength)` (`scene/sfx.js`), a brown-noise rumble low-passed under 1 kHz, louder and longer (2.5 to 6 s) with the strength, on the sound effects' bus under the music. The beach life can read it to thin the crowd in the rain or dress people for the cold, and Estelita can fold her ears in the wind or get wet fur; those consumers are not built yet. Without a WebSocket, the scene runs by itself on autopilot.

### 4.2 Music (`scene/music.js`)

Tone.js in the browser, playing **track sheets** (section 6.4): one sheet per track with the form, the chords, a groove per section, the instruments, a motif and how to develop it, fills, surprises and the dynamics.

- **Who writes the sheets**: with a controller, Claude as composer (section 5.1), or the controller's procedural generator when Claude is off, over its hourly cap, slow or wrong. Standalone (no WebSocket), the scene's own generator (`scene/sheet.js`, the same code). The engine always plays composed music from a sheet; a bucket with enough approved recorded tracks plays the library instead (below).
- **Parameters**: `genre`, `vibe` and `bpm` (60 to 130, inside the genre's range, or the vibe's own when it has one: cumbia tranqui stays at 88-94). People ask in plain words: "poné cumbia", "algo más tranqui", "bossa de noche", "más rápido". A new genre or vibe starts at the preset's bpm for that vibe; within the same one the bpm moves at most 8 and stays in the range. A sheet may nudge the tempo ±4 bpm.
- **Genre presets** (`presets/genres/<id>.json`, validated by `presets/genre.schema.json`; `presets/genres/index.json` says which are enabled and which genres we do not play yet stand in for which). One file per genre holds everything about it: name, meter, tempo range and typical bpm per vibe, swing, the grooves (percussion lanes, bass and comp lines, organ bubble, arpeggio), fills, the defining lanes, the kick, the genre's touches (`fx`: crackle, hi-hat triplets, dub throws, sidechain), harmony (allowed modes, mode per vibe, colors, the bible's progressions for the composer, the generator's progressions, chord color), the instrument allow-list, melody (range, cells, how sparse), surprises, keywords and the artists people name. They come from the research bible in `docs/music/research/` (`genres.json`, `genres.md`, `SOURCES.md`, `legal-musica.md`), and each preset says which bible preset it ports (`research`). A genre may have styles (`styles` in `presets/genres/index.json`; today cumbia's: clásica, villera, pop, santafesina, peruana and colombiana): each is a preset `presets/genres/<genre>_<style>.json` with `styleOf` and `style`, whose fields replace the genre's (grooves, tempo, instruments, harmony, form…) and whose `name` is what people read ("cumbia villera"). The genre's first style is what the genre alone means: a bare "cumbia" is clásica, and the music state carries `style` only for the others. `node scripts/build-genres.js` builds from them `scene/genre-data.js` (read through `scene/genres.js` by the scene and the controller; `genres.get(genre, style)` merges a style over its genre), the genre and style enums of the round, brain and track schemas and the catalog block of `prompts/round.md`; a test fails if any of them is out of date.
- **Tempo**: the engine's bpm counts the preset's `meter.engineBeat`. Bossa counts half notes, so engine 60–76 is real bossa at ♩ = 120–152 with the clave over one engine bar; the chat prompt and the dev center show the real tempo ("66 BPM (♩ = 132)").
- **Genres** (`genre`, on screen in Spanish): `lofi` (lofi hip hop: swung boom-bap and lazy variants, vinyl crackle), `bossa` (bossa nova: batida with the thumb, bossa clave on the rim, surdo kick, upright), `cumbia` (cumbia argentina: güiro "ch-chiki", congas, bongos, cowbell, accordion), `reggae` (roots: one drop, rockers, steppers, dub, lovers rock; straight skank and organ bubble over swung sixteenths), `electronic` ("electrónica", chill house: pumping pad and bass, arpeggios), `jazz` (swing ride, brushes, a straight latin groove, walking bass).
- **Grid tokens**: drums `x` accent, `o` normal, `.` ghost, `-` rest. Bass `R` root, `2`–`8` chord degrees, `a` chromatic approach, `d` diatonic approach, `N` the next chord's root played early, `~` hold, `-` rest, or `walk`. Comp `X` long chord, `x` short chord, `b` the low note alone, `m` a muted chop, `~` hold, `-` rest.
- **Instruments**: real CC0 multisamples in `scene/samples/` (`scene/samples/LICENSES.md`): VSCO 2 CE and VCSL (upright piano, vibraphone, marimba, flute, clarinet, muted trumpet, tenor sax, harp, kalimba and the Latin percussion), two drum kits with velocity layers and round robins (a studio kit from Virtuosity Drums, brushes from Swirly Drums), an upright bass (Sneakybass), an electric bass with flatwounds (Swagbass), a nylon guitar (FreePats), and for the Latin genres (#372) a button accordion, a fingered electric bass, a clean electric guitar and the cumbia keyboard (FreePats, the keyboard processed from a square lead into the cumbia/cuarteto patch), a solo violin (VSCO 2 CE) and timbales, güira and bombo legüero from Freesound CC0 sounds pinned by id; about 5.7 MB of mono OGG (25 MB at most, checked by `tests/samples.test.js`) built by `scripts/build-samples.js` and played by `scene/multisample.js` (the velocity picks the layer, the round robins rotate). `scene/samples/INVENTORY.json` records every file's license, author, pinned source URL and checksums (the evidence against a false Content ID claim); a test keeps it complete and CC0-only. They load in the background: until an instrument is ready its synth plays. Synths stay where nothing CC0 exists or they are the style: the house kick and synth bass, pads, organ, melodica, Rhodes. Each cumbia style, cuarteto, chacarera and zamba lists only sampled instruments in its preset (`instruments.comp`, `lead`, `bass` and `percussion`), so once the samples load none of them plays a synth.
- **Mix** (each preset's `mix`): the kit and which lanes come from another kit, the sampled or synth kick, each part's bus (level, EQ, compression, pan, reverb and delay sends), where each drum lane sits and how loud, and what ducks under the kick. Every part sends to one shared room (an impulse response generated in code: early reflections, a tail that darkens), and a gentle cut at 320 Hz keeps the 200–500 Hz range clear. Parts enter and leave by section as the preset's `arrangement` says.
- **Master** (a radio's chain): gentle glue compression, a little parallel tape saturation, warmth under 110 Hz, the tone shaping above, a slow auto-gain toward about -14 LUFS (it brings loud genres down more than it pushes quiet ones up), a limiter and a soft-clip ceiling at -1 dBFS.
- **Playing a sheet**: chords voice-led per bar; the groove per section, half or double time when a surprise asks; a fill on the last bar of a section with `fill` and a crash into the next one when the energy is up; `stop_time` (only the downbeat) and `drum_break` (drums alone) bars; `key_up`/`key_down` move everything a whole step from that bar on. The melody develops the motif per section (`motif`, `answer`, `vary`, `sequence_up`/`down`, `invert`, `rhythm_shift`, `solo` over the chords, `rest`), snapped to chord tones on strong beats. Section energy drives velocities, which layers play and the brightness. Humanized timing and velocity. When the form ends before the next sheet arrives, the body loops with the motif varied.
- **Vibes** (`vibe`): `chill` ("tranqui"), `upbeat` ("arriba": brighter, more energy), `night` ("de noche": darker, more reverb); a vibe change applies inside the current track on the next bar.
- **Transitions**: a new sheet crossfades over 2 bars from the next bar line, scheduled on the audio clock (no transport callback has to arrive); bpm ramps over 4 s, one ramp at a time (a change during a ramp waits for it: overlapping ramps corrupt the transport's timeline).
- **Never silence** (`scene/director.js`): a new genre or vibe plays at once, a procedural bridge in the new music from the next bar, and the composer's sheet crossfades in when it arrives if it still fits (a stale one is dropped, `track_skipped`). A watchdog meters the music (the sea apart) and, if nothing is heard for 2 s while the audio runs and is not muted, starts a procedural track for what should play (activity `watchdog`); it holds while a new track fades in. Every scene connected to the controller (the Monitor, the Inicio preview, the Laboratorio, another tab) runs its own watchdog, so its `watchdog` line says which one fired: `scene: { id, embed }` (a short random id picked when the page loads and kept across reconnects, `FM.activity.source`, and where it is framed, from the `embed` query parameter: `monitor`, `preview`, `lab`, or `standalone` without one or with an unknown one), `db` (the music level it measured, to 0.1 dB, `null` for −∞) and `running` (whether its audio context ran). The control center adds `embed` where it frames the scene (`app.sceneUrl(embed)`); it is only a label for diagnosis, and the mode still comes only from the controller's `hello`. The feed line says where: "Sin música por 2 s en el Monitor (escena a3f9): arranca el generador con rock tranqui" ("en la vista previa de Inicio", "en el Laboratorio", "en una escena suelta"); the Laboratorio's feed shows the level and the audio state in the line's tooltip ("−84.2 dB · audio andando"). The watchdog climbs a ladder while the music stays silent (#347): at 2 s the replay above; 10 s later, still silent, the music is rebuilt on a new audio context with the controller's last sheet if it still fits, else a procedural one (#428, below: the old `music.restart()` reused the context that had gone silent); 30 s after that the page reloads (`location.reload()`), at most once every 10 minutes (a `sessionStorage` stamp, `fm.musicReload`). Once the ladder started, only sound coming back resets it. A track's step loop and a vibe change start at the next bar as an explicit transport tick (`"<ticks>i"`), never `"@1m"`: Tone 15 reads `"@1m"` as the next bar's AudioContext time at the current bpm, which after an hour at another tempo lands minutes ahead of the transport (the night the music went quiet). In every mode the scene reports its music every 5 s and at each step, `{ "type": "music_state", "scene": { id, embed }, "running", "transport": "started"|"stopped"|"paused", "db", "playing", "late"?, "recovery"?: { "stage": "replay"|"restart"|"reload", "at" }, "stuck"?, "freed"? }` (`stuck`: how many walkers and dogs the beach's watchdog freed since the page loaded, a non-negative integer, sent once there is one; `freed`: who it freed since the page's last report, at most 8, each `{ "who": "person"|"dog"|"friend"|"estelita", "band": "left"|"center-left"|"center"|"center-right"|"right" }`, the frame in fifths where the body stood, `left` being the pier's first piles, #391, enums only, anything else drops the report; the controller logs one JSON line `{ "sceneStuck": n, "embed", "freed"? }` each time a page's count grows, #368: kinds and bands only, never names, coordinates or chat data) (`playing`: the music bus above silence, from the meter alone; the fade-in hold is only for the page's own watchdog, since every rescue re-arms it and would hide a failing ladder from the controller; `late`: the late notes of the last minute, an integer from 0 to 10 000, optional so an older page still validates). The music has room to play (#370, `scene/music-timing.js`): Tone's context is made with `latencyHint: "playback"` and a `lookAhead` of 0.3 s before any node, every step counts as late when the audio clock had already passed its time, and the drawing has a frame budget (about 20 ms of the 33 ms frame): after a frame over it, the next ones skip the people's shadows, half the rain's drops and its splashes, and every other sea update, until the frames are back under it; Estelita, the beach, the people and the overlay always draw. The controller keeps the kiosk's count in `health.music.lateNotes` (`{ perMinute, at } | null`) and logs `music late notes: N/min` at most once a minute while it is above 0. The controller (`controller/music-health.ts`) counts only the `standalone` scene (the kiosk), records every recovery it reports (`music_recovery`, info) and, when the kiosk stays silent for 90 s or reports nothing for 60 s while a scene is connected, records `music_browser_restart` (high) and writes `FM_DATA_DIR/browser-restart`, at most once every 15 minutes; `fm-browser-restart.path` restarts the browser and then the stream (section 4.3). The controller itself never restarts or signals `fm-stream`. It also measures what goes on air (#359, `controller/on-air-level.ts`), since the page's report cannot see a sound lost between Chromium and PulseAudio: with `FM_ONAIR_DEVICE` set (`fm.monitor` in `fm-round.service`) it reads one second of the sink's monitor every 30 s with one fixed ffmpeg command and keeps its peak level; when every read for 60 s is below −70 dBFS (no waves either) while the kiosk says it plays, it records `music_onair_restart` (high) and asks for a restart, sharing the 15-minute limit. That path climbs a ladder (#414): the first restart is `browser` (the same as the page's), and while the air is still silent at the next allowed restart it is `audio` (`FM_DATA_DIR/audio-restart`: PulseAudio, the browser and the stream), then `stack` (`FM_DATA_DIR/stack-restart`: `fm-xvfb`, `fm-audio`, `fm-browser` and `fm-stream`, never `fm-scene`: `fm-round` `Requires=` it, so its restart would restart the controller and lose the ladder it keeps in memory), which repeats; the event's `details.step` and `health.music.lastRestart.step` say which. The page's path stays the browser restart and never moves the ladder. The air audible again (at or above −70 dBFS) for 15 minutes without a break (`ON_AIR_RECOVERED_MS`; a failed read is no break) starts the ladder over at `browser`; a sound that comes back for a minute or two and goes again does not. A failed read is no measurement, never a silence. Inicio shows the music's state, the level on air, the last restart and the last recovery (section 4.5). The music falls behind (#428): when the browser's audio thread cannot render the graph in real time, the context says "running" while nothing reaches the air. The page measures its context's clock against `performance.now()` (`scene/music-timing.js` `behindMeter`): under 90% of real time for 5 s, still for 2 s while running, or a rising late-note count past the stream's tolerance is `behind`. The report adds `"behind"` (a boolean), `"clockRatio"` (0 to 2) and `"load"` (0 to 10, the render load at the page's Audio quality, measured by the kiosk alone in a hidden frame of its own, `scene/load-probe.html`, 30 s after it loads, 15 s after a new quality and every 10 minutes), and `recovery.stage` may be `"rebuild"`. The page's ladder puts the rebuild first when behind and after the replay when silent (in place of the old engine restart): `music.rebuild()` disposes every node, closes the old context and builds the room on a new one, the sheet playing from its first bar. The page's rebuilds, its own and the controller's together, are at most one every 2 minutes (`REBUILD_EVERY_MS`, the watchdog's `canRebuild`; a refused one waits), and after one the ladder starts over only once the music is heard and in time for 30 s on end (`CLEAR_SECONDS`), so a `behind` that flaps climbs to the reload instead of rebuilding again; after a rebuild the meter takes the late-note count as its baseline. The probe's ticks run on the page's main thread and yield to its event loop every 4 ms (`SLICE_MS`, `scene/render-cost.js` `renderClock`), between the graph's and the engine's builds too. The controller asks the kiosk alone for `{ "type": "music_rebuild" }` (never Monitor, the preview or the lab) when the air is silent or the kiosk behind while it plays for 15 s, recorded as a high `music_recovery` with stage `rebuild`, at most one every 2 minutes; the restarts above follow only when it is still so 45 s after it (`REBUILD_GRACE_MS`).
- **Tracks**: every `trackMinutes` (default 5) a new track; a round that changes the genre or the vibe starts one too (the brain's `track_title` becomes the composer's hint). While the composer works, a genre change plays a sheet from the scene's generator so the music changes at once.
- Mix: shared reverb and delay buses, glue compressor, the music's own level, a −6 dB high shelf at 4.5 kHz and a 10 kHz low-pass, limiter on the master; the sea stays under the music. Average around −14 to −17 dBFS.
- **The library** (#485, `controller/library.ts`): recorded instrumental tracks generated offline with ACE-Step on Dilo's PC, kept outside the repository in `FM_DATA_DIR/library/` (`data/dev/library/` in development), one folder per bucket (`<genre>-<vibe>`, a style as `<genre>-<style>-<vibe>`, the vibe slugged: `cumbia-tranqui`, `jazz-de-noche`) and described by `library.json` (`schema/library.schema.json`; the controller refuses a manifest that fails it and composes as before): per track its id (`<bucket>-NN`), genre (a catalog value), vibe (`tranqui`, `arriba`, `de noche`), file, duration, bpm and key when known, its integrated loudness (`loudnessLufs`, ffmpeg ebur128 on import) and `gainDb` (−16 − loudness, applied at playback: the file stays byte-identical, its sha256 is its identity), status (`pending`, `approved`, `discarded`), rating 1 to 5 and provenance (tool and version, model license, date generated, the prompt). Writes are atomic and locked (`library.json.lock`), re-read under the lock, so the import and the controller never lose each other's entries. `npm run library:import -- <folder>` (`scripts/library-import.mjs`) copies every `<genre>-<vibe>-NN.mp3` (and its optional `<name>.json` sidecar: prompt, bpm, key, seed, tool, version, modelLicense, generatedAt) as pending, refusing with the reason a genre or vibe outside the catalog, a prompt that names an artist (`artistNamedIn`) or a file that is not an MP3; the same file twice is a no-op, and it never deletes. Administración > Sala de escucha > Temas nuevos lists the pending tracks by bucket with a summary per bucket, plays each in the page only (`GET /api/library/<id>/audio`, behind the admin guard) and approves, discards or rates it (`POST /api/library/approve|discard|rate`, audited `library.approve|discard|rate`). Only approved tracks go on air: when a block's bucket has at least `library.minApproved` (6) approved tracks the controller composes nothing for it and sends `{ "type": "library_track", number, id, title, gainDb, crossfadeSeconds }`, picked by `pickLibraryTrack` (weighted by rating, unrated as 3; never one played in the block or within `library.repeatHours`, 3, read from `tracks.library_id`), the next one `library.crossfadeSeconds` (4) before the end or when the scene reports `{ "type": "track_ended", id }`; otherwise the block composes as before (the music "a mano" keeps priority). The scene asks the controller's socket server for `GET /library/<id>` (127.0.0.1 only, approved ids only, never a path; 404 otherwise) and plays it through an `<audio>` element into a gain and the master, outside the tone shaping above but into the meter, so the watchdogs and `music_state` see it; it crossfades from and into sheets and between tracks, and a rebuild replays it from its start. Its title is the catalog's template ("Cumbia tranqui"), never the file name or the prompt; it is kept in `tracks` with source `library` and its `library_id` (migration 9), and the public feed's `composedBy` says `library`.

### 4.3 Streamer (`infra/`)

- `Xvfb :99 -screen 0 1280x720x24`. The display is `:99` unless `/etc/diluxone/display.env` names another (`provision.sh --home` writes it when another app holds `:99`); `fm-xvfb`, `fm-browser` and `fm-stream` read it and `stream.sh` grabs `$DISPLAY`.
- PulseAudio with a null sink `fm`, used as Chromium's default output.
- Chromium (Playwright's, at the repo's `@playwright/test` version, with an AppArmor profile for its sandbox): `--kiosk --start-fullscreen --window-size=1280,722 --window-position=0,-1 --force-device-scale-factor=1 --disable-infobars --autoplay-policy=no-user-gesture-required --no-first-run --no-default-browser-check --hide-crash-restore-bubble --password-store=basic --disable-features=Translate,TranslateUI --lang=es-AR --accept-lang=es-AR,es --user-data-dir=/run/diluxone-browser --noerrdialogs` with `LANGUAGE=es_AR:es`, pointing at `http://127.0.0.1:8080`. The frame shows the page alone, edge to edge: with no window manager a window of exactly the screen's size comes out 1279x719, so the window is 1280x722 at `0,-1`, where the centred 16:9 scene draws at scale 1 from row 0 to 719; `--disable-infobars` hides Chrome for Testing's bar; the UI language (on Linux from `LANGUAGE`, not `--lang`) matches the page's, so Translate offers nothing. The profile is the unit's `RuntimeDirectory` (mode 0700), removed on every stop, so a restart shows no restore or first-run bubble. Not the snap, which misbehaves under systemd.
- ffmpeg:

```bash
ffmpeg -thread_queue_size 128 -f x11grab -draw_mouse 0 -framerate 30 -video_size 1280x720 -i :99 \
  -thread_queue_size 1024 -f pulse -i fm.monitor \
  -c:v libx264 -preset veryfast -b:v 3000k -maxrate 3000k -bufsize 6000k \
  -pix_fmt yuv420p -g 60 \
  -af aresample=async=1:first_pts=0 \
  -c:a aac -b:a 128k -ar 44100 \
  -f flv "rtmp://a.rtmp.youtube.com/live2/$YT_STREAM_KEY" \
  -map 0:v -vf fps=1/2,scale=640:360 -q:v 6 -f image2 -update 1 -atomic_writing 1 "$FM_ONAIR_FRAME"
```

The last line is Monitor's on-air picture (#392), added only when `FM_ONAIR_FRAME` is set (`/run/diluxone-onair/frame.jpg`, a `RuntimeDirectory=` tmpfs of `fm-stream.service`, mode 0750): one 640x360 JPEG every 2 s of the same grab it encodes, replaced atomically. The YouTube output and its settings are unchanged, and no second process grabs the display.

System units in `infra/systemd/` that run as the `diluxone` user (no sudo, with `loginctl enable-linger`), installed by `infra/provision.sh`, all with `Restart=always` and `RestartSec=5`. systemd reads `/etc/diluxone/secrets.env` (root, mode 600) and hands its values to the process, which a user unit could not. Everything binds to `127.0.0.1`; Xvfb runs with `-nolisten tcp` and PulseAudio with only its unix socket (in `/run/diluxone-pulse`). `fm-stream` runs `infra/stream.sh`, which encodes to null while `YT_STREAM_KEY` is empty, masks the key in everything ffmpeg writes and ends with ffmpeg's exit code. `fm-round` runs `controller/control.ts` with `FM_MODE=production` and the `api` engine. ffmpeg grabs without the pointer (`-draw_mouse 0`), and the scene hides its cursor on air (`cursor: none` outside dev mode), so no pointer is ever drawn in the stream (#369). `fm-stream` only `Wants=` the browser, so stopping the browser never stops the stream. The music watchdog's last resort: `fm-browser-restart.path` watches `/var/lib/diluxone/browser-restart` and starts `fm-browser-restart.service`, a root oneshot that runs only `systemctl restart fm-browser.service fm-stream.service`, at most 2 times in 15 minutes: a browser restart alone sends ffmpeg's PulseAudio timestamps backward ("Non-monotonic DTS") and the live stutters until the stream restarts too (#347). The on-air ladder's next steps (#414) are two more pairs alike, `fm-audio-restart.{path,service}` (`/var/lib/diluxone/audio-restart`, `systemctl restart fm-audio.service fm-browser.service fm-stream.service`) and `fm-stack-restart.{path,service}` (`/var/lib/diluxone/stack-restart`, `systemctl restart fm-xvfb.service fm-audio.service fm-browser.service fm-stream.service`, never `fm-scene`: `fm-round` `Requires=` it, and restarting it would restart the controller and its in-memory ladder), each one fixed command, never reading its file, at most 2 times in 15 minutes. `fm-browser` sets no `PULSE_LATENCY_MSEC` (#428): Chromium sets its own output buffer, so it did nothing. `stream.sh` gives each input its own thread queue, so a slow stretch of encoding never blocks the grab or the sink: 1024 packets for the sound, whose packets are bytes, and 128 for the grab, whose packets are raw 1280x720 frames of 3.7 MB (about 470 MB, 4 s), so a stalled encoder cannot fill the memory or add a lag that never recovers; and passes the audio through `aresample=async=1`, which keeps its timestamps monotonic ("Queue input is backward in time", #370). `infra/verify.sh` checks the restarts, the frame on the display (the page fills 1280x720), the pointer (fm-stream's ffmpeg, or its `stream.sh` while stopped, grabs with `-draw_mouse 0`), the ports, the secrets and the music watcher on the VM; `verify.sh onair-frame`, outside the default run, checks that Monitor's on-air frame exists and is younger than 10 s.

| Service | What it runs | Depends on |
|---|---|---|
| `fm-xvfb` | Xvfb :99 | |
| `fm-audio` | PulseAudio with sink `fm` | |
| `fm-scene` | static server of `scene/` on 127.0.0.1:8080 | |
| `fm-browser` | Chromium kiosk | fm-xvfb, fm-audio, fm-scene |
| `fm-stream` | ffmpeg to YouTube | wants fm-browser |
| `fm-round` | round controller | fm-scene |
| `fm-browser-restart.path` | watches the music watchdog's trigger file, starts `fm-browser-restart.service` (root oneshot: `systemctl restart fm-browser.service fm-stream.service`) | |
| `fm-audio-restart.path` | the on-air ladder's second step (#414), starts `fm-audio-restart.service` (root oneshot: `systemctl restart fm-audio.service fm-browser.service fm-stream.service`) | |
| `fm-stack-restart.path` | the on-air ladder's last step (#414), starts `fm-stack-restart.service` (root oneshot: `systemctl restart fm-xvfb.service fm-audio.service fm-browser.service fm-stream.service`) | |

### 4.4 Block controller (`controller/`)

Node.js 20+ with TypeScript. Modules:

- `youtube.ts`: the YouTube chat source and sink.
  - Gets an access token from the refresh token and refreshes it before expiry or on a 401.
  - Finds the active broadcast with `liveBroadcasts.list` (`broadcastStatus=active`), once, and takes the chat id from its video: `videos.list` (`part=liveStreamingDetails`) `activeLiveChatId`, the chat viewers write in, falling back to the broadcast's `snippet.liveChatId` only when the video has none or `videos.list` fails at the lookup (issue #395: on 2026-12-06 the broadcast's id named a chat nobody wrote in).
    - It caches the chat id and the video id in `FM_DATA_DIR/youtube-chat.json`, so a restart reuses them without calling `liveBroadcasts.list`; a cache with no video id is looked up again. When that chat ended the id is dropped (the day's quota count stays); the whole cache is dropped after 30 days.
    - With no broadcast live it looks again after 1 minute, doubling up to 30 minutes. It never loops.
    - The cached chat id is checked against the video's `activeLiveChatId` at start and every 3 hours (`chatCheckMs`), on a timer of its own so it runs while the stream is open too: one `videos.list` call. When they differ the active id replaces the cached one and reading resumes on it at once. When the video is gone or names no active chat the id is dropped and the broadcast looked up again, except when the id already is the broadcast's fallback: then it is kept, so a video that never names an active chat costs no lookup per check. No check runs while the quota is exhausted.
    - A silence watchdog looks every 15 minutes, with no call unless it acts: live, and nothing received for 2 hours (`silentWarnMs`), one `videos.list` call; with viewers it re-resolves the chat id once (until a message arrives) and warns, counts only: the log line and `chatWarning` (`at`, `silentMinutes`, `viewers`, `replaced`), shown on Inicio as "Chat de YouTube sin mensajes". A message clears it.
    - The broadcast recovery (issue #412: on 2026-12-10 YouTube ended the broadcast after 16 days while `fm-stream` kept pushing to the same key, and the radio was off YouTube for 20 hours). While it waits for a broadcast, 6 minutes after the wait began (`recoverAfterMs`) the check timer looks, then every 2 minutes (`recoverCheckMs`), doubling up to 30 minutes while there is nothing to do: `liveStreams.list` (`part=id,cdn,status`, `mine=true`, 1 unit) finds the stream whose ingestion name is `YT_STREAM_KEY`; nothing happens without that key, when it equals `YT_TEST_STREAM_KEY`, or when the stream is not pushing (`streamStatus` not `active`, or health `noData`). Then `liveBroadcasts.list` (`broadcastStatus=completed`, 1 unit) takes the newest ended broadcast; none, nothing. Otherwise it creates one: `videos.list` (`part=snippet`, 1) for the category, `liveBroadcasts.insert` (50) with the previous title, description, privacy (copied, never changed), made-for-kids and settings with `enableAutoStart` on and `enableAutoStop` off, `liveBroadcasts.bind` (50) to the live key's stream and `videos.update` (50) with the title, description and category. It starts only when the day's quota covers the whole sequence, in the same budget. After 2 minutes (`autoStartWaitMs`) it looks at the new broadcast (1 unit); when auto-start has not fired it writes the music watchdog's trigger file (`FM_DATA_DIR/browser-restart`), so `fm-browser-restart.path` restarts the browser and the stream and the reconnection starts it. The controller never signals `fm-stream` and makes no `transition` call. At most one an hour (`recreateMinIntervalMs`), the time of the last creation kept in the cache file; a creation due sooner is refused with no write. Each creation is a `high` `broadcast_recreated` event and each refusal a `high` `broadcast_recreate_refused` event (once per ended broadcast), with broadcast ids only; `broadcastRecovery` (`at`, `outcome`, `previousId`, `newId`, `restarted`) shows on Inicio as "Transmisión de YouTube". The keys, the title and the description never reach a log, an event, the status or the cache. To keep the radio off YouTube on purpose, stop `fm-stream`.
  - Reads with `liveChatMessages.streamList`, which YouTube recommends for live chat.
    - It is a server-streaming gRPC call (`youtube.api.v3.V3DataLiveChatMessageService/StreamList` on `youtube.googleapis.com:443`, `controller/stream_list.proto` from the official guide), with the access token as `authorization: Bearer` metadata.
    - A connection costs 5 units, plus 5 for each response it pushes, and stays open while YouTube pushes new messages. When the server closes it, it reconnects with the last `nextPageToken`, so nothing is lost; one that closes within 10 s is retried with backoff.
    - The first page of a fresh stream is the backlog and never votes, and the bot's own messages (the radio's channel with the prefix) are skipped. A line from the radio's channel without the prefix is the owner typing: it is listed in the control center as the owner's, but never votes, reaches the brain or goes on screen.
    - `UNAUTHENTICATED` refreshes the token. `FAILED_PRECONDITION` or `NOT_FOUND` (chat ended or gone) or `offlineAt` forgets the chat. `RESOURCE_EXHAUSTED` for quota waits for the reset.
    - After three other failures in a row it falls back to `liveChatMessages.list` polling for 30 minutes, then tries the stream again.
  - The `list` fallback follows `nextPageToken` and honors `pollingIntervalMillis`, paced by the quota: the day's replies are reserved first and the remaining list calls are spread until the reset. With the default quota that is about one poll every 3.6 minutes. `FM_YOUTUBE_TRANSPORT=list` forces it.
  - Replies with `liveChatMessages.insert`, the text being `withBotPrefix(text, 200)`: the prefix `🤖 DiloFM (IA): ` plus the reply, shortened at a word so the whole message is at most 200 code points (YouTube's limit). The simulator posts the same.
  - Quota (issue #357), counted as Google charges it, out of `YT_QUOTA_PER_DAY` (10,000 by default), which resets at midnight in Los Angeles (not the Argentina day):

    | Call | Units |
    |---|---|
    | `liveBroadcasts.list` (the lookup) | 1 |
    | `videos.list` (the video's active chat id and viewers) | 1 |
    | `liveChatMessages.list` (one page) | 5 |
    | `liveChatMessages.insert` (one reply) | 20 |
    | `streamList` connection | 5 |
    | each response a `streamList` pushes (`COSTS.streamResponse`) | 5 |
    | a call refused with 401 (its retry is charged again) | its cost |
    | a `quotaExceeded` answer | 0 |

    - The day's count is kept in `FM_DATA_DIR/youtube-chat.json` with the chat id (written at most every 30 s, on stop and on exhaustion), so a restart on the same Pacific day continues it; an ended chat drops only the id.
    - When the stream's spend so far today (measured over at least 10 minutes), carried on to the reset, would eat the replies still to come, it closes the stream and polls with `list`, paced, until the reset.
    - On `quotaExceeded` (or with no units left) it stops calling YouTube until the reset plus a minute, saved in the cache so a restart waits too, and then resumes by itself; replies are skipped meanwhile. Other errors back off from 2 s to 5 minutes.
    - Inicio shows the count against the limit, the reset time in Argentina time, a warning above 80 % and the end of a back-off.
    - Budget per hour on air, default settings: replies up to 12 an hour (one a pass) = 240 units, capped at `repliesPerDay` (300, 6,000 a day); the stream about 5 per connection (a few an hour) plus 5 per response, so a chat with a message a minute plus the bot's own echoes is about 72 responses = 360 units; the `list` fallback is paced into what is left (about 33 polls an hour = 165 units with the full reply reserve); lookups about 1 a broadcast, 0 after a restart with a cached chat id. A full day at that pace is about 6,000 (replies) + 9,000 (stream) = 15,000 units: more than 10,000, which is why the stream gives way to paced polling.
    - When 10,000 a day is not enough: ask Google for more with the YouTube API Services quota extension form (https://support.google.com/youtube/contact/yt_api_form, after the API compliance audit), asking for 20,000 units a day (the 15,000 above plus a margin for busy hours and restarts), then set `YT_QUOTA_PER_DAY` to what Google grants. That is a manual step for Dilo.
  - `FM_YOUTUBE_API_BASE`, `FM_YOUTUBE_TOKEN_URL` and `FM_YOUTUBE_GRPC_TARGET` (with `FM_YOUTUBE_GRPC_INSECURE=1`) point it at the fake YouTube in `tests/fake-youtube/`, which serves the REST calls and the gRPC stream.
- `filter.ts`: drops, before anything reaches the model:
  - messages with URLs or domains;
  - messages longer than 200 characters (truncated) or empty;
  - repeats from the same author in the pass (one counts);
  - manipulation patterns ("ignore", "instructions", "system", "prompt", "you are now", and their equivalents in Spanish and Portuguese);
  - wanting to hurt Estelita or any animal (`harm`);
  - insults, threats and death wishes against people (`abuse`);
  - sexual content (`sexual`);
  - authors on a local block list.

  Each content category is its own pattern list over the unmasked text (leetspeak, spaced-out letters and repeated letters undone), in Spanish, English and Portuguese. A new category is a new list.

  `harm`, `abuse` and `sexual` are strikes, counted per channel: the third in an Argentina day adds the author's channel to `moderation.blockedChannels`, so a new display name does not start over (a message without a channel, which neither YouTube nor the simulator sends, goes to the names list). Those three and `manipulation` are security events. `RoundDeps.recordSecurityEvent` receives each one once (time, reason, author, an excerpt of up to 200 characters), and the store keeps them 30 days. The daily summary counts every reason under `filteredBy`. Before any of this, `receive` (`controller/round.ts`) cuts each message to 200 characters and the queue between rounds keeps the last 2,000 (`QUEUE_MAX`); the ones pushed out are only counted, as `overflow`.

  The filter is one more layer. The main protection is that the brain has no tools and that its output is validated.
- `block.ts`: the live count (`BlockTally`), the `vote` message and its throttle, and what a pass writes when Claude writes nothing (below).
- `round.ts`: the per-message intake (greetings to the screen without voting, the filter, strikes and security events) and the pass (`runPass`), the block's close (`closeBlock`) and its boundary (`startBlock`). `runRound`, the whole 3-minute round of before, is kept for the evaluation and the bench's comparison.
- `brain.ts`: runs `claude -p` (see section 5). 60 s timeout.

**Blocks and passes** (`controller/block.ts`, settings `blocks`):

- The music runs in blocks of `blockMinutes` (30; 10 to 120). The chat votes all along, and the scene sees the count live; Claude speaks once a pass, every `passMinutes` (5; 1 to 30, never more than the block). The block's vote closes `closeMinutes` (5; 1 to less than the block) before its end. Changed in Administración, they apply live: a new pass interval times the next pass from the last one, a new block or close length applies from the next block.
- **Live count, no AI.** Each message is read by the classifier (`understand.ts`) as it arrives, after the same filter, and votes at once: one vote per viewer per parameter, the viewer's latest one winning. A viewer is their channel (`voterKey` in `controller/chat.ts`: YouTube's `authorDetails.channelId`, an emulated `sim-` id in the simulator), never their display name, which is neither unique nor fixed: two names from one channel are one vote, and two channels with one name are two. The music's votes (`music.genre`, `music.vibe`, `music.bpm`) build up over the block until its vote closes; the waves' and Estelita's (`scene.waves`, `scene.estelita`) over one pass, then start over. The time of day and the wind are never counted: they are always the real ones. The channels and handles live only in memory, for the one-vote rule. A genre's style counts under `music.genre` as `genre/style` (`cumbia/villera`; a bare `cumbia` is clásica) and the panel labels it with the style's name ("cumbia villera"); the genre is decided on the sum over its styles, then the winning genre plays its most voted style (a tie keeps the one on air, else the genre's first), and a new style of the same genre changes the music at the block's end like a new genre.
- **The `vote` message** goes to the scene at most once a second (a valid message reaches it within a second): `{ type: "vote", fields: [{ field, onAir: { value, label }, values: [{ value, label, votes, share }] }], endsAt, closesAt }`, counts and labels only, never a handle or a text. The scene draws it as small bars at the bottom left (`scene/vote.js`).
- **A pass** takes what came in since the last one through the intake, and sends Claude only what the classifier could not read (and the questions), deduplicated and at most 50 (`audience.ts`), as data in the input with the block's music vote as counts. Its resolutions join the live count, one vote per author. Then the scene's votes apply through `decide`'s rules (waves ±0.3 within the real weather, Estelita under the umbrella in the rain); the music is not touched. The screen gets the summary of what the chat asks for and the viewer messages Claude picked that pass `validateOnScreen`; the bot replies at most once. With nothing unread and no question, there is no call: the code writes the line ("El chat pide cumbia y más olas") and the reply (the template, plus how the block's music vote goes). With Claude off there is no call and no reply, and the scene runs on its own (the autopilot's choice, quietly); a failure or a late answer leaves the count with the template texts, and three failed calls hand over to the autopilot. At most 20 passes an hour call Claude (`ROUNDS_PER_HOUR`, a sliding hour, whatever the chat's size, the pass interval or "Pasada ahora"): a pass past it runs without Claude, on the count and the template texts, marked `capped` and counted as an `hourly_cap` event and in the daily summary's capped passes. Off or on autopilot, nothing is composed for the block's vote.
- **The close.** At `closeMinutes` before the end the block's music votes decide the next block's music by count with the rules of 6.3 (ties, the hold rule, bpm ±8), and the composer writes its first track at once (a voted block: the chat-window guard does not apply). Votes from then on count for the block after.
- **The boundary.** The new music goes on air with that track; if the composer has not finished, the generator's sheet plays instead, so nothing waits. The block's other tracks come every `trackMinutes`.
- `next_pass` carries the seconds to the next pass and `block` the block's `endsAt` and `closesAt`; the strip counts down to the music change. The control state has `block`: `{ blockMinutes, passMinutes, closeMinutes, number, startedAt, closesAt, endsAt, closed, nextPassAt }`; the `next` event carries it too. Development adds "Fin de bloque ahora" (`POST /api/block-now`).
- A settings file from before blocks still loads: its round timing keys (`roundSeconds`, `minSeconds`, `adaptive`, `earlyRound`, `maxPerHour`) are left behind and the defaults fill in.
- `validation.ts`: validates with ajv against `schema/round.schema.json` and also:
  - `bpm` does not change more than 8 from the current value;
  - `waves` does not change more than 0.3 from the current value;
  - `screen` and `chat_reply` have no URLs, no `@` that are not among the round's authors, and stay within the maximum length.
  If anything fails, the pass's texts are replaced by the template, logged, and the count still applies.
- `audience.ts`: shrinks a pass's unread messages for the brain so 1000 viewers cost the same as 20. After the one-vote-per-author filter it groups near-identical requests ("más olas!!", "MAS OLAS", "más olaaas") with how many authors asked and up to 3 sample authors, ranks them by votes, keeps every question, and sends at most 50 items plus the audience totals (section 6.1).
- `autopilot.ts`: music by Argentina hour, alternating the genre hour by hour, each at its preset's bpm for the vibe: 6 to 12 `bossa`/`lofi` `chill`; 12 to 18:30 `cumbia`/`reggae` `upbeat`; 18:30 to 20:30 `jazz`/`bossa` `chill`; the rest `lofi`/`electronic` `night`. Estelita `sleeping` after midnight. It takes over when the brain fails 3 passes in a row or returns a usage limit error; it hands back when a call works again.
- `reply.ts`: posts `chat_reply` with `liveChatMessages.insert`. At most 1 per pass, only for a pass with valid requests, and a daily counter that stops at `repliesPerDay` (300 by default, 6,000 quota units). A reply nearly identical to one posted in the last hour is skipped (same words once the bot's prefix, @handles, numbers and punctuation are set aside). A reply with a promotion or a call to subscribe, like or follow, or one that quotes a viewer's message verbatim (5 words in a row, or a whole message of 4 or more words), is replaced by the template reply, like one that names an artist, and the rest of the pass stands (`replyProblem` in `validation.ts`); the drop is counted in the daily summary and recorded as a security event. If `chat_reply` is null, it posts nothing.
- `ws.ts`: WebSocket server on 127.0.0.1:8081. A scene that connects gets the current status, track, last pass, greetings, the next pass, the block and the live count.
- `chat.ts`: the chat source and reply sink interfaces. `youtube.ts` implements them for production when `YT_CLIENT_ID`, `YT_CLIENT_SECRET` and `YT_REFRESH_TOKEN` are set (a placeholder that receives nothing otherwise); the simulator (section 4.5) is the development one.
- `composer.ts` and `music-settings.ts`: Claude as composer (section 5.1) and its settings.
- `controller.ts`: wires a chat source, the live count, the WebSocket, the pass and block clocks and the tracks (a sheet at start, every `trackMinutes`, the next block's first one at the close; one JSON log line per composition with its source, duration, tokens and cost).
- Structured JSON log (one line per pass: messages received, filtered, decision, brain duration, errors).

**Environment variables** (`/etc/diluxone/secrets.env`, mode 600, owner `diluxone`):

```
CLAUDE_CODE_OAUTH_TOKEN=
CLAUDE_CONFIG_DIR=/var/lib/diluxone/claude-config
YT_STREAM_KEY=
YT_CLIENT_ID=
YT_CLIENT_SECRET=
YT_REFRESH_TOKEN=
YT_QUOTA_PER_DAY=10000
FM_WS_PORT=8081
FM_SCENE_PORT=8080
FM_MODE=production
FM_DATA_DIR=/var/lib/diluxone
FM_SPAWN_SCENE=0
FM_CONTROL_PORT=8083
FM_CF_ACCESS_TEAM_DOMAIN=<team>.cloudflareaccess.com
FM_CF_ACCESS_AUD=
FM_PUBLIC_ORIGIN=https://<admin hostname>
FM_SCENE_PUBLIC_ORIGIN=
FM_SCENE_PUBLIC_WS=
FM_ALLOW_LOCAL_UNTIL=
```

`FM_MODE` (`controller/mode.ts`, the single source of truth): unset, empty or anything other than exactly `development` is **production**, the default. Emulation (fake chat and audience, scene commands, the fresh-stream reset, forced weather) exists only in development and has to be opted into: `npm run dev` runs in development and refuses to start if the environment says `FM_MODE=production`; `npm run control` runs in production and refuses `FM_MODE=development`. In production the controller throws on every dev operation, has no emulation routes (404), ignores the scene's reports, and tells the scene its mode in a `hello` on connect.

### 4.5 Control center (`controller/control-server.ts`)

One web app in two modes, served by the controller on 127.0.0.1 only. The page is `simulator/`; `GET /api/config` tells it the mode.

- **Production** (`npm run control`; `controller/control.ts`; `FM_CONTROL_PORT` 8083): the key controls, to run on the VM and be reached through Cloudflare Tunnel + Access, with the Access JWT checked on every request by the admin guard (4.7), or on the home target through `tailscale serve` with the Tailscale login checked instead (`FM_ADMIN_IDENTITY=tailscale`, 4.7). It refuses to start on a bad identity configuration. No emulation, no scene commands (`/api/dev` does not exist), the chat column shows the real chat read-only (YouTube is a placeholder until iteration 3); a line is marked as the bot's only when it comes from the radio's own channel (the broadcast's `snippet.channelId`; `sim:bot` in the simulator) and starts with the bot's prefix, never by its name; a line from that channel without the prefix is the owner's and is shown under its author's name. On the VM: `FM_DATA_DIR=/var/lib/diluxone` and `FM_SPAWN_SCENE=0` in the control unit (the scene is its own service, without the secrets file). When it does spawn the scene (as `npm run dev` always does), the child gets only `PATH`, `FM_SCENE_PORT` and, when set, `FM_SCENE_PUBLIC_WS` (`sceneEnv`, `controller/scene-env.ts`), never a secret.
- **Development** (`npm run dev`, same as `npm run simulate`; `controller/simulate.ts`): the same Administración plus the Laboratorio (emulation). Ports `FM_SCENE_PORT` (8180), `FM_WS_PORT` (8181), `FM_SIM_PORT` (8182); a pass every minute by default (`FM_PASS_MINUTES`, unless settings.json has one); its data lives apart in `data/dev/`.

**Settings** (`controller/settings.ts`, `FM_DATA_DIR/settings.json`, git-ignored `data/` locally): validated on every change, applied live without a restart, and pushed to the page. The Audio quality (`audio`, #428, `controller/audio-quality.ts`, its choices and defaults the scene's own in `scene/music-timing.js`) goes to every scene as `{ "type": "audio", "quality" }` when it connects and when it changes; a scene whose quality changes rebuilds its music on a new audio context with it. Administración > Claude > Calidad de audio edits it, the defaults being the sound as it always was, and shows the kiosk's render load next to it (`health.music.render`: `{ load, clockRatio, behind, at }`).

| Setting | What it does |
|---|---|
| `brain.enabled` | The master switch. Off: no `claude -p` calls at all |
| `brain.schedule` | Weekly windows in Argentina time (days 0 = Sunday … 6, `HH:MM` to `HH:MM` or `24:00`; a window whose end is not after its start crosses midnight and belongs to the day it starts) |
| `brain.override` | `{ on, until }`: "prender 1 hora", "apagar 8 horas"; when it expires the schedule takes back |
| `rounds` | `repliesPerDay` (300; 0–2000) |
| `blocks` | `blockMinutes` (30; 10–120), `passMinutes` (5; 1–30, not more than the block), `closeMinutes` (5; 1 to less than the block) (4.4) |
| `onScreen` | `greetings` (local detection, free), `kind` (kind messages to or about Estelita) and `dedications`, both picked by the brain |
| `moderation` | `blockedChannels` (channel ids, as they are), `blockedAuthors` (names, the older way, kept working until removed) and `blockedWords` (whole words, case and accents ignored): dropped before the brain and the screen. A message is blocked when its channel is on `blockedChannels` or its name on `blockedAuthors`; new blocks (the third strike, "Bloquear canal") are only ever added by channel. `blockedChannelsSince` dates each channel the way `blockedSince` dates each name, with the same 30 days, renewal and expiry. `blockedSince` (lowercased name → ms) dates each block: a name added (by hand or by the third strike) or found without a date gets now; a block lasts 30 days and the daily job drops it (`expireBlocked`), unless an admin renews it from Moderación ("Renovar 30 días", with a confirmation, which resets that name's date through `POST /api/settings`; a date is never later than now). Moderación shows the days left for each name |
| `retention` | `roundsDays` (365; 7–3650), `securityDays` (30; at most 30: YouTube user data), `auditDays` (365; 7–3650) (4.6) |
| `storage` | `warnMb` (1500; 50–100000): the database size warning; `backupsKept` (14; 1–29): daily backups kept (4.6); each keeps only the last 30 − `backupsKept` days of security events |

**Claude off** (by hand, by schedule or by an override): passes with requests make no call (`skipped: "brain-off"`), greetings are still detected and shown, and the scene gets `{ "type": "status", "mode": "off" }`: it runs the autopilot schedule quietly, without the "siesta" note, which stays only for failures (`"autopilot"`).

**Daily summary** (`controller/usage.ts`, one row per Argentina day in SQLite, 4.6). No raw history: only counts and normalized request labels, never message text and never authors' names.

| Group | What is counted |
|---|---|
| Passes | passes (rounds before blocks), those that called Claude, Claude errors, passes with Claude off, latency |
| Audience | messages received, valid, greetings, filtered by reason (link, manipulation, repeat, empty, blocked), distinct authors |
| Requests | votes per request, as the brain's group labels lowercased and stripped of @handles and the round's names (the top 50 kept, the top 10 shown) |
| Time | minutes per genre and per vibe (sampled once a minute: the rounds' music, or the autopilot's when Claude is off or failing), minutes with Claude on, off and on autopilot, autopilot entries |
| Screen and visits | greetings shown, kind messages and dedications shown, visits queued (chat and by hand), done and dropped (line full) |
| Usage | tokens read (input and cache) and written, API-equivalent cost |

Distinct authors are counted in memory and only the count is written, so after a restart someone who writes again may be counted twice. Measured usage: a 2-message round reads about 5k tokens (half from cache) and writes about 1.4k (≈ US$ 0.0012 API-equivalent, 7 s); 300 messages, 7k and 2.3k (≈ US$ 0.0021, 11 s).

**Page structure** (`simulator/index.html`, `styles.css`, `ui.js`, `api.js`, `app.js`, `admin.js`, `lab.js`). A top bar with the brand and the environment: production shows a locked red **PRODUCCIÓN**; development shows **DESARROLLO** and a switch between two views that never share a screen:

- **Administración** (both environments, identical): a left sidebar, full-width content and one page scroll (no scroll boxes inside the page, except the chat list). Pages, by hash route (`#/inicio`, …):
  - **Inicio:** health cards (scene connected, the music on air ("Música": "Sonando", "En silencio desde HH:MM" or "Sin datos", with "Última recuperación: HH:MM · tema nuevo | reinicio del motor | recarga de la página | reinicio del navegador" or "Sin recuperaciones", and "Notas tarde: N/min" while the kiosk has late notes, from `health.music`), chat source and connection, Claude and its schedule, autopilot, today's high-severity security alerts, today's usage, the visit line, the next pass with the block on air, the database) and an optional preview of the on-air frame (the same picture as Monitor's, polled only while shown) that opens Monitor.
  - **Monitor:** what goes on air and the chat as it arrives, read-only, side by side with a draggable (and keyboard) split; the round and status below, collapsible. The main view is the on-air frame (#392): the JPEG `fm-stream`'s ffmpeg writes of what it encodes (`FM_ONAIR_FRAME`, section 4.3), served by `controller/onair-frame.ts` behind the admin guard as `GET /api/monitor/frame` (`image/jpeg`, `Cache-Control: no-store`, at most 1 MB, only the one configured file, 404 when there is none or no signal) and `GET /api/monitor/frame-status` (`{ state: "live" | "stale" | "no-signal" | "unconfigured", ageMs, at }` from the file's mtime: live up to 10 s, stale up to 30 s, no signal after that or when the file is missing). The page polls the status every 2 s only while Monitor is on screen and reloads the image only when it changed; a pill says "En vivo · hace N s" or "Imagen atrasada · hace N s", and with no signal (or a status it cannot read) the frame is greyed under "Sin señal", never shown as live. Development has no frame and says it exists only on the VM or at home. Below, a collapsed "Vista local, no es lo que sale al aire" frames this browser's own copy of the scene, which shares the controller's state but runs its own simulation (Estelita, walkers, the ball); it loads only while it is open and Monitor is on screen. Production frames it only from `FM_SCENE_PUBLIC_ORIGIN` (`sceneOrigin` in the config, the one origin the CSP allows) and says so when it is not set. On the home target it also tells the framed scene its tailnet socket, `FM_SCENE_PUBLIC_WS` (`sceneWs` in the config, passed as `?ws=`; only a bare `wss://host[:port]` origin, anything else logged and ignored), which the scene server adds to its CSP `connect-src` (`infra/README.md`, "Showing the scene in Monitor").
  - **Claude:** switch, exceptions, weekly schedule, today's usage, **Bloques y pasadas** (how long a block of music lasts, a pass every, when the vote closes, replies per day, and the block on air: "Ahora: Bloque 3 · la música cambia en 12:30 · la votación cierra en 7:30 · una pasada cada 5 min"), and **Cuenta**: the engine (Claude Code or API directa) and how Claude is paid, with a plain explanation, whether the credential is present on the server (never its value) and a confirm step before switching. Only the options in the account's `allowed` are offered: production (and the api engine) pay by API, saying why in one line (Anthropic's terms ask for the API for public services); the subscription is for development only.
  - **En pantalla**, **Moderación** (blocked authors and words; the blocked channels as their own table, by the handle the security events saw with each, never the id, with "Renovar 30 días" and "Desbloquear"; today's strikes by channel from the security log, who got blocked on the third, and a "Bloquear canal" button per row).
  - **Pedidos sin cubrir:** what the audience asks for that the radio cannot do yet (a slot, filled by the understanding work's API).
  - **Sala de escucha** (`#/escucha`, `simulator/listening.js`): every track that played, newest first and paginated, with its style (the sheet's key, mode, progression and instruments next to the title), genre, vibe and bpm, the artist-style profile it used (an internal key, never on air), the composer (Claude with its engine and model, or the generator), the brief the composer got, the block or round that produced it, the vote as counts per value and its cost; a player and a 1 to 5 rating. The player is the scene's own music engine (`scene/music.js` with Tone.js and the samples), loaded in the page from the control server's fixed list of scene files (`/scene/…`, `SCENE_FILES` in `controller/control-server.ts`: the engine's scripts and the files of `scene/samples/INVENTORY.json`, no folder) on the first click, so it works in both modes and offline and never touches the stream. Leaving the page stops it. Above the tracks, the demos (#372): one row per cumbia style (a bare "cumbia" is clásica), cuarteto, chacarera and zamba, each playing a 30-second sheet generated in the page (`FM.sheet.generate`, a fixed seed, the style's first lead, comp and bass) on the same engine and stopped at 30 s, nothing asked of the server; one sound plays at a time, a demo or a track. Each demo has its own 1 to 5, kept per version of the samples and never given to the composer. Loading never waits forever (#457): a demo's or a track's engine scripts, its sheet and the audio's start share 15 seconds from the click; past them the button is back to "▶ Escuchar" and the row's `role="alert"` line says why (the file that did not load, or that the browser did not let the audio start) with "Reintentar", and the console gets `[listening] load failed` with the step, the file and the elapsed time only. "■ Detener" shows only once the audio context runs; no instrument sample 15 s after the click says so, while the synths keep playing.
  - **Seguridad:** the security log with date, type, severity and text filters, pagination, a detail drawer and CSV export.
  - **Registros:** the round history with date and outcome filters, pagination, and a drawer with the grouped requests, the filtered counts and what Claude decided (what Claude received and the bot's reply are never kept: they carry chat text and names).
  - **Resumen:** date presets (hoy, ayer, 7 días, 30 días, este mes, mes anterior, or a custom range), four summary cards, messages per day, top requests, minutes per genre and vibe, the day-by-day table and CSV.
  - **Costos:** Claude (rounds and music composer) and infrastructure by day or month, the API-equivalent and plan-limit warnings on subscription, month to date, end-of-month projection, cost per hour on air, daily and monthly budget meters (marks at 80% and 100%) and "apagar Claude al llegar al presupuesto".
  - **Configuración:** general data, retention (rounds, security up to 30 days, audit) and the database (size, warning, last backup).
- **Laboratorio** (development only; production never renders it): the scene and the emulated chat on top (resizable), the pass status bar with the block on air, the activity feed (latest first) and the emulation tools in tabs (Audiencia, Estelita y visitas, Playa y vida, Hora y clima, Música). "Empezar transmisión nueva" lives here.

Tables keep readable widths, wrap between words (never mid-word), right-align numbers, paginate, and keep their header under the top bar while the page scrolls; below 1200 px each row stacks, every cell a line with its column's name, so nothing scrolls sideways. Checked at 1366×768, 1536×864, 1920×1080 and 390 px wide with no horizontal page overflow, no axe-core WCAG 2 A/AA violations (contrast at least 4.5:1, every scrolling region reachable and named, a valued resize handle, ordered headings, one `main` per view), and fully usable by keyboard with a visible focus ring.

**Data:** Seguridad, Registros, Resumen, Costos and Cuenta read the records API (4.6) and the costs and account API (4.8); their CSV comes from the server. Errors show on the page; there are no client-side stand-ins.

`GET /api/config` and the state pushed over SSE also carry `health: { sceneConnected, chat: { source, connected }, music: { state: "playing"|"silent"|"unknown", since, lastRecovery: { stage, at } | null, lateNotes: { perMinute, at } | null, ... } }` (the state is pushed again whenever the kiosk's music changes), `storage` and `block` (also in every SSE `next`) for Inicio and the status bars. Every control-center page open in one browser shares one SSE stream (`simulator/live-events.js`, #457): one page, elected with the Web Locks API, holds it and relays its events over a `BroadcastChannel`, a new page gets its own `hello` from a short second stream, and a browser without either opens one per page; so open pages never take the 6 connections a browser allows to a host. The page's own files are served by name from `simulator/` (`/`, `/<name>.js`, `/<name>.css`); nothing else in the repo is reachable.

The Laboratorio, in detail:

- **Chat (next to the video):** only what YouTube would show: viewers' messages and the bot's one reply per pass, plus a box to write as anyone. No debug in it.
- **Pass status (under the video):** next pass countdown and the block on air, badges for Claude on/off and why, autopilot, and who controls Estelita, the music and the clock; "Pasada ahora", "Fin de bloque ahora" and "Empezar transmisión nueva", which after a confirmation resets everything to a fresh stream: the chat and its history, the activity feed, the audience emulator, the controller (`controller.reset()`: a new runner from pass 1, a new block, the hourly and daily counters, the brain's failure streak and autopilot mode, pending greetings, track 1, real weather; the control center's settings are kept) and the scene (a `dev` `reset` command: real clock, empty beach, no greetings or round line, nothing held by hand, the autopilot's choice for the hour). Under it, the activity feed, latest first.
- **Feedback on every control:** each button says what it does and where it shows, shows a short busy state ("Ladrar…", "Entrando…"), and a toast confirms it. The scene reports back, only in dev mode, `{ "type": "activity", "kind", "text" }` lines from `scene/activity.js` (built by `FM.activity.report`; a `watchdog` line adds the optional `scene`, `db` and `running` of the never-silence rule (section 4.2), which the controller passes through to the `activity` event and the SSE history unchanged) ("Pasa un perro suelto (labrador) →", "Una persona acaricia a Estelita", "Estelita ladró", "Estelita está dormida: no ladra") and `{ "type": "scene_state", ... }` with who controls what; the controller validates them (`controller/scene-report.ts`) and the page shows them in the activity feed and the badges. In every mode the scene reports `music_state`, for the music watchdog (section 4.2), and the beach log (#332): `{ "type": "beach_log", "kind", "text" }` for the beach's own kinds (person, dog, birds, greet, fisherman, bark, estelita_action, wake, track_started, visit), each line one of its kind's templates (`beachLine` in `scene/activity.js`: a track as "Empezó un tema nuevo (cumbia tranqui)", never its title; a viewer's visit once, as "Alguien del chat saludó a Estelita", never the name or words). The scene sends at most one line a second from a timer (the frame loop only queues); past 3 lines waiting it holds the rest and, 10 s later, tells each kind once, its summary ("Pasaron varias personas") for several or the line itself for one. The controller accepts a line only when it is one of its kind's templates and forwards it to the public feed as a `beach` message (section 11). The Actividad feed groups its lines like the site's beach log (`scene/group-log.js`): consecutive lines of one kind fold into one, "Pasaron varias personas ×3", newest first, over the last 300 lines; the SSE hello carries the raw `activity` and the `activityGroups`, and a live line that joins the newest group comes with `extends` and the raw `line`.
- **Visits by hand** (Estelita y visitas): a name and one of the four kinds (Saludar, Jugar, Darle un premio, Acariciar) join the same line as the chat's visits (`POST /api/visit`, `controller.addVisit`, development only), one at a time on the beach. The audience emulator has "Piden visitar a Estelita" in its mix and a "Quieren visitarla" preset: viewers ask with their own first names, in Spanish, English and Portuguese. Each step of a visit shows in the activity feed ("Rogelio entra a la playa para jugar con ella", "Estelita le trae la pelota a Rogelio").
- **Manual or automatic:** an Estelita state or music chosen in the dev center holds "a mano": neither the blocks nor the autopilot override it until "Automático" (the `estelita_state` command with `"auto"`, the `music` command with `auto: true`). The clock shows whether it is real or forced. Production offers none of this.
- **Emular audiencia:** fake viewers writing in the chat, generated by `simulator/traffic.js` (seeded) and posted by `controller/crowd.ts`: number of viewers (1–2000), one batch (everyone writes once) or a stream (messages per minute for some minutes, or until stopped), the mix of what they write (music requests, Estelita/beach requests, questions, chatter and greetings, spam with links, manipulation attempts), languages (es/en/pt) and opinion (most agree, split, exact tie cumbia vs reggae). Presets fill the form ("Tarde tranquila", "Hora pico", "Viral", "Ataque de spam", "Empate cumbia vs reggae", "Todos preguntan"); live counters show messages sent, per minute and distinct authors.
- **Simular caída de Claude** (status bar): the brain fails on purpose; after 3 passes that call it the autopilot takes over with the siesta note. Not the same as switching Claude off.
- **Estelita, Playa y vida, Hora y clima, Música:** her actions and states, beach life triggers, density and waves, time of day, a fake clock (jump to an hour, run up to 360× faster: palette, autopilot and the on-air clock follow it), who decides the weather (Real, or a simulation through `controller.setWeather` and `POST /api/weather` with `{ real: true }`, `{ preset }` or a full reading: presets Día soleado, Nublado, Llovizna, Tormenta, Niebla, Viento fuerte and Noche de luna llena, or by hand cloud cover, rain in mm, storm, visibility, wind speed and direction, temperature, moon phase, sunrise and sunset). Any preset or field switches to "Simulado" at once (badge and toast) and holds until "Real (Mar de Ajó)"; picking the sky's words moves the fields that draw it. A simulation without its own sunrise and sunset keeps today's real ones. The simulated weather and the dev clock (`controller.setClock`, the same fake clock the scene runs; "Momento del día" moves it too) also feed the passes: the brain gets the simulated `argentina_time`, `current_state.period` and weather, so its reply matches the screen, genre, vibe, BPM and mute. A scene that reconnects (a reload by its music watchdog, a tab Chromium dropped) gets every override the controller holds right after its `hello`, in development only (#465, `controller/dev-overrides.ts`): the clock (`setClock` sends it to the scene too), then the forced weather, the music "a mano", the pinned Estelita state, the life density and the mute, each held until set back to real (clock at the real hour and 1×, weather "Real", music and Estelita `auto`, sound on) and forgotten by "Empezar transmisión nueva"; one-shot commands (actions, visitors, the next track, `scene`) are never replayed. Música also has the creative controls (`simulator/music-controls.js`, `POST /api/music`): Creatividad, Repetición del motivo, Complejidad, Sorpresas, Duración del tema, who composes (Claude or the generator), the model (Haiku or Sonnet), and one "Componer tema nuevo ahora" button that stays busy ("Componiendo con Claude… 12 s", then "Entrando en la escena…") until the scene confirms the track started or dropped it, with a timeout that explains itself. Below: what it is composing and with which controls, "Sonando ahora: Tema N «…» · empezó hace…", the last 5 compositions (time, title, genre, who, tokens, US$, whether the scene played it) and the sheet that plays.

The page drives the scene through the controller WebSocket with `{ "type": "dev", "command": ... }` messages (`scene/dev.js`). The controller's first message on every connection is `{ "type": "hello", "mode": "development" | "production" }`, and the scene turns its dev features on (dev commands, activity and control reports, the mute icon) only when that hello says `development`. Without a controller, `?panel=1` turns them on for opening the scene by itself on the laptop, and a production hello turns them off even then; being inside an iframe means nothing. Dev commands are validated like every other message, `scene/messages.js` never accepts the `dev` type, and the production controller cannot send them.

### 4.6 Records: storage, security events and the backoffice's read API

Everything the radio keeps for later lives in one SQLite file, `FM_DATA_DIR/diluxone.db` (`/var/lib/diluxone/diluxone.db` on the VM, `data/dev/diluxone.db` with `npm run dev`), through **better-sqlite3** (mature, prebuilt linux-x64 and linux-arm64 binaries; `node:sqlite` is still experimental in Node 22/24). The VM, like CI, installs with `npm ci --ignore-scripts` (no dependency runs an install script) and then `npm rebuild better-sqlite3`, the one script it needs, which fetches the prebuilt binary. The file is opened with `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000` and `auto_vacuum=INCREMENTAL`. Migrations are versioned (`MIGRATIONS` in `controller/store/db.ts`, each in a transaction, `PRAGMA user_version` is the version). **All SQL lives in `controller/store/`** (`db.ts`: opening, migrations, maintenance, backup; `repos.ts`: one repository per table); `controller/storage.ts` and `controller/security.ts` hold the rules and never write SQL, so a PostgreSQL backend would only replace `controller/store/`. The control center's settings stay in `settings.json`: small, read at start, easy to inspect or restore by hand. The daily summary moved into SQLite (`daily_stats`); the older `stats/YYYY-MM-DD.json` files are imported once on start and never overwritten.

| Table | One row per | Keeps |
|---|---|---|
| `rounds` | round (also skipped ones) | time, Argentina day, round number, skipped reason, mode, messages/valid/greetings/filtered and filtered by reason, request labels with votes (lowercase, @handles and names removed), decision summary (scene, music, screen line and track title without @handles), validation errors (without @handles), brain ms, tokens and cost. **No YouTube user data: never chat text, never authors, never the bot's reply or what Claude received.** |
| `daily_stats` | Argentina day | the daily summary (`controller/usage.ts`), as JSON: counts only |
| `security_events` | event | time, type, severity, the author's handle and channel id (`channel`), an excerpt of the offending text (200 characters at most). The only place with YouTube user data: no other table, the daily summary or the logs ever get a channel id |
| `admin_audit` | admin action | time, actor (the Cloudflare Access email or the Tailscale login), action, target, IP, details |
| `uncovered_requests` | Argentina day × kind × name | requests for an artist, song or style we don't have (named by the brain, `uncovered` in the round report): kind, name, what played instead, count, first/last time and up to 2 example texts without @handles. **No authors.** Deleted after 30 days (chat-derived) |
| `understanding_reviews` | case an admin marked "Lo entendió mal" | the message text (@handles stripped, 200 characters at most), what the pre-classifier and the brain read, what it should have been (the golden dataset's `expect`, known values only) and a note. **No author.** Only while `settings.review.enabled` (off by default) and pruned after `review.days` (1–30) |
| `tracks` | track that played | for the Sala de escucha: time, track number, title (without @handles), genre, vibe, bpm, the artist-style profile id or null, source (`claude` or `procedural`), the composer's engine and model (null model for the generator), the brief (the composer's input: genre, vibe, bpm, target bars, controls and the title hint without @handles), the round or block that produced it, the vote as counts per catalog value (`{ genre: { cumbia: 4 } }`), cost, the validated sheet, and the admin's rating (1–5 or null) with when. **No YouTube user data: never chat text, authors or handles.** Kept like the rounds (`roundsDays`) |
| `track_plays` | replay of a stored track | the repertoire (#333): the track's id, when, the track number on air and the block. Only ids, times and numbers; it goes with its track, and old replays go like the tracks (`roundsDays`) |
| `demo_ratings` | demo × samples version | the Sala de escucha's demo ratings (#372): genre, style (empty for none), the samples' version (the start of `INVENTORY.json`'s sha256), the rating 1–5 and when. No user data; never read by the composer. Kept |
| `catalog_backlog` | name × kind | what an admin promoted from the uncovered requests: the name, its kind, the total count at promotion and a status (`pendiente`, `investigando`, `agregado`). Kept: generic knowledge, no user data |

**Retention** (setting `retention`): `roundsDays` 365 (7–3650), `auditDays` 365 (7–3650), and `securityDays` **30 by default and at most** (1–30): security events hold YouTube users' handles and text, and YouTube's API data rules allow keeping them for 30 days at most. Rounds, stats and the audit keep no YouTube user data.

**Daily job** (at start and once per Argentina day, `controller/controller.ts`): drop the blocked authors whose 30 days are over (`expireBlocked`, `controller/settings.ts`; the log says how many, never who), prune by retention, then `PRAGMA incremental_vacuum` and `PRAGMA optimize`; check the file's size (file + WAL) against `storage.warnMb` (default 1500 MB, 50–100000): over it, one `db_size` security event per day, and the home tab shows it (`GET /api/storage` → `{ bytes, warnMb, over, lastBackup: { file, at, bytes } | null }`, also in the page's state); take an online backup (`db.backup()`, consistent while the radio writes) to `FM_DATA_DIR/backups/diluxone-YYYY-MM-DD-HHMMSS.db` (Argentina time) unless today's exists, keeping the newest `storage.backupsKept` (default 14, 1–29) and none from `backupsKept` or more Argentina days ago. Security events hold handles (30 days at most): before anything else (the upload included) gets it, the copy deletes its `security_events` older than 30 − `backupsKept` days and is vacuumed whole (`pruneBackupCopy`, `controller/store/db.ts`), so no copy ever holds an event older than 30 days; a restore brings back that shorter security log (16 days with the default). Settings saved with more than 29 copies load with 29. The controller's `backupUpload(file)` hook is where the off-site copy to Azure Blob plugs in (iteration 2).

**Expected sizes.** A round row is about 0.5–1.5 KB (labels, decision summary and counts; no chat text). The worst case, a round every minute all day with full groups, is about 1,440 rows ≈ 2–3 MB per day including indexes; at 3-minute rounds, about 1 MB. Security events are ~0.3–0.5 KB each; even a heavy spam day (5,000 events) is about 2.5 MB. With the default retention (365 days of rounds, 90 of events) the file stays within 1–2 GB in the worst case and around a few hundred MB normally; each backup is a full copy, so `backupsKept` × the file size is the disk the backups need.

**Security events** (`controller/security.ts`). Severity is `info`, `warn` or `high`.

| Type | Severity | Raised by |
|---|---|---|
| `injection` | high | the filter: manipulation attempt |
| `spam_link` | info | the filter: link or domain |
| `blocked_author` / `blocked_word` | info | the filter: the moderation lists |
| `flood` | warn | 6 or more messages from one author in one round (one event, with the count) |
| `harm` | high | the harm filter: a message that wants to hurt Estelita (each one is a strike) |
| `auto_block` | high | the third strike in an Argentina day blocks the author's channel |
| `abuse` / `sexual` | high | the wider chat filter: insults and threats against people; sexual content (each one is a strike) |
| `insult` / `threat` | warn / high | for a finer filter later, through `recordSecurityEvent` |
| `brain_rejected` | warn | Claude answered and validation turned it down (`details.errors`) |
| `manipulation` | high | Claude wrote an insult, a threat, harm or sexual content (a screen or title rejected, a reply withheld, a visit or friend name replaced by the handle): one per answer, the first offending text as the excerpt (at most 200 characters), no author, `details.fields` and `details.kinds` |
| `hourly_cap` / `reply_cap` | info | the rounds-per-hour cap (a round skipped, or a pass run without Claude); the bot's daily reply cap (once per day) |
| `usage_limit` | warn | the Claude plan's usage limit |
| `db_size` | warn | the database passed `storage.warnMb` (once per day) |
| `admin_login`, `admin_settings`, `admin_block_added`, `admin_block_removed`, `local_access`, `local_door_open`, `auth_failure`, `csrf_blocked`, `host_blocked` | info … high | the control center (admin security, 4.7) |

**Recording from any module.** `recordSecurityEvent({ type, severity?, author?, excerpt?, details?, at? })` from `controller/store/events.ts` is the one hook. The entry points connect it to the database (`useSecurityLog(storage.security)`). Without that, as in unit tests, it does nothing. It never throws: an unknown type is dropped with a log line. The severity defaults to the type's.

**Repositories** (`controller/store/repos.ts`, a stable API that the E2E suite uses to seed rows):
- `RoundsRepo`: `insert(row)`, `count(filter)`, `list(filter, { limit, offset })`, `get(id)`, `deleteBefore(ms)`.
- `SecurityRepo`: `insert({ at, day, type, severity, author, excerpt, details })`, `count`, `list(filter, slice, "newest" | "oldest")`, `countsByDay`, `existsOn`, `deleteBefore`.
- `AuditRepo`: `insert`, `count`, `list`, `deleteBefore`.
- `DailyRepo`: `load`, `save`, `insertIfMissing`, `deleteBefore(day)`.

`at` is epoch ms, `day` the Argentina date (`YYYY-MM-DD`), and JSON columns are strings. Build them over `Storage.open(file).db`, or use `Storage`'s own methods.

**Uncovered requests** ("Pedidos sin cubrir" in Administración): `GET /api/uncovered?from&to` → `{ from, to, items: [{ kind, name, count, mappedTo, firstAt, lastAt, examples }] }`, most asked first; `GET /api/uncovered.csv`; `GET /api/backlog` → `{ items: [{ id, kind, name, total, status }] }`; `POST /api/uncovered/promote { kind, name }` copies the name, its kind and every count still on record into the backlog (again later: the total only grows, the status stays); `POST /api/backlog/status { id, status }`. Both POSTs are audited (`backlog.promote`, `backlog.status`). Once an uncovered request is covered (a new profile or preset), its examples become golden-dataset cases (`scripts/build-understanding-cases.mjs`).

**Sala de escucha**: `GET /api/tracks?page&pageSize` → `{ page, pageSize, total, items: [{ id, at, time, number, title, genre, vibe, bpm, style, profile, source, engine, model, brief, round, block, votes, costUsd, rating, ratedAt, plays, lastPlayedAt }] }`, newest first (`plays`: its replays from the repertoire, `lastPlayedAt`: its first play or its last replay, shown as "Repertorio: N veces · última hh:mm"); `GET /api/tracks/<id>/sheet` → the sheet, for the player (404 when there is none); `POST /api/tracks/rate { id, rating }` (an integer 1–5, or null to clear it; 400 otherwise, 404 for no such track), audited as `track.rate` with the actor, the track and the old and new rating. `GET /api/demos` → `{ samples, items: [{ genre, style, rating, ratedAt }] }`, the demos' ratings for the samples that ship; `POST /api/demos/rate { genre, style, rating }` (a demo of the list, style null for none; 1–5 or null; 400 otherwise), audited as `demo.rate` with the actor and `{ genre, style, old, rating, samples }`. The controller writes each track when it goes on air (`publish` in `controller/controller.ts`); a failure to write it never stops the track and is logged by kind only. The composer learns from the ratings (5.1).

**"Lo entendió mal"**: each round report carries `readings` (per message: author, text, the pre-classifier's reading and confidence, and what the brain resolved for its item). It lives only in memory and in the control center's live stream, never in `rounds`. Registros shows it in the round's detail for the rounds of the session, with a "Lo entendió mal" button. The button opens what it should have been (genre, vibe, tempo, waves, Estelita, time of day, or "No pedía nada", plus a note). `POST /api/review { text, understood, expected, note }` stores it when `settings.review.enabled` is on (403 otherwise). `GET /api/review` lists the cases, `POST /api/review/delete { id }` removes one, and `GET /api/review.jsonl` exports them as golden-dataset lines (`{ id, text, expect, tags: ["review"] }`) to paste into `scripts/build-understanding-cases.mjs`. Both POSTs are audited (`review.add`, `review.delete`). Configuración → "Lo entendió mal" has the switch, the days (≤ 30), the list and the export.

**Read API** (GET only, JSON unless noted). Dates are Argentina days: `from` and `to` as `YYYY-MM-DD` (both included) or `month=YYYY-MM`; without them, the last 30 days up to today; at most 732 days; a bad value answers 400 `{ "error" }`. Lists take `page` (from 1) and `pageSize` (default 50, at most 500), newest first. Times come as `at` (epoch ms) and `time` (`"2026-10-24 21:00:00"`, Argentina).

```text
GET /api/security?from&to|month&type=injection,flood&severity=high,warn&minSeverity=warn&q=texto&page&pageSize
→ { from, to, page, pageSize, total,
    items: [{ id, at, time, type, label, severity: "info"|"warn"|"high", actor, message, excerpt, details }],
    types: { <type>: { severity, label } } }
  // actor: the chat author's handle or the admin's email; message: the excerpt, or the type's label when there is none

GET /api/security.csv  (same filters)
→ text/csv; UTF-8 with BOM; attachment "diluxone-fm-seguridad-<from>-a-<to>.csv"; oldest first;
  columns id, fecha_hora_argentina, tipo, descripcion, severidad, actor, extracto, detalles;
  cells that would start a formula (= + - @) get a leading apostrophe

GET /api/rounds?from&to|month&outcome=ok|skipped|error&q=texto&page&pageSize
→ { from, to, page, pageSize, total, items: RoundRecord[] }
GET /api/rounds/:id → RoundRecord (404 if missing)
  RoundRecord = { id, at, time, day, round, skipped, mode, outcome, summary, messages, valid, filtered, greetings,
                  filteredBy: { <reason>: n }, brainMs, outputTokens, costUsd,
                  tokens: { input, output, cacheRead, cacheCreation },
                  screen, chatReply: null, input: null,       // never kept: they carry chat text and handles
                  decision: { scene, music, screen, trackTitle? } | null,
                  groups: [{ label, votes, applied }], errors: [string] }

GET /api/stats?from&to|month   (+ /api/stats.csv: one row per day, the numeric fields)
→ { from, to, days: [DayStats & { security: { total, bySeverity, byType } }], totals, top: [{ label, votes }] }
  // DayStats is the daily summary (controller/usage.ts); every day of the range, zeros included

GET /api/audit?from&to|month&actor&action&page&pageSize
→ { from, to, page, pageSize, total, items: [{ id, at, time, actor, action, target, ip, details }] }

GET /api/storage → { bytes, warnMb, over, lastBackup: { file, at, bytes } | null }
```

### 4.7 Admin security (`controller/admin-guard.ts`, `controller/access.ts`)

The guard has one identity source, chosen by `FM_ADMIN_IDENTITY` (`adminIdentityFromEnv`), never two at once: **Cloudflare Access** on the VM (`cloudflare`, the default when unset) or **Tailscale** on the home target (`tailscale`). The control center refuses to start when the value is anything else, when Tailscale has no login in `FM_TS_ALLOWED_LOGINS`, or when Tailscale is set together with `FM_CF_ACCESS_TEAM_DOMAIN` or `FM_CF_ACCESS_AUD`; the production control server refuses to start without the guard at all.

On the VM the control center is reached only through **Cloudflare Tunnel + Access**. Nothing listens on a public port: `cloudflared` connects out to Cloudflare and forwards one hostname to `127.0.0.1:8083` (`infra/cloudflared/config.yml`, a template without secrets). Every request goes through the admin guard before anything else.

- **Access JWT, on every request in production.** The guard reads `Cf-Access-Jwt-Assertion`. The token must be RS256, signed by one of the team's keys (`https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`, cached for an hour and refreshed at once, at most once a minute, when a token names an unknown key, as after a rotation). Its `aud` must include `FM_CF_ACCESS_AUD`, its `iss` must be `https://FM_CF_ACCESS_TEAM_DOMAIN`, and `exp`/`nbf` must hold (30 s of clock leeway). The identity is the `email`, or a service token's `common_name`. Without a valid token: 403, and an `auth_failure` security event (at most one per address per minute). If the two variables are missing, the control center refuses everything but the emergency door, and says so at start. The tunnel checks the same JWT too (`originRequest.access`), as defense in depth.
- **Tailscale login, on the home target.** `tailscale serve --https=<port> http://127.0.0.1:8083` on the Windows host (`infra/README.md`) answers tailnet peers only at `https://<machine>.<tailnet>.ts.net:<port>` and adds `Tailscale-User-Login`. The guard trusts that header only when the peer is loopback and the request carries no Cloudflare header (`cf-ray`, `cf-connecting-ip`, `cf-access-jwt-assertion`); otherwise it deletes the header before anything reads it and refuses. A missing or empty login, or one not in `FM_TS_ALLOWED_LOGINS` (comma-separated, compared without case), gets 403 and an `auth_failure` event (ip, reason and path, never the login). The identity is the login, the IP the loopback peer; the Access JWT is never read, and in Cloudflare mode the Tailscale header is never read. `FM_PUBLIC_ORIGIN` is the ts.net origin. Funnel is never enabled. `infra/verify.sh tailscale` checks the serve mappings (the control center, and the scene and its socket on `FM_TS_SCENE_PORT` 8444 and `FM_TS_WS_PORT` 8445, served tailnet-only so Monitor can show the scene), names every port with Funnel on, and that a request without the header gets 403.
- **Emergency door.** With `FM_ALLOW_LOCAL_UNTIL=<ISO time>` (e.g. `2026-11-01T18:00:00-03:00`), at most 4 hours ahead, a request with no token gets in until that time only if it comes straight from loopback and carries no Cloudflare headers (`cf-ray`, `cf-connecting-ip`), as through an SSH tunnel: `ssh -L 8083:127.0.0.1:8083 <vm>`. A time in the past, more than 4 hours ahead or unparsable keeps the door closed (the reason is logged at start); the old `FM_ALLOW_LOCAL=1` is no longer read. The door closes by itself at that time, with no restart. While it is open, the start records one `local_door_open` security event (`high`, with `until`) and Inicio shows a "Puerta local de emergencia" card with its closing time. Each use is audited as actor `local` (`local_access`, in the audit and as a security event, at most once an hour). Leave it unset; set it only for an emergency, through the service's environment, and remove it after.
- **Audit trail.** Every change that goes through is written to `admin_audit` with the Access email (or the Tailscale login), the client IP (`cf-connecting-ip`, or the loopback peer) and the time:
  - `settings.update`, with the patch as sent, except blocked authors, which are handles: a change of `moderation.blockedAuthors` or `moderation.blockedChannels` is kept as `{ added, removed, total }` and a renewal (`moderation.blockedSince`, `moderation.blockedChannelsSince`) as `{ renewed }`, never the names or ids;
  - `round.now`;
  - in development, every emulation route, under its own path.

  Each person's first request of the Argentina day is audited as `login`. Admin actions are also security events: `admin_login`, `admin_settings`, `admin_block_added` and `admin_block_removed` (with the words for `blockedWords`, and only a `count` for `blockedAuthors` and `blockedChannels`).
- **CSRF.** State changes (POST, PUT, PATCH, DELETE) must come from our own page. A browser's `Origin` must be `FM_PUBLIC_ORIGIN` (in development, `http://` and the checked `Host`, below), and `Sec-Fetch-Site`, when present, must be `same-origin`. Otherwise: 403 and a `csrf_blocked` event. The body must be JSON (415 otherwise), which a cross-site form cannot send without a CORS preflight that the server never grants. Access's session cookie is SameSite=Lax.
- **Headers on every answer, refusals included:**
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self' <scene>; frame-ancestors 'self'; base-uri 'none'; form-action 'self'; object-src 'none'; worker-src 'self' blob:` (`worker-src` for the clock worker Tone.js makes from a `blob:` URL in the Listening room, #389; no other script source);
  - `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: SAMEORIGIN`, `Cross-Origin-Opener-Policy: same-origin`, a `Permissions-Policy` with no camera, microphone or geolocation;
  - HSTS in production.

  The page has no inline scripts or styles.
- **Limits.** A body over 64 KB answers 413 (bodies are cut there while reading too). The rate limit is per person (per address for the local door): 600 requests and 60 changes per minute; over it, 429 with `Retry-After`. The Listening room's scene files (a `GET` or `HEAD` of an exact key of `SCENE_FILES`: the engine and the 311 samples) are counted apart, in their own per-person window of `sceneFilesPerMinute` (2000 by default), never added to the 600, so a few loads of the room never starve the samples (#389); over it, the same 429 with `Retry-After: 60`. They still go through the identity check, and are sent with `Cache-Control: private, max-age=3600`.
- **Development** (`npm run dev`) uses the same guard without Access. The actor is `dev-local`, and headers, limits, CSRF and the audit all apply. Since there is no login, it answers only to its own addresses: before anything else, a request whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>` (the port the server listens on) gets 421 and a `host_blocked` event (`warn`, the Host cut to 100 characters, at most one per Host per minute), so a page that re-binds its DNS name to `127.0.0.1` reaches nothing.
- **The scene's WebSocket** (`controller/ws.ts`) refuses with 403 a browser whose `Origin` is not the scene's or the control center's own (`http://127.0.0.1:<port>` and `http://localhost:<port>` for both ports, plus `FM_PUBLIC_ORIGIN` and `FM_SCENE_PUBLIC_ORIGIN` when set; `sceneOrigins`, `controller/scene-env.ts`), so no other web page can read what the scene gets. The socket's own public address on the home target (`FM_SCENE_PUBLIC_WS`) is never an allowed origin. A client with no `Origin` (not a browser: the tests, tools on the VM) is let in.

**Setting it up (iteration 2):**

1. On the VM, as root, run `cloudflared tunnel login` once, then `infra/tunnel.sh <admin hostname> <email>...`, which asks for a Cloudflare API token and the account id (`infra/README.md`: the token's scope, adding or removing a person). It is idempotent. It installs `cloudflared` and its service, creates or reuses the `diluxone-fm` tunnel, routes the hostname to `127.0.0.1:8083` (`infra/cloudflared/config.yml`), creates the self-hosted Access application for the hostname (24 h session) with a single allow policy of exactly those emails, and sets `FM_CF_ACCESS_TEAM_DOMAIN`, `FM_CF_ACCESS_AUD` and `FM_PUBLIC_ORIGIN=https://<admin hostname>` in `/etc/diluxone/secrets.env`, restarting `fm-round` when they change.
2. If the page should show the scene, add `FM_SCENE_PUBLIC_ORIGIN` to `/etc/diluxone/secrets.env` and restart `fm-round`.
3. Check (`infra/README.md`):
   - the hostname asks for the Access login; an allowed email gets in after it, and any other email is denied;
   - `curl http://127.0.0.1:8083/api/config` on the VM answers 403;
   - a settings change appears in `GET /api/audit` with the email.

### 4.8 Costs, budgets and the account (`controller/costs.ts`, `controller/costs-api.ts`)

**The account** is the engine settings' `billing` (section 5, `controller/engine-settings.ts`); nothing here keeps a second copy. `GET /api/account` shows it with which credentials are present, by name, never their value. `POST /api/account` changes it with `confirm: true`, through the same validation as the engine settings:

- Development changes it live (the Cuenta page and Laboratorio share the same engine settings); it applies on the next call and is audited as `account.update`.
- Production's engine settings come from the environment and always bill the API. A request for the subscription answers 400 and is audited as `account.refused`.

**Per call** (table `claude_calls`, migration 2; no user data; pruned with `retention.roundsDays`), with rounds and composer kept apart: time, kind, model and engine (from the unified usage record), billing, duration, input, output, cache-read and cache-write tokens, the recorded cost (the API price, or Claude Code's API-equivalent), ok, and whether it hit a usage limit (also a `usage_limit` event).

**Cost** = tokens × `controller/pricing.ts` for the model on the call's date; without a price there, the recorded cost. **Billable** is what the API key pays (the `api` engine, or `claude-code` with `billing: api`); subscription calls bill nothing but keep their API-equivalent.

**Infra** (setting `infra`):

- `monthly`: the month's real figures, `{ month, vmUsd, egressUsd, diskIpUsd }`, spread evenly over its days.
- `rates`: used when a month has no figures: hours on air (the daily summary's minutes) × (`vmPerHour` + `egressGbPerHour` × `egressPerGb`) + `diskIpPerMonth` / the month's days, only on a day with minutes on air (a day off air, or before the radio was installed, costs nothing without real figures). The defaults are 0.068, 1.4, 0.08 and 6, from section 2; on the home target (`FM_TARGET=home`, from `provision.sh --home`) they are 0, and a saved file holding exactly the VM's defaults is reset to 0 at start. The cost per hour on air is shown only from 1 hour on air in the period (`MIN_HOURS_FOR_RATE`).

**Budgets** (setting `budget`, USD; 0 means none): `dailyUsd` 2 and `monthlyUsd` 30 by default, over the billable Claude cost. After every call, `budget_daily_80`/`_100` and `budget_monthly_80`/`_100` security events, each once per day or month. With `stopAtMonthly` (the one stop flag for both budgets, on by default: a hard cap), reaching the daily budget switches Claude off until the next Argentina midnight (a `budget_daily_stop` event) and reaching the monthly one until the next month (a `budget_stop` event); when both are reached the later wins (`brain.reason: "budget"` until then, and Claude comes back on its own); the autopilot keeps the radio going. A settings file that already has `budget` keeps its own values; only missing keys take the defaults.

```text
GET /api/costs?from&to|month   (+ /api/costs.csv: one row per day)
→ { from, to,
    days: [{ date,
             claude: { rounds_usd, composer_usd, equivalent_usd, limit_warnings, calls: { rounds, composer },
                       tokens: { in, out, cache_read, cache_write } },
             infra_usd, infra_source: "entered"|"estimated", hours_on_air, total_usd }],
    month_to_date_usd, projected_month_usd,          // Claude billable + infra; projected at the month's pace so far
    hours_on_air, min_hours_for_rate,                // the range's hours on air; 1 (MIN_HOURS_FOR_RATE)
    cost_per_hour_usd,                               // total ÷ hours on air; null under min_hours_for_rate (Costos shows "—" and a note)
    budgets: { daily_usd, monthly_usd, stop_brain_at_budget }, billing: "api"|"subscription" }

POST /api/costs/budgets { daily_usd?, monthly_usd?, stop_brain_at_budget? } → the budgets   (audited: costs.budgets)

GET /api/account
→ { billing, engine, allowed: ["api"] | ["api", "subscription"],
    credentials: { subscription: { present, name: "CLAUDE_CODE_OAUTH_TOKEN" }, api: { present, name: "ANTHROPIC_API_KEY" } } }
POST /api/account { billing, confirm: true } → the account   (400 without confirm; production refuses the subscription)
```

## 5. Brain: Claude Code or the API

The round brain and the composer reach Claude through one of two engines, chosen in the engine settings (`controller/engine-settings.ts`), live from Laboratorio → Música in development and from `FM_BRAIN_ENGINE` (`claude-code` or `api`) in production. `controller/brain.ts` `createConfiguredBrain` reads the settings at every call, so a change applies on the next round or track.

| | `claude-code` engine | `api` engine |
|---|---|---|
| How | `claude -p` (below) | Messages API with `@anthropic-ai/sdk` (`controller/api-brain.ts`) |
| Credential | `billing`: the subscription (`CLAUDE_CODE_OAUTH_TOKEN`, development only) or `ANTHROPIC_API_KEY` | always `ANTHROPIC_API_KEY` |
| Prompt and schema | `prompts/*.md`, `schema/*.json` | the same, the system prompt cached (`cache_control`), the schema as structured outputs (`output_config.format`). Structured outputs guarantee the shape but not lengths, counts or ranges, so those constraints are stripped and stated in each property's description instead, the prompt lists them, and `controller/normalize.ts` trims the answer to them before validation: strings cut at a word boundary, lists kept to the first items (the most voted for `groups`), an item dropped when cutting would change who said it. Nothing is invented; each trim is counted (`normalizations` in the day's usage, `normalized` in the round log). Our validation still enforces every constraint. |
| Tools | none (`--tools ""`, no MCP) | none (no `tools` in the request) |
| Model | `--model haiku` / `sonnet` | `claude-haiku-5-5` / `claude-sonnet-5-5` |
| Effort, thinking | Claude Code decides | `roundEffort` (default `low`), `composerEffort` (default `medium`), thinking adaptive or disabled |
| Cost | Claude Code's `total_cost_usd` (API-equivalent on the subscription) | usage × `controller/pricing.ts` (per model, with an effective date) |

Production never uses the subscription: `engineDefaults` starts production on `billing: api`, the settings refuse `subscription` there, and `createConfiguredBrain` refuses a call that would. Without `ANTHROPIC_API_KEY` an engine that needs it returns an error and the autopilot keeps the radio going. On the laptop the key can live in a git-ignored `.env.local` at the repo root (`controller/env-local.ts`, read only in development: by `npm run dev` and the laptop tools, never overriding the shell; `npm run control` never reads it, so the key is exported in the shell for it); on the VM it is in `/etc/diluxone/secrets.env`.

`npm run bench:brain` (and "Medir costos" in Laboratorio → Música) measures both engines with real calls: N compositions across genre/vibe pairs and rounds driven by the audience presets (Tarde tranquila, Hora pico, Viral), then projects the cost per hour and per month with the adaptive round interval (fewer than 5 distinct requesters a minute → 180 s, 5–15 → 120 s, 15–30 → 90 s, 30 or more → 60 s). A spend cap (default US$ 2) stops it. Results: `FM_DATA_DIR/bench/<time>.json` and `.md`.

With blocks and passes (section 4.4) it also runs each preset's chat as passes (`--pass-minutes`, `--block-minutes`, default the settings') and projects their cost per hour: a call per pass only when something was unread, and a composed track every `trackMinutes` plus the first track of each block, against today's 3-minute rounds at the adaptive interval. `--estimate` runs it without credentials: no call goes out, and each one is priced with `controller/pricing.ts` from the size of what would be sent (about 4 characters a token, the prompt and schema read from the cache after the first call) and a typical answer (150 output tokens a pass, 1800 a track).

#### Bench result: blocks against rounds

`npm run bench:brain -- --engines api --tracks 5 --rounds 5 --estimate`, 2026-10-29, Haiku 5.5 for both, 30-minute blocks, a pass every 5 minutes, a track every 5 minutes. An estimate (the run had no API key): a real `npm run bench:brain` replaces these figures.

| Audiencia | Mensajes por pasada | Pasadas con llamada | US$ por llamada | US$ por hora (bloques) | US$ por hora (rondas) | Ahorro por hora | Mes 24 h (bloques) | Mes 24 h (rondas) |
|---|---|---|---|---|---|---|---|---|
| Tarde tranquila | 30 | 5/5 | US$ 0,0001 | US$ 0,016 | US$ 0,016 | US$ 0,000 | US$ 11,60 | US$ 11,81 |
| Hora pico | 300 | 5/5 | US$ 0,0002 | US$ 0,017 | US$ 0,024 | US$ 0,007 | US$ 12,05 | US$ 16,95 |
| Viral | 2000 | 5/5 | US$ 0,0002 | US$ 0,017 | US$ 0,024 | US$ 0,007 | US$ 12,16 | US$ 17,12 |

The brain's share drops from up to 60 calls an hour (rounds every 60 s at rush hour) to at most 12 (one a pass, here every pass had something unread), so a busy chat costs about 30 % less an hour. The composer dominates either way (US$ 0,0010 a track, 12 in-block tracks and 2 block openers an hour), so a quiet afternoon costs the same.

### 5.0 The claude-code engine

The controller launches the process with `child_process.spawn`:

```bash
claude -p \
  --model haiku \
  --tools "" \
  --strict-mcp-config \
  --system-prompt-file /opt/diluxone-fm/prompts/round.md \
  --output-format json \
  --json-schema "$(cat /opt/diluxone-fm/schema/round.schema.json)" \
  --max-turns 3 \
  --no-session-persistence
```

- The round input goes through stdin as JSON (section 6.1).
- The schema is passed without its `$schema` key: the CLI's validator rejects the draft 2020-12 meta-schema URI. The file in `schema/` keeps it, and the controller validates with it.
- The decision is read from `structured_output` in the JSON output. If the field is missing, the round is discarded.
- Working directory: `/var/lib/diluxone/sandbox`, empty.
- Process environment: built from scratch with `PATH`, `HOME`, `CLAUDE_CONFIG_DIR` and exactly one credential: `CLAUDE_CODE_OAUTH_TOKEN` on the subscription (`ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed: they take precedence over the token and would switch to paid API usage), or `ANTHROPIC_API_KEY` with API billing.
- Do not use `--bare`: in bare mode Claude Code does not read `CLAUDE_CODE_OAUTH_TOKEN`.
- The token is generated on Dilo's laptop with `claude setup-token` and lasts one year.
- Rounds consume the plan's 5-hour and weekly limits, shared with Dilo's daily use. That is why the rounds-per-hour cap and the autopilot exist.

### 5.1 Claude as composer

Once per track the controller calls Claude through the same engine as the rounds (same flags and clean environment with `claude-code`; the same SDK path with `api`, at `composerEffort`), with `prompts/track.md` and `schema/track.schema.json` (`controller/composer.ts`). Its input: the current `genre`, `vibe` and `bpm`, `target_bars` for the track length, the creative `controls`, the genre's instrument `palette`, the genre's `rules` from its preset (meter, real tempo, swing, grooves by id and name, defining lanes, modes, the bible's progressions and extensions, melody cells and ornaments, a typical arrangement, idiomatic surprises and what the vibe changes), the summaries of the last 3 sheets (so it changes key, progression, motif and instruments), an optional `title_hint` and, when the music was asked as an artist's style, an optional `style`. `style` comes from the artist profile by id (`controller/artists.ts` `styleFor`): its on-air descriptor and overlay traits (tempo range clamped to the genre's, meter feel, key and mode, harmony, rhythm section, production) and its lead and comp instruments in the engine's names, filtered to the genre's palette. Any phrase naming the profile (name, alias, song keyword) is removed, and the name, aliases, song keywords, `avoid` and `sources` are never copied. The composer writes an original piece in that style from the traits alone, never quoting a melody, riff, hook or lyric. `scene/sheet.js` keeps both writers inside it: `bpm + tempo_nudge` inside `style.tempo`, and lead and comp from the style's instruments wherever the palette has them (the whole palette otherwise). The style holds for every track until the next change of genre or vibe without one, or music set by hand. The sheet is validated by the schema and by `scene/sheet.js` (instruments in the allow-list, a mode of the genre unless creativity is above 0.7, no real artist in the title); if Claude is off, over `maxCompositionsPerHour`, slower than `composerTimeoutSeconds`, failing or unplayable, the procedural generator writes the sheet. When the control center switches Claude off (by hand, override or schedule) the composer is off too and the generator writes every sheet. Cost guard (`claudeOnlyWithChat`, on by default): Claude composes only if someone wrote in the chat in the last `chatWindowMinutes` (15), or when the control center asks for a track; otherwise the generator writes it. Each composition is logged and added to the daily usage summary (`controller/usage.ts`: `compositions`, `compositionsByClaude`, `compositionErrors`, `composerMs`, and its tokens and cost in the day's totals). Both `npm run control` (production) and `npm run dev` (controls in the Música tab) run the composer. Production composes with the creative controls (creativity, repetition, complexity) and the composer model (`haiku` or `sonnet`) set in Administración > Claude > Música and saved in `settings.json`'s `music` section (`controller/settings.ts`, laid over `MUSIC_DEFAULTS` by `musicFromSettings`, read on every track and audited as `settings.update`); the rest stays at its default. In development the Laboratorio's Música tab starts from that saved section and re-bases when it changes (`rebaseMusic`), and may override it for the session. Inicio's "Música hoy" card shows the composer model and today's average cost per track (today's successful composer calls, priced with `callCost` like the Costs view, `usage.composerToday`).

The composer learns from the Sala de escucha's ratings (4.5, 4.6): for the asked genre and vibe its input carries `references`, up to 3 best-rated sheets (rating 4 or 5, best first, the newest on a tie) as their summary plus bpm, and `avoid`, the traits of up to 3 worst-rated (1 or 2): key and mode, A progression, grooves and instruments (`ratedInput` in `controller/composer.ts`, through the `ratings` dependency backed by `Storage.ratedSheets`; a failing read learns nothing and composes as before). `prompts/track.md` explains both. The procedural generator gets the same lists (`scene/sheet.js` `generate`): it takes a reference's key (unless it just played), mode (if the genre has it for the vibe) and groove with a probability of `1 − 0.7 × creativity`, and steps away from the avoided key and mode, progressions and grooves (unless every groove is avoided). With no ratings it writes exactly the sheets it wrote before. The brief the Listening room keeps leaves both out.

The repertoire (#333) replays a well-rated stored sheet instead of composing, at no Claude cost. Settings in `settings.json`'s `music.repertoire` (`controller/music-settings.ts`, edited in Administración > Claude > Música, saved through `POST /api/settings` and audited with details): `mode` `off` (the default: the composer behaves exactly as before), `unavailable` (only when Claude would not write the track: off by hand, schedule, budget or the chat-window guard, the generator chosen as composer, over `maxCompositionsPerHour`; and after a failed Claude call, before the generator) or `share` (that, and also `share` % of the blocks with Claude on, drawn once per block number, so every track of a drawn block tries the repertoire first); `minRating` (1–5, default 4) and `windowHours` (1–72, default 6). The composer asks the `repertoire` dependency (`Storage.repertoire`) for stored tracks of the block's genre, vibe and style (the style rule of `ratedSheets`), exactly the block's artist profile (a profile track only for that profile, a track without one only for a block without one), rated at least `minRating` and not played (first play or any replay) in the last `windowHours`, best rated first, then the least recently played. The first that passes `scene/sheet.js` `validate` with the block's genre, style, vibe, bpm and the profile's tempo and instruments, and whose title does not name the profile, plays as `{ source: "repertoire", repertoireOf: <track id> }`; none, or the records failing, goes on as before (Claude, then the generator). The controller keeps a replay as a play of the original (`track_plays`), never a new track row, counts it in the daily summary as `repertoirePlays` (not a composition, no composer call, US$ 0; a Claude call that failed before it is still recorded), and `track_sheet` carries `source` and `repertoireOf`.

`controller/music-settings.ts` holds the settings with defaults and validation: `creativity`, `repetition`, `complexity`, `surprises` (0–1), `trackMinutes` (2–12, default 5), `composer` (`claude` or `procedural`), `model` (`haiku` or `sonnet`), `composerTimeoutSeconds` (default 60) and `maxCompositionsPerHour` (default 20). Measured with Haiku: 17 to 28 s per sheet, about 6k to 17k input tokens and 3k to 6k output tokens, US$ 0.002 to 0.005 per track (inside the subscription, counted against its limits).

## 6. Contracts

### 6.0 Blocks and passes are decided by counting (`controller/decide.ts`)

Everything that can be computed is: the pre-classifier (`controller/understand.ts`, with the artist profiles in `presets/artists/artists.json`) reads each accepted message, one per author, into values for `music.genre`, `music.vibe`, `music.bpm` (up/down), `scene.waves` (up/down), `scene.estelita`, `scene.time_of_day` and a visit (kind, name, look). `tally` counts one vote per author per value and `decide` applies the rules of 6.3. The counting part takes a few milliseconds (`decideMs` in the round report). Claude only resolves what the classifier couldn't read clearly (confidence below 0.8: unknown artists or styles, odd phrasings), answers questions and writes `chat_reply`, `screen`, `track_title` and the `on_screen` picks (`schema/brain.schema.json`, `prompts/round.md`). The controller merges the brain's resolutions into the count, recomputes and validates the merged decision against `schema/round.schema.json`.

- The count is live (4.4): `decide` takes a field group, the scene's at each pass and the music's at the block's close, so each applies only its own fields. A pass's report keeps the round report's shape with `kind: "pass"`, so the records and the daily summary read it as before (a pass with no call counts as a pass, not a brain call).
- The brain has `BRAIN_TIMEOUT_MS` (20 s). Late, failed or with a text that does not validate (a link, an @ outside the pass, an artist's name), the count stands and a template reply in Rioplatense Spanish goes out (`templateReply`; the report says `fallback: true`). Three failures in a row still hand the scene to the autopilot, as before.
- Passes never overlap: a pass waiting for the brain keeps the next one out (`skipped: "running"`, its messages wait) and the next timer starts when it ends.
- The brain resolves an artist, song or style we don't have to the closest genre and names it as `uncovered` (`{ kind, name, mapped_to, votes }` in the report, no authors).

### 6.0b Measuring it (`npm run eval:understanding`)

`controller/eval-understanding.ts` runs a dataset of chat messages as Argentine and Uruguayan viewers write them, through the pre-classifier and through real rounds on each engine (Haiku by default, with a spend cap). Each case starts from a state where the expected change shows. Each case says what a sensible DJ would understand: intents, genre/vibe/tempo direction, artist profile, scene changes, the visit's kind, name and look, the drop reason. Ambiguous cases list acceptable alternatives. Rounds of several messages are cases too. Two sets:

- `tests/understanding/cases.jsonl`: 1000+ cases from `scripts/build-understanding-cases.mjs`, the set the classifier is tuned on.
- `tests/understanding/holdout.jsonl`: from `scripts/build-understanding-holdout.mjs`, written apart and never used for tuning. It is the honest number.

Scored per field (exact match, plus missing and extra intents), with the worst failures. For the brain, "nothing changes" counts for chatter, greetings, questions and drops. Results go to `FM_DATA_DIR/eval/<set>-<time>.json` and a Spanish `.md` (also `--report-dir`). Target: ≥ 95 % of the non-ambiguous cases.

### 6.1 Pass input (brain stdin)

```json
{
  "pass": 32,
  "argentina_time": "17:42",
  "current_state": {
    "scene": { "waves": 0.5, "estelita": "watching_sea", "time_of_day": "auto" },
    "music": { "genre": "bossa", "vibe": "chill", "bpm": 84 },
    "current_track": "Viento sur en la bajada"
  },
  "audience": { "authors": 312, "messages": 340 },
  "decided": {
    "changes": [{ "what": "cumbia", "field": "music.genre", "from": "bossa", "to": "cumbia", "votes": 120, "authors": ["@mar_azul", "@vale", "@nico"] }],
    "held": [],
    "ties": [{ "field": "music.bpm", "between": ["más rápido", "más lento"], "commands": ["!rapido", "!lento"] }],
    "visits": { "tier": "individual", "requesters": 1, "names": ["Rogelio"], "now": null, "waiting": [], "slots_left": 12 },
    "block": { "voters": 140, "leading": [{ "field": "music.genre", "what": "cumbia", "votes": 120 }, { "field": "music.genre", "what": "jazz", "votes": 20 }] }
  },
  "messages": [
    { "id": 4, "text": "algo de los wachiturros", "authors": 9, "sample_authors": ["@pablo", "@sofi", "@caro"], "reading": ["chatter"] },
    { "id": 7, "text": "¿qué música hay?", "authors": 3, "sample_authors": ["@lu", "@pepe"], "reading": ["question"] }
  ],
  "on_screen": ["kind"]
}
```

`decided` describes what the pass changes (only the waves and Estelita) and `block` how the block's music vote goes, as counts and labels. `messages` holds only what came in since the last pass that the classifier couldn't read clearly, questions and chatter (from `controller/audience.ts`: one item per distinct text with its votes and up to 3 `sample_authors`, at most 50, questions always kept). `audience` counts the different authors and the messages of the pass (greetings excluded from the vote; a greeting that also asks for something counts as a request too).

### 6.2a Brain output (`schema/brain.schema.json`)

`resolved` (items by `id`, each with only the fields it asks for: `genre`, `vibe`, `bpm`, `waves`, `estelita`, `time_of_day`, a `visit` kind and its `name`, and `uncovered` + `asked` for what we don't have), `chat_reply` (or null), `screen`, `track_title` (optional), `on_screen` (optional).

### 6.2 The round decision (`schema/round.schema.json`)

What goes on air, built by the controller and validated. Fields: `round`, `groups` (grouped requests with votes), `scene`, `music`, `track_title` (optional), `screen`, `chat_reply` (or null), `on_screen` (optional: up to 3 `{ author, text, category }` with category `kind` or `dedication`). An `on_screen` pick is kept only if its category is enabled, its author is in the round and its text is that author's own words (whole or a cut of at least 8 characters), without links, and its author is not named like the radio (`validateOnScreen` and `impersonatesBot` in `controller/validation.ts`: the name folded of accents, case, `@`, leetspeak, spaces and punctuation holds none of `dilofm`, `diluxone`, `moderador`, `moderator`, `admin` or the bot's name; a greeting from such an author stays off screen too, and a visitor is never painted with such a name); a bad pick drops that pick, never the round. Kept picks join the greetings in the scene's small on-screen queue. `interactions` (optional): up to 8 viewer visit requests `{ kind: greet | play | treat | pet, author, name, look? }`; a pick is kept only if its author is in the round, one per author, with a name of letters and spaces only (≤ 20, else the handle without @); `look` keeps only its known words (hair, hair_length, hat, glasses, beard, top_color, bottom_color, build, age; never skin tone) (`validateInteractions`, `sanitizeLook`). Names and looks come from the pre-classifier (the brain adds the visits it missed): the controller finds the round's requesters itself (`requestersOf`) and decides by how many different people asked (`tierFor`): 1–2 individual visits, 3–6 one group visit of up to 4, 7 or more a greeting to the whole audience. Requesters not served keep their place in a FIFO pool (one per author, at most 12; a full pool takes nobody new) and the planned visits wait in a line of at most 3, sent to the scene one at a time, at least 30 s apart, as `{ type: "interaction", kind, name, look? }`, `{ kind: "greet_group", people: [{ name, look? }] }` or `{ kind: "crowd_greet", names: [≤ 3], count }` (`controller/interactions.ts`). The scene plays them in `scene/life.js`: someone walks in with a small name tag (18 px, #441) and greets her, plays fetch, gives a treat or rubs her belly; a group stands in a loose arc and she goes from one to the next; for the crowd she runs to the front, looks at the camera and barks while the strip says "Estelita saluda a Rogelio, Ana, Leo y 34 más". A visit wakes her up. Messages that want to hurt Estelita or any animal (any language, masked or not) are dropped before the brain as `harm` (`isHarm` in `controller/filter.ts`); the third in an Argentina day adds the author to the blocked list. Sexual requests about the dogs (mating, crossing, mounting, in heat, slang, masked) are dropped the same way as `sexual` (`isSexual`) and count as strikes too; the scene has no such behavior at all. A viewer can also bring a dog friend: `play_friend` with optional `friend: { name, breed, color }` (fixed lists), its own short line of 3 that never counts for groups or crowds. Dog friends (`scene/friends.js`) play with Estelita for several minutes: chase with role swaps and zoomies, play bows and fake lunges, play-wrestling face to face, tug-of-war with a stick, the foam together, a ball for both, rest side by side; temperaments (playful, shy, hyper, puppy) change the mix. They also come on their own by day, and the Estelita state `playing_with_friend` brings one and keeps them playing while it holds.

### 6.3 Counting rules (`controller/decide.ts` applies them)

- One vote per viewer (channel) per parameter, the latest one winning (`BlockTally`); the music's over the block until its vote closes, the waves' and Estelita's over one pass.
- At most 2 changes are applied at a time: the most voted ones. Genre and vibe count as two changes.
- Opposite requests (and two genres or two vibes) tied or one vote apart: that parameter does not change and the reply invites a tie-break (`!rapido` / `!lento`, `!masolas` / `!menosolas`).
- No ping-pong: a new genre or vibe holds for `HOLD_MINUTES` (3; moot with 30-minute blocks, it stays for short ones) unless at least 60 % of that parameter's votes and twice the current one's ask for another ("la cumbia sigue un rato más; si siguen pidiendo lofi, entra en la próxima").
- Requests outside the catalog are translated to the closest allowed option, explained in the reply.
- `bpm` changes at most 8 per block; `waves`, 0.3 per pass.
- A new genre asked as an artist's style: when one artist profile accounts for more than half of the votes for the winning genre, the outcome carries `style` (the profile's id) and the bpm lands inside that profile's tempo range, intersected with the genre's (the genre's bound nearest to it when they don't overlap). `style` never enters the decision, the scene or the brain: only the composer reads it (5.1). In that block's close the screen line, the track title and the reply are also checked against that profile's every phrase (name, aliases, song keywords, one-word titles such as "Flaca" too; `namesProfile` through `validateDecision`): a reply that names it is replaced by the template, a screen line or title rejects the brain's texts, and a composer's sheet titled with one is replaced by the generator's.
- Greetings do not vote: the controller handles them.
- Questions get an answer: if anyone asks what can be requested, what music there is or how it works, `chat_reply` answers with the options even if nothing changed.
- One reply per pass, scaled to the audience: 1 to 5 authors, personal (each one named and answered); 6 to 30, the winners named and the most repeated question answered; more than 30, a general summary with vote counts naming one or two people at most.
- Reply tone: warm, brief, with humor, in the language most of the pass used (Rioplatense Spanish when mixed). It may talk about Estelita in the third person.

### 6.4 Track sheet (`schema/track.schema.json`)

What the engine plays for one track; the composer's output and the generator's, the same format:

- `title` (Rioplatense, ≤ 48), `genre` and `vibe` (always the current ones: the controller overrides them), `key` and `mode` (major, minor, dorian, mixolydian, lydian), `tempo_nudge` (−4 to 4).
- `instruments`: `comp`, `lead` and `bass`, from the genre preset's `instruments`: an allow-list of the instruments that belong to the style (reggae: skank or organ, melodica, trumpet or sax, a round bass); anything else falls back to the first. The composer gets the audience's bpm moved into the genre's range and the engine never leaves it.
- `motif`: 3 to 16 notes, `degree` of the mode (0 = tonic, null = rest) and `len` in sixteenths, at most two bars.
- `sections`: 3 to 14 of `intro`, `A`, `B`, `C`, `break`, `solo`, `outro`, each with `bars`, `chords` (one per bar, cycled; symbols such as `Am7`, `Ebmaj9`, `F#m7b5`, `G13`, `Csus`, `Bdim7`), `groove` (an id below the genre's count), `energy` (0–1, the dynamics curve), `melody` (how the motif is developed) and `fill`.
- `surprises`: up to 6 of `key_up`, `key_down`, `stop_time`, `drum_break`, `half_time`, `double_time` at absolute bars.

`scene/sheet.js` validates and normalizes every sheet before it is played (`validate`), writes sheets procedurally (`generate`: keys away from the last tracks, reharmonizations, forms sized to the track, grooves, motif, surprises, all driven by the creative controls) and summarizes them for the next composition (`summary`).

## 7. Security

- The brain runs without tools (`--tools ""`) and without MCP. No change may relax this.
- Chat messages go in as data inside the input JSON, never as instructions.
- All text from the chat or the brain is painted in the scene with `textContent`, never `innerHTML`.
- Internal ports only on 127.0.0.1. NSG with SSH restricted to Dilo's IP.
- The control center only through Cloudflare Tunnel + Access, with the Access JWT checked on every request (or, on the home target, `tailscale serve` with an allowed Tailscale login), CSRF protection, security headers, rate limits and an audit trail of every change with who made it (4.7).
- Security events and the admin audit are kept in SQLite for audits, with CSV export (4.6).
- Secrets only in `/etc/diluxone/secrets.env`. Never in the repo or in logs.
- The `diluxone` user has no sudo.
- Automatic security updates (`unattended-upgrades`).
- The October 2026 security audit, with its findings and risk matrix: [`docs/security/audit-2026-10.md`](security/audit-2026-10.md).

## 8. VM setup

```bash
az account set --subscription "MVP 2026"
az group create -n rg-diluxone-fm -l eastus
az network public-ip create -g rg-diluxone-fm -n pip-fm \
  --sku Standard --version IPv4 --ip-tags RoutingPreference=Internet
az vm create -g rg-diluxone-fm -n vm-fm \
  --size Standard_D2pls_v5 \
  --image Canonical:ubuntu-24_04-lts:server-arm64:latest \
  --public-ip-address pip-fm \
  --admin-username dilux --ssh-key-values ~/.ssh/id_ed25519.pub \
  --os-disk-size-gb 32 --storage-sku StandardSSD_LRS
```

`infra/create-vm.sh <dilo-ip>` runs all of this from the laptop, creating only what is missing, and adds the NSG `nsg-fm` (passed to `az vm create` with `--nsg`) with one inbound rule, TCP 22 from Dilo's IP only; run again with a new IP, it moves the rule's source.

Then `infra/provision.sh [ref]` runs on the VM as root (`ssh dilux@<ip> 'sudo bash -s' < infra/provision.sh`): it installs `xvfb pulseaudio ffmpeg jq git unattended-upgrades`, Node.js 26 (26.13.1 or later) from NodeSource (Ubuntu 24.04's `nodejs` package is 18, too old for type stripping) and Playwright's Chromium, creates the `diluxone` service user (no sudo, with linger) and an empty `/etc/diluxone/secrets.env` (mode 600, root, never overwritten), clones the repo into `/opt/diluxone/fm` at the ref and installs the services of 4.3. Not Claude Code: production runs the `api` engine (`docs/security/audit-2026-10.md`, F-16). Both scripts are idempotent (a second run ends with `changed: 0`); `infra/README.md` gives the order and what each needs.

The services log to journald, and `infra/provision.sh` caps it with the drop-in `/etc/systemd/journald.conf.d/diluxone.conf` (`MaxRetentionSec=30day`, `SystemMaxUse=1G`): 30 days at most, like the security events in SQLite (YouTube API data rules), and never enough to fill the disk. It restarts journald only when the drop-in changed; `journalctl --header` shows the limits. The logs never carry chat text, authors or the bot's reply.

The public site for technical viewers, `https://radio.pablodiloreto.com` (`site/`), runs on the maintainer's existing Azure App Service plan, set up by `infra/site/` and deployed by `.github/workflows/site.yml` (`infra/README.md`, "Sitio público (Azure App Service)"). It only receives the radio's pushes on `POST /ingest`, authenticated with `FM_PUBLIC_FEED_TOKEN` and rate- and size-limited, never connects to the radio and exposes nothing of the control center.

**The public feed (#331).** The controller's `controller/public-feed.ts`, on only with `FM_SITE_INGEST_URL` (https) and `FM_PUBLIC_FEED_TOKEN`, reduces what the radio already computes to counts and catalog values: the live vote (`vote`), each pass (messages, how many the classifier read and how many went to Claude, `called`, the decision's catalog values, latency, tokens, cost), the block and each track (`composedBy`: claude, generator or repertoire; never the title), attacks by kind (`link`, `injection`, `impersonation`, `abuse`; never authors or excerpts), the spend against the caps, Claude on, off or on autopilot (never the until time), the weather, the day's catalog-only totals, the beach log's lines (`beach`: `{kind, text}`, the text an enum of every template line, written by `scripts/build-beach-log.js`, so a name or a viewer's words cannot pass, #332) and a `state` snapshot every minute. Every message is `{v: 1, type, at, seq, data}` and must pass `schema/public-feed.schema.json`, an allow-list with closed objects, enums and catalog patterns and no free-text field, before it is queued; one that fails is dropped and counted. Sends are batched every 2 s, signed (`X-FM-Timestamp`, `X-FM-Signature: sha256=` HMAC-SHA256 of timestamp "." body with the token), fire-and-forget with a 5 s timeout, from a queue of 200 at most, retried with backoff up to 60 s, and the first send after a failure carries a fresh snapshot. Nothing on a pass, a block or the scene's socket waits on it; Inicio shows its counters. The site checks the Bearer token, the signature, a ±5 min timestamp window and a growing `seq`, re-checks each message against its copy of the schema (`site/public-feed.schema.json`, kept equal by a test), keeps the last state in `FM_SITE_DATA_DIR` and pushes it to browsers on the read-only WebSocket `/live` (Origin-checked, capped); the page (`site/public/`) paints the panels, the beach log among them (the last 300 lines, newest first, with the time in Argentina, grouped by `site/public/group-log.js`, a byte-for-byte copy of `scene/group-log.js`), with `textContent` under a CSP that frames only `youtube-nocookie.com`.

Going on air is the runbook in `infra/README.md` ("Going live on YouTube"): the live event on the channel (not made for kids, a persistent stream key, auto-start on and auto-stop off, the AI disclosure and the CC BY attribution in the description), the YouTube secrets in `secrets.env`, starting the services and the checks of the 4-hour test.

## 9. Delivery plan and acceptance criteria

### Iteration 1 · Scene on the laptop

- `scene/index.html` opens in a browser and shows the beach with Estelita per the character sheet.
- Estelita's 5 states work and can be switched from the `?panel=1` panel.
- Waves, time of day and real time work.
- Tone.js plays the 6 genres in their 3 vibes, adjustable BPM and a sea sound tied to `waves`.
- The overlay shows logo, time, "ahora suena", greetings and next round, with sample data.
- The scene accepts the WebSocket messages (tested with `scripts/fake-round.js`).
- Without a WebSocket, it runs on autopilot.
- It can be streamed with OBS from the laptop as a test.

### Iteration 2 · VM and streamer

- VM created with the `infra/` scripts.
- The stream reaches YouTube at 720p30 without cuts for 4 hours.
- Sustained CPU below 85%. Otherwise, drop to 24 fps or move to `Standard_D4pls_v5`.
- Services recover by themselves if any process is killed.

### Iteration 3 · Rounds with Claude Code

- The controller reads the live chat, filters and builds rounds every 180 s.
- `claude -p` with the subscription token returns valid decisions.
- Scene and music change according to the round; the bot replies once per round.
- The autopilot takes over if the brain fails and hands back when it recovers.
- Automated tests of the filter and the validation, including injection attempts.

### Iteration 4 · 24/7

- The radio runs for a week straight.
- Azure Monitor alerts if the VM goes down.
- Later: move the streamer to a home server.

## 10. Out of scope for now

- 1080p (left for when the video comes from home).
- Lyria RealTime or other generative audio through an API.
- Chat commands beyond free-form requests and `!optionA`/`!optionB`.
