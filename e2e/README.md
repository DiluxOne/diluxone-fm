# End-to-end suite

`npm run e2e` boots the whole radio on an emulated YouTube stream and drives it from a real Chromium with Playwright. It runs on every pull request and on `main` (`.github/workflows/ci.yml`), in 3 parallel parts (`--shard`, #644), each uploading its HTML report and screenshots as the `playwright-report-e2e-<part>` artifact.

## What runs

- **Production** (`production.spec.ts`): `npm run control`, exactly as on the VM, wired to the fake YouTube (`tests/fake-youtube/server.mjs`: REST plus the `streamList` gRPC server).
  - The chat is read with `streamList`, never by polling, and the `liveChatId` is cached.
  - Viewers post → a round → the scene changes → the bot answers on YouTube, and its own reply is not counted back.
  - Greetings and on-screen categories follow the control center.
  - A visit to Estelita queues and plays.
  - Claude off by schedule → no brain calls.
  - Three failures or a usage limit → autopilot, and a good round takes it back.
  - Injection and links are filtered and counted.
  - Wanting to hurt Estelita is filtered before the brain.
  - Harmful and sexual requests never reach the screen or the reply. A second test, marked `test.fail`, says insults, threats against people and sexual content should be filtered before the brain and recorded (#55).
  - Production refuses every development route, the scene drops its debug panel, and `npm run control` with `FM_MODE=development` refuses to start.
  - An expired token, a stream the server drops and a stream that fails to open don't lose messages; quota exhausted shows in the control center while the scene keeps going.
- **The admin on its own** (`admin-app.spec.ts`, #598): the control center's page in a process with no radio (`helpers/admin-app.mts`), over a throwaway database, an in-memory storage and a test tenant's key. With no station every page loads and says so, a save reaches the database and the audit, and a track's audio comes from the storage.
- **A station connected to it** (`station-link.spec.ts`, #598): a fake station (`tests/helpers/fake-station.mts`) speaks the link's real protocol; its state, chat, events and on-air frame reach the page within 5 s, a save tells it to read its settings again, and the page follows it going away and coming back.
- **Greetings to Estelita** (`greetings.spec.ts`, #514): "hola Estelita!" through the fake YouTube shows as a bubble in `#greetings` at the bottom right (production), and in development the scene's `FM.debug.state` reports her reaction while she is awake.
- **Development** (`development.spec.ts`): `npm run dev`, in Laboratorio (`#/laboratorio`).
  - Emulated chat → round → reply in Laboratorio's chat.
  - Brain down by hand → autopilot and back.
  - A visit by hand.
  - A fresh-stream reset keeps the settings.
  - The "Ronda ahora" button.
  - The weather presets, sampled from the scene's canvas. Under drizzle, storm, fog and cloud the sun is hidden: at least 3 of 5 points of where it is look like the rest of its row (`helpers/sun-hidden.mts`, unit-tested in `tests/e2e-sun-hidden.test.mts`), so one drifting cloud never decides it (#646).
- **Vote announcements** (`announcements.spec.ts`, #518): production on the fake YouTube with a short block (its vote closes 2 minutes after the start). Administración > Música > Avisos en el chat refuses a template with a link with its reason, saves a kind off, the reminder's minutes and new texts with the audit, keeps them after a reload, and the next opening the fake YouTube receives uses the new text while the result and the reminders stay off. Every other spec starts with the announcements off (`stack.ts`), so the bot's posts they count are its replies.
- **Retention** (`retention.spec.ts`): a production radio started over old data. Request labels derived from the chat and older than 30 days are pruned from the daily summary; counts stay. The security-events part is `test.fixme` until #56 persists them.
- **The library-only genres** (`library-only-genres.spec.ts`, #575): over an approved library of salsa, rock and pop, the vote panel offers "Salsa" with its number, and once it wins a salsa track is on air, named by its title, the band's "Suena:" and the panel's "ahora". A block shows its moments on the band first, so the wait for "Suena:" is the longest they can take, from the seconds `scene/ticker.js` exports (`helpers/band-turn.mts`, checked on the real strip in `tests/e2e-band-turn.test.mts`), never a fixed one (#646).
- **The beach groups' buttons** (`lab-families.spec.ts`, #577, #668, #669, #670): each one brings its group, which does its thing on the scene, with its Actividad line. "Pelota en la orilla", asked again until the group is one that throws, throws and catches with its hands: the ball leaves within 4 px of the thrower's hand and arrives at the raised hands of whoever it goes to, read from `FM.life.families` on every frame of the scene, with a screenshot of each for the review. Asked again until the group is one that kicks, the leg swings with the kicker standing still, the ball leaves from the toe the scene drew (within its radius and 4 px) and stops under the foot of whoever stops it, with a screenshot of the swing and of the stop. From "Chicos en la arena" a child digs, and from "Una familia al mar" someone wades in and then jumps, splashes or floats, both hands moving at least 0.1 of their height, with a screenshot of each move.
- **The beach groups with the whole body** (`families-bodies.spec.ts`, #671): on an empty beach the Laboratorio's three buttons bring their groups, and both hands of every one of their people move at least 0.03 of their height, with someone resting or ready for the ball in each group, read from `FM.life.families` on every frame of the scene. Then the scene's own groups, made from a seed and stepped by hand on a canvas of the test's own (`helpers/family-frames.ts`), give a screenshot of the exact moment, the same in every run, of a throw, a catch, a kick, the castle, someone floating, waiting, resting and each small gesture, for the review. `families-frames.spec.ts` measures the frames of the fullest beach for 20 s once its three groups are at what they came for.
- **Past a family, and a visit with it there** (`lab-families-cross.spec.ts`, #656): Laboratorio at three in the afternoon, with the family of "Chicos en la arena" making its castle on a beach where nobody comes on their own.
  - "Alguien caminando" crosses to the other side without touching any of them, read from `FM.life` on every frame of the scene, with a screenshot of the canvas before, beside and past the family for the review.
  - "Saludar" starts a visit that pauses the beach's turn (`FM.debug.state().turn`): nobody else comes while it lasts, at the busiest density too, and the turn resumes with a calm once it is over.
- **The light on the people fishing** (`pier-light.spec.ts`, #662): Laboratorio at 02:00 under "Nublado", its frame with 4 people on the pier compared pixel by pixel with the same frame without them, over 3 seeded crowds. `helpers/pier-frames.ts` gives each person's box (`fisherBox`, padded for the rod, the line, the float, the splash, the bucket and the seat) and draws the pier twice at the same moment, time and sky (`pierTwice`, one synchronous evaluate, so nobody arrives in between).
  - Nobody has a lantern, and no pixel outside the 4 boxes gets brighter by more than 5 of 255.
  - Each figure, drawn alone as its own mask (`FM.pier.fishermen.drawFigure`) and cut at the top of the railing, differs from the night behind by at least 25 of 255 of luminance on average. It attaches a screenshot of the stretch for the review.
- **The pier's shape** (`pier-shape.spec.ts`, #674, #675, #676): Laboratorio's scene read through the page (`FM.pier.shape()`): both piles of the 17 rows lean outward 7 degrees, the near ones are painted along that lean, and the bottom beam of the first row in the sea is painted down to its water line. At midday, at sunset, at night and in the rain, each set with the clock and the weather by hand, the nearest whole pile has its lean and its bottom beam and at least 5 posts of the railing are in the frame; it attaches a screenshot of each for the review, with no check on pixels.
- **Overlay** (`overlay.spec.ts`): the scene at 1280×720 with the weather line and the live vote showing at once (#320).
  - The computed font sizes meet the floors that read on a phone: logo 50px, "radio con IA" 24px, the live pill 22px, the weather and attribution line 18px, the vote's labels and counts 24px. The pill's top is at most 20px from the frame's top, and the weather line sits under "radio con IA" at the top left (#430).
  - No two overlay elements overlap (the dev-only mute button included) and none of the corner ones crosses the screen's horizontal middle.
  - "radio con IA" and the Open-Meteo attribution show at 0.85 opacity or more.
  - Over every position the sun and the moon can take, no persistent element covers their disc without fading out (#430).
  - It attaches a screenshot of the overlay for the maintainer's review.
- **Public site layout** (`site-layout.spec.ts`): the public page (`site/server.mjs`'s `createSite` on plain HTTP at 127.0.0.1, no stack, fed by `site-feed.ts`) with its sections in five text tabs (#477): at 360 and 1366 px the tabs stay inside the row, which wraps at 360 px and never scrolls sideways, each tab opens its one panel, underlined, with no sideways scroll, an old `#vote`-style link opens the tab that holds it and the arrow keys move between tabs, the assets come from the site's own origin and the computed colours pass WCAG AA in light and dark.
- **Public site landing** (`site-landing.spec.ts`): above the fold at 1366×768, the one sentence, the video, the call to action and the 4 live numbers (#477); the theme switch follows the system until a choice that survives a reload; at 360, 390, 768, 1366 and 1908 px the page never scrolls sideways; the dev site's feed changes the 4 live numbers without a reload; the fonts and the link colours are the blog's.
- **Listening room** (`listening.spec.ts`): Administración > Sala de escucha in both modes, over a seeded track (`helpers/records.mts track`) (#457).
  - Every demo the page lists (its `[data-demo]` buttons) and the track play: the button shows "■ Detener" within 10 s, the page sounds, a second press stops it, and a demo stops by itself at 30 s. "Sounds" is judged over time, never from one early sample (#510): a `Tone.Meter` on the page's output is read every 100 ms with whether the audio has started (the context running, the Transport started and its clock past 0), and `helpers/silence.mts` (`soundVerdict`, unit-tested in `tests/e2e-silence.test.mts`) passes it once a reading after the start is above −70 dB; readings before the start never count, and it fails, naming the button and its loudest level, only after 8 s of silence from the start or when the audio never started within 20 s. The two Reintentar checks use the same check.
  - A demo whose Transport start is held back (an init script queues every `start()` until the test releases it, after a first second of readings, #551) is judged playing once it sounds, not silent: `lateStartProblem` (`helpers/silence.mts`) checks the readings were silent and not started before the release and sounded after it, by their order alone, and the button must still say "■ Detener". No time is counted from a moment the machine's load moves. The same flow runs again with the page's CPU slowed 4 times (`Emulation.setCPUThrottlingRate`, rate 4, over a CDP session).
  - With 7 other control-center pages open in the same browser, each with its live state up (`FMLiveEvents.status()`), a demo still plays: the pages share one live stream (`admin/live-events.js`), so they no longer take every connection the browser allows to the host.
  - An engine script whose request the spec holds (`/scene/genres.js`) gives up within 15 s: the button is back to "▶ Escuchar", the item's alert line names the file, the console gets `[listening] load failed` with its step and file, and "Reintentar" plays once the request goes through.
  - `Tone.start()` that never resolves, with an audio context that never runs (an init script wraps `window.Tone` as the page defines it): within 15 s the alert line says the browser did not let the audio start, with "Reintentar".
  - The same three for the seeded track ("Cumbia de prueba"): it plays and stops, and a held script or a held `Tone.start()` gives up on its own row.
- **UX** (`ux.spec.ts`): the control center in both modes at 1366×768, 1920×1080 and 390×844. It checks every Administración page (the links of the "Secciones" navigation) and, in development, every Laboratorio tool (the "Herramientas" tabs):
  - no sideways page scroll, nothing clipped or off the right edge;
  - the page scrolls to its end;
  - axe-core finds no serious or critical issue;
  - the Tab key reaches every visible control on Inicio and Laboratorio.

  It saves a full-page screenshot of every page. It finds its way only by roles and landmarks, so a redesign keeps it working. Known issues waiting for a fix are listed in `ux-known.json` with their issue: they are reported, not failed, and a new one fails.

- **Tables** (`tables.spec.ts`): a radio started over seeded records (`helpers/records.mts`), so Pedidos sin cubrir, Seguridad, Registros, Resumen, Costos and Configuración each have a long table, in both modes.
  - At 390×844, after scrolling down each table, the page never scrolls sideways and every cell lies inside the viewport and shows its column's name (`data-label`, painted by `::before`).
  - At 1366×768, with Registros' and Costos' tables scrolled past the top bar, their header stays stuck right under it.
  - In development, Laboratorio · Música at 390×844 after "Medir costos" (run through the fake `claude` only): the result does not make the page scroll sideways.
  - It attaches the screenshots for the pull request's "📸 Screenshots": Registros and Costos (production) and Laboratorio · Música with a "Medir costos" result (development), at 390×844 and 1366×768, with no sideways page scroll in any of them.
- **Administración** (`admin-*.spec.ts`, #460): every Administración page in production, through the emergency door, so the audit's author is `local` (`helpers/admin.ts`). A spec whose tests reload pages again and again boots a stack per test: the admin guard allows one admin 600 requests a minute per control server, and the tests never loosen it.
  - `admin-pages.spec.ts`: each of the 13 routes opens, by URL and from the sidebar, with its main content and no console error; Inicio's preview shows and hides; Sala de escucha rates a played track, kept after a reload and audited.
  - `admin-menu.spec.ts` (#526): the menu's groups in order, every control of the regrouped pages found by walking each group, every old route (`#/pantalla`, `#/mensajes`, `#/moderacion`, `#/configuracion`…) opening the page that now holds its control; and the screenshots of the menu, Al aire and Música at 1366 and 390 px (written to `docs/ux/admin-menu-2026-12/` with `FM_ADMIN_SCREENSHOTS=1`, to the test's output otherwise).
  - `admin-settings.spec.ts`: every setting of Datos y retención, Al aire, Música, Chat and Claude (its budget included) changed with the page's controls survives a reload, is stored and is audited with its author (C2); a bad value typed in each typed field is refused with "No se pudo: …" and nothing stored changes (C3).
  - `admin-moderation.spec.ts`: a viewer's strike in the fake YouTube chat, "Bloquear canal", "Renovar 30 días" and "Desbloquear"; a blocked channel's greeting never reaches the scene, and reaches it once unblocked; the blocked names and words save and drop what they match.
  - `admin-claude.spec.ts`: Claude off by hand, by a schedule window and by "Apagar 1 hora": a pass gets no fake-brain call; back on, the next pass calls it once.
  - `admin-tables.spec.ts`: over seeded records (`helpers/records.mts`, with `uncovered` for requests on other days), the date filter of Registros, Seguridad, Resumen, Pedidos sin cubrir and Costos, the pager of Registros and Seguridad, the CSV export of Seguridad, Resumen, Costos and Pedidos sin cubrir (exactly the filtered rows), the other filters, the drawer, the backlog and "Lo entendió mal".

  `tests/admin-flows.test.mts` (in `npm test`) checks that every Administración route and each control these specs drive is listed in `flows.json` with one of their titles and is out of the baseline.

## Every flow has its E2E

`flows.json` maps every user-facing flow to the E2E test titles that drive it in a real browser: each route (`route:#/<page>`) and control (`control:<id>`, else where it is and its `data-*` hook, radio name and value, label or tag) of the control center, each overlay element of the scene (`overlay:#<id>`, `overlay:canvas:<file>:<function>` for a canvas label) and each card, live number, button and live panel of the public site (`site:#<id>`). A title written as a template literal matches any of its expansions. `flows-missing.json` is the baseline of the flows no E2E drives yet; it only shrinks.

`tests/e2e-flows.test.mts` (in `npm test`) reads the flows from `admin/`, `scene/` and `site/public/` and fails when one is in neither file, when a title in `flows.json` is not in `e2e/`, when a baseline flow is also covered, and when an entry names a flow the sources no longer have. A new page, control or overlay element comes with the E2E that drives it and its entry in `flows.json`; a jsdom test alone does not count.

## The stack

`stack.ts` starts the fake YouTube, the controller and the control center on free ports the OS hands out (CI jobs share a runner machine) with a temporary data directory and its own fake brain, and stops them after the spec. Every spec starts its stacks in `beforeAll` or in a test and stops them in `afterAll` or that test (`tests/e2e-parallel.test.mts` checks it), so spec files run on several workers at once (`playwright.config.ts`: `FM_E2E_WORKERS`, else three quarters of the cores, 2 to 4) while the tests inside a file stay serial on its one stack. `music.spec.ts` (#462) is its own project, `music`, the last one, so it comes after every other spec file (in the last part with `--shard`), and it waits up to 10 minutes for the ones still running to end (`helpers/others-running.ts`): its silences are measured on the browser's audio thread, which other workers' stacks would starve. Its limits are wall-clock, so it skips itself, with the reason in the report, when the page's `clockRatio` stays under 0.9 for 60 s before it measures (`helpers/slow-clock.mts`). A start that lost a port to another worker (`EADDRINUSE`, `helpers/ports.ts`) is retried once with fresh ports.

`startAdminProcess` starts the admin on its own (#598) the same way, and gives the page's address, a signed-in user's token and a station's.

The scene mirrors its state on `#stage`'s data attributes (`data-connected`, `data-mode`, `data-estelita`, `data-waves`, `data-genre`, `data-round`, `data-visit`…), and the specs assert on those.

## Reading the scene's frame

A loaded runner may reload the scene while a spec reads it: its music watchdog's last step (`scene/main.js` `reloadPage`, at most once every 10 minutes) reloads the page when the music stays unheard, as it does in a headless browser. So a spec never reads the scene's frame with `contentFrame()`, `page.frames()` or `frameLocator(...).evaluate` itself; it goes through `helpers/lab.ts` (#543), over the tracker in `helpers/scene-ready.mts` (unit-tested in `tests/e2e-scene-ready.test.mts`):

- `watchScene(page)` before the page opens the scene (`openLab` does it; `watchScene(page, "page")` for a page that is the scene itself). Each navigation of the scene's frame starts a new epoch, ready once the controller's `hello` came over a socket that document opened.
- `sceneEval(page, fn, arg)`, `sceneState(page)`, `sceneReading(page)` and `sceneFrame(page)` wait for the current document's `hello`; a read a reload cuts ("Execution context was destroyed", "Frame was detached") waits for the next `hello` and reads again, until the expect timeout.
- `resetStream(page, stack)` posts `/api/reset` and resolves once the scene took it: its `dev`/`reset` frame then a `scene_state`, or, had it reloaded meanwhile, its new `hello` and `scene_state`. Never `stack.post("/api/reset")` in a spec that reads the scene.
- `reloadScene(page)` reloads the scene and resolves on its new document's `hello`.
- `sceneStep(page, step)` runs a step whose effect lives on the scene's document (a visit walking in, a life kind's line) again on the new document only when the scene reloaded during it; a step that fails with no reload fails as it is.

Laboratorio's Actividad keeps its latest 6 rows and folds consecutive lines of one kind into a summary ("Pasaron varias personas ×2"). `expectActivity(page, line, timeout, { kind, before })` takes the line itself or, with its `kind`, a summary that was not among the rows read `before` the click (`helpers/activity-lines.mts`, unit-tested in `tests/e2e-activity-lines.test.mts`, #646). A line already seen is never asked for again after newer rows.

The specs wait on the event that makes their state true, never a fixed `waitForTimeout`: the audience's batch reports N sent and stopped (`lab-audience.spec.ts` `sendOnce`) before a pass, and a pass reaches the public site's ingest before the page's list is polled (`site-live.spec.ts`). `tests/e2e-flaky-waits.test.mts` scans them.

## The brain

By default the brain is `e2e/bin/claude`, a deterministic stand-in placed first on `PATH`. The controller spawns it with the same flags and clean environment as the real CLI. It answers from keyword rules within the validation limits. It reads its mode (`ok`, `fail`, `usage-limit`) from `$CLAUDE_CONFIG_DIR/mode` and logs every input to `calls.jsonl`, so tests can count brain calls.

`FM_E2E_REAL_BRAIN=1 npm run e2e` uses the real `claude` with your logged-in subscription instead. Scenarios that need a deterministic answer are skipped, and timeouts are longer.

`FM_E2E_LONG=1 npm run e2e -- e2e/music.spec.ts` also runs the music's ten-minute test (#462, C5: the autopilot's music never silent over 2 s). Without it that test is not declared, so the E2E job keeps its length and the report shows no skipped case for it; a nightly run would set it.
