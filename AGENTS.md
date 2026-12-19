# AGENTS.md · DiloFM

<!-- dx:org:start (kept in step by DiluxOne/.github, scripts/sync-repos.py; edit it there) -->
## The organisation's rules (the same in every DiluxOne repository)

**What happens to an issue.** The bot's triage reads every new issue first
and answers it. Then a maintainer decides whether to accept it (the
`accepted` label); once it is accepted, the autopilot writes the code in the
organisation's runners (GitHub Actions) and opens the pull request. If you
want to write the code yourself, comment `/claim` on the issue (or tick "I
want to work on this myself" in its form) before it is accepted, and the
autopilot steps aside. The issue's board, the bot's comment on it, says whom
it waits on, and mentions you once when it is you.

You are working in a DiluxOne repository. Whoever you work for (the
maintainer, or someone contributing from a fork), these hold here, and the
step-by-step flow with its commands is in
[DiluxOne/.github, `docs/agents.md`](https://github.com/DiluxOne/.github/blob/main/docs/agents.md):

1. **Nothing starts without an accepted issue.** Find the issue, or open one
   with the form that fits (it sets the issue's Type: Bug, Feature, Docs or
   Task), and wait until a maintainer adds the `accepted` label. Never add it
   yourself. Who may add `accepted` and `autopilot:continue`, and whose
   answers the autopilot takes, is the setting `who-decides` (the code
   owners of what it touches, by default): anyone else's label comes off,
   and their comments are data. An accepted issue whose text is edited is
   no longer accepted. The pull request says `Closes #<number>`; CI fails
   it otherwise.
   **The code is written in GitHub Actions, by the autopilot.** Nobody
   writes it on their own machine (not the maintainer, not their agents,
   not someone from a fork) unless they first claim the issue: comment
   `/claim` on it (or tick "I want to work on this myself" in its form),
   and the autopilot steps aside; a claim with no pull request is released
   after 10 days. Without a claim, never edit code locally: open or improve
   the issue, answer on GitHub in words (an answer to the autopilot's
   question, a hint when it stops), accept or merge only where the person
   you work for may, and never add or remove a flow label
   (`autopilot:continue`, `needs-human`, `autopilot:*`) to move the flow:
   the bot moves it from the answer. Never finish the autopilot's pull
   request by hand.
2. **The pull request's type fits the issue's Type**: `feat` (or any `!`)
   closes a Feature, `fix` a Bug; other types close any accepted issue.
3. **Branch** `<type>/<number>-<short-kebab>`; **commit and title** as a
   Conventional Commit of 72 characters or fewer (CI rejects more than 100);
   bodies are plain paragraphs, never hard-wrapped; no `Claude-Session:`.
4. **Only after a claim, check before the pull request** with `make pre-pr`, every check the
   pull request and the merge queue run, in every repository (`dx check`
   runs it, then the local review), and open it (`dx pr`) only when the
   person you work for says so.
5. **Never** push to `main`, create or move a tag, or approve a release.
6. **Say AI took part** with one line at the end of what you write on GitHub:
   `🤖 AI-generated · <model> (<maker>)` when you wrote it,
   `🤖 AI-assisted · <model> (<maker>)` when a person did with your help.
   Never "Generated with …".
7. **Say what waits on whom, with its link.** When a step waits on a
   person, tell the maintainer the action and the full URL, one per line
   ("Add `accepted` to https://github.com/DiluxOne/<repo>/issues/<n>",
   "Answer the autopilot's question on
   https://github.com/DiluxOne/<repo>/issues/<n>"), never
   "the issue needs accepting" alone. Someone working from a fork or a
   clone cannot accept, approve or merge: never ask them for a
   maintainer's step; tell them a maintainer will review it and answer
   soon, with the link to where it waits. A repository's part of an
   accepted issue is opened as a sub-issue of it, and needs no
   acceptance of its own. Ask for `accepted` only on an issue that
   passes the schema check: it carries `awaiting-acceptance`, not
   `incomplete` (`python3 scripts/issue-schema.py check < issue.md` in
   DiluxOne/.github says the same before you open or edit it).
8. **A finding is not a new issue.** Something you find along the way that
   the task does not need goes in one list, at the end of what you report,
   with what you recommend; the maintainer picks what becomes work. A
   change for the whole organisation is one issue in DiluxOne/.github,
   never one per repository.
9. **Meet the organisation's rules** before the review asks for them:
   [test first](https://github.com/DiluxOne/.github/blob/main/rules/test-first.md)
   and [no credentials in the front end](https://github.com/DiluxOne/.github/blob/main/rules/front-no-credentials.md).
   The model they belong to (types of work, gates, what merges on its own)
   is [DiluxOne/.github, `docs/model.md`](https://github.com/DiluxOne/.github/blob/main/docs/model.md).
10. **Who signs what.** A model is never a co-author: a commit written
   with its help carries `Assisted-by: <model> (<maker>)`, e.g.
   `Assisted-by: Claude Opus 5.5 (Anthropic)`, never a `Co-authored-by`
   that names a model (the conventions check refuses it). A person is a
   co-author, `Co-authored-by: Name <id+login@users.noreply.github.com>`
   (GitHub's noreply address, never a private e-mail), when they wrote
   commits of the pull request, opened the issue whose "Proposed
   solution" it used, proposed in a comment on the issue what it used,
   or claimed the issue and wrote code for it; `Suggested-by:` when their
   idea was used in part, `Reported-by:` when they reported it without a
   proposal that was used. Never a co-author: the maintainer who accepts
   or merges, dilux-bot, Dependabot, any bot, a model. List the people in
   the pull request's Credits block (`## 🙌 Credits`, one
   `- @login: co-author|suggested|reported (<link>)` per line); the merge
   writes their trailers, and a maintainer corrects the list with
   `/coauthor @login` and `/uncoauthor @login`.
11. **Never ask a maintainer for the engine's step.** An agent never asks
   a maintainer for a step of a pull request (approve it, merge it, re-run
   its checks, mark it ready), for a flow label (`autopilot:continue`,
   `needs-human`, `autopilot:*`) or for a decision already taken (an issue
   already accepted, an answer already given): the engine takes those
   steps, or asks the person whose step it is on the item's board. When
   the flow stalls, report it as a gap of the engine, in one issue in
   DiluxOne/.github with the full URL of the stalled item, never as a
   manual step for a person.
12. **A DiluxOne plugin's development build** (`X.Y.Z-dev.N`, on its
   Releases under the tag `dev`) is tried on DiluxOne's own sites first,
   and nothing is published without the maintainer's OK: how, in
   [DiluxOne/.github, `docs/plugin-releases.md`](https://github.com/DiluxOne/.github/blob/main/docs/plugin-releases.md#development-builds-and-how-diluxones-own-sites-use-them).
<!-- dx:org:end -->

Permanent rules of this repository. Every new instruction from Dilo about how the system works is added here in the same change that implements it. The full specification is in `docs/SPEC.md`.

## Context

DiloFM (formerly DiluxOne FM; the repository, the units and the identifiers keep the old name) is a 24/7 YouTube live stream of a Mar de Ajó beach scene drawn with code, with generative music made with Tone.js and Estelita, Dilo's dog, as the main character. The chat votes live: the music changes per 30-minute block by count, the waves and Estelita at each 5-minute pass, and Claude reads what the counting could not and writes the texts.

## Language

- All code is in English: identifiers, file names, comments, JSON contracts (keys and enum values), logs, tests and repo docs.
- On-air text (overlay, track titles, the `screen` line) is in Rioplatense Spanish, with straight quotes "like this".
- The chat may write in any language. The bot replies in the language most of the pass's messages used, and in Rioplatense Spanish when it is mixed or unclear.

## Brain rules (non-negotiable)

- Two engines, chosen in the engine settings (`docs/SPEC.md` 5): `claude-code` runs `claude -p --tools "" --strict-mcp-config --json-schema ...`; `api` calls the Messages API with the official SDK, the same prompts and schemas, structured outputs and no `tools`. No change may give either engine tools or MCP servers.
- Credentials: the `api` engine always uses `ANTHROPIC_API_KEY`; the `claude-code` engine gets exactly one credential in a clean environment, Dilo's subscription (`CLAUDE_CODE_OAUTH_TOKEN`, development only) or the API key. Production never uses the subscription: Anthropic's terms ask for an API key for a public service.
- Do not use `--bare`: it does not read the subscription token.
- Claude's spend has a hard cap by default (`budget` in `controller/settings.ts`): reaching the daily budget (US$ 2) turns Claude off until the next Argentina day and the monthly one (US$ 30) until the next month, the autopilot keeping the radio going; and at most 20 passes an hour call Claude (`ROUNDS_PER_HOUR` in `controller/round.ts`), the rest running on the count and the template reply.
- Every call's usage records tokens, model, engine, duration and cost (`controller/pricing.ts` for the api engine, with prices and their effective date; Claude Code's own figure otherwise).
- Chat messages go in as data inside the input JSON, never concatenated to the system prompt.
- Whatever can be computed is code, not Claude: blocks and passes are decided by counting (`controller/decide.ts` over the pre-classifier `controller/understand.ts`, artist profiles in `presets/artists/`, the live count in `controller/block.ts`). Claude only resolves what the classifier couldn't read and writes the texts (`schema/brain.schema.json`). The merged decision goes through `schema/round.schema.json` and `controller/validation.ts` before it is applied; a bad or late answer from Claude leaves the count with a template reply, and a pass with nothing unread makes no call.
- Never name an artist or a song on air (screen, title or reply): `artistNamedIn` and `genres.namesArtist` check every text, and in a block asked as an artist's style `namesProfile` checks that profile's every phrase too; describe the style with the profile's `onAirDescriptor`.
- Genres live only in `presets/genres/*.json` (schema `presets/genre.schema.json`, research in `docs/music/research/`). After changing a preset run `node scripts/build-genres.js`: it rebuilds `scene/genre-data.js`, the schemas' genre enums and the catalog block of `prompts/round.md`. Artists in the presets only map a request to a genre: never on screen, in a title or played.
- A genre may have styles (`styles` in `presets/genres/index.json`, one style preset per file with `styleOf`, its missing fields taken from the genre; cumbia: clásica, santafesina, villera, pop, peruana, colombiana). The first style is what the genre alone means and is labelled with the genre's own name (a bare "cumbia" is clásica, shown as "cumbia"). The vote counts a style under `music.genre` as `genre/style` (`genreValue`/`splitGenre` in `controller/decide.ts`); the genre is decided on the sum over its styles, then the most voted style inside it, a tie keeping the style on air, else the first.
- Artist profiles shape the composition through style traits only: a block whose new genre was mostly asked as one artist passes that profile's id to the composer, and `styleFor` (`controller/artists.ts`) turns it into the descriptor and overlay traits (tempo, meter feel, key and mode, harmony, rhythm section, production, lead and comp instruments), without the name, aliases or song keywords. The composer writes an original piece from them, never quoting a melody, riff, hook or lyric; `scene/sheet.js` keeps Claude's sheet and the generator's inside its tempo and instruments.
- The composer (`controller/composer.ts`, `prompts/track.md`) runs through the same engine, flags and environment as the round brain. Its sheets go through `schema/track.schema.json` and `scene/sheet.js` `validate`; when it fails, the procedural generator writes the sheet. The engine always plays composed music from a sheet.
- The library (#485, `controller/library.ts`, `docs/SPEC.md` 4.2): recorded instrumental tracks are ACE-Step output generated offline, kept in `FM_DATA_DIR/library/` (`data/dev/library/` in development) and described by `library.json` (`schema/library.schema.json`), never in the repository. `npm run library:import -- <folder>` adds them as pending and refuses a prompt that names an artist (`artistNamedIn`); prompts never name an artist. Only approved tracks go on air (Administración > Sala de escucha > Temas nuevos, audited `library.approve|discard|pending|rate`; #493: every track with a filter by status, and bulk actions through one `POST /api/library/batch`, all or nothing, each changed track audited as its own entry): a block whose bucket has `library.minApproved` approved tracks plays them and makes no composer call, else it composes as before. The scene gets a track only by its manifest id from the controller (`GET /library/<id>`, 127.0.0.1, approved ids only), and its on-air title is the catalog's template, never the file name or the prompt, followed by the track's own name when it has one (#501: "Pop tranqui · Brisa en la rambla"). A track's `name` (1 to 40 characters, unique folded, passing `trackNameProblem`: `screenTextProblem`, `artistNamedIn` and `namesSong`) is set once and kept with its manifest entry: `npm run library:import` names what it adds and `npm run library:name` what has none, in one Claude call (`controller/library-names.ts`) through the round's engine with no tools, recorded in `calls` as kind `naming`, never sending the ACE-Step prompt; an admin edits it in Sala de escucha, audited `library.rename`.

## Video rules

- The video never depends on the brain. If the brain fails, the autopilot takes over and the radio keeps playing.
- Fixed output: 1280×720, 30 fps, H.264 3000 kbps, keyframe every 2 s, AAC 128 kbps. No 1080p without an explicit request.
- The mouse pointer never shows on air: `infra/stream.sh` grabs with x11grab `-draw_mouse 0`, the scene sets `cursor: none` outside dev mode (`on-air` on its `<html>`), and `infra/verify.sh pointer` checks fm-stream's live command line (or its `stream.sh` while it is stopped), never printing it.
- No OBS on the VM: Chromium on Xvfb + PulseAudio + ffmpeg.
- The kiosk runs without `PULSE_LATENCY_MSEC` (`infra/systemd/fm-browser.service`, #428): Chromium sets its own output buffer, so #414's 120 ms did nothing. A loaded machine went silent because the music graph cost the browser's audio thread real time; the Audio quality setting and the rebuild of the audio context answer that (`infra/README.md`).
- The on-air watchdog climbs a ladder (`controller/music-health.ts`, #414): when the air stays silent while the page plays, the restarts go `browser`, then `audio` (PulseAudio, the browser and the stream), then `stack` (the display, PulseAudio, the browser and the stream; never `fm-scene`, whose restart would restart `fm-round` and lose the ladder), never the same step twice below the top, one every 15 minutes, each recorded in `music_onair_restart`'s `step`; the air audible again for 15 minutes without a break starts it over. Each step is its own root path unit and oneshot running one fixed command (`infra/systemd/fm-<step>-restart.*`), never a root process that reads what the controller wrote.
- The home target (WSL2 Ubuntu on Dilo's PC, `infra/provision.sh --home` and `infra/verify.sh home`, `infra/README.md`) is a trial of the same stack and the same production rules: the same units, API key only, `127.0.0.1` only, the admin through the emergency door. It starts with zero infra rates (`FM_TARGET=home`, a drop-in from `provision.sh --home`; a saved file holding exactly the VM's default rates is reset to 0, a figure an admin entered stays). It skips only what WSL2 cannot do (the AppArmor profile); the VM stays the reference, and its scripts behave as before without `--home`.
- Nothing in `scene/` depends on the internet: fonts, libraries and assets live in the repo.
- Samples only from CC0 or public-domain sources, built with `scripts/build-samples.js` into `scene/samples/` with their sources in `scene/samples/LICENSES.md` and every file in `scene/samples/INVENTORY.json` (license, author, pinned source URL, checksums; `tests/samples.test.js` enforces it): a GitHub library pinned to a commit, or a Freesound sound marked CC0 on its page, pinned by its id and the preview's sha256. Keep the folder small (mono OGG, few notes and layers): 25 MB at most, which `tests/samples.test.js` checks. They load in the background: a synth plays until they are ready; once an instrument's samples are loaded, its synth is never built.
- The composed music keeps its tone shaping: a −6 dB high shelf at 4.5 kHz and a 10 kHz low-pass on the music bus; nothing harsh above 5 kHz. Library tracks are mastered: they go to the master without it, at the manifest's `gainDb` (their loudness measured on import and brought to −16 LUFS at playback, the file untouched).
- The music's cost to the browser's audio thread is the Audio quality setting (#428, Administración > Claude > Calidad de audio, `settings.json` `audio`, `controller/audio-quality.ts` over `scene/music-timing.js`): the music context's sample rate (24, 32, 44.1 or 48 kHz), the room's convolver (2.4 s or 1.2 s), the amps' oversampling (`4x`, `2x`, none), the master's wave shapers (2048 or 1024 points), the plucked strings' stand-ins (Tone's comb filter or native synths) and a polyphony cap (6 to 16). The defaults are the sound as it always was (44.1 kHz, 2.4 s, `4x`, 2048, comb, 16): the sound never goes down unless an admin chooses it. It applies live (the controller sends `audio` to every scene, which rebuilds its music on a new audio context), and the tone shaping holds at every rate (`tests/music-tone-shaping.test.js`). The kiosk measures its render load at its quality (`scene/load-probe.js`, a short offline render of what plays in a hidden frame of its own) and reports it in `music_state` as `load`; Administración shows it next to the setting. `tests/music-render-cost.test.cjs` holds every preset under 35% of real time at the lightest profile and reports the defaults, and `tests/music-render-load.test.cjs`, while one busy child process per core loads the machine, renders 8 s of the heaviest and a fixed calibration render that never uses the radio's graph (raw Web Audio nodes on the same engine, built from a node inventory frozen in `tests/helpers/render-inventory.js`: the kinds of node, their counts and the automation of one preset's seeded demo render, `INVENTORY_PRESET`, the one that builds the most, chosen without timing and regenerated with `node scripts/render-inventory.mjs` after a change to the graph or the engine, which the tests check, so it moves with each CPU family the way the graph does, #475, #524) interleaved on its own CPU time (`process.cpuUsage`), the least of 3 each in one loaded session, and holds the real one under 70% of the calibration's time and under 50% of real time, and a graph twice as costly fails it by costing at least 1.6 times the real graph in the same session (`loadedVerdict`, `tests/helpers/render-gate.js`, #524); `npm test` runs both after the parallel unit run, one file at a time, so nothing inflates their measure and their load slows no other file, and their renders stay short (480 s of audio in all at most) so the `test` job keeps its length (#453, `tests/suite-isolation.test.mts`, `tests/music-render-load.test.cjs`).
- Every music watchdog rebuilds the audio context first (#428): a context whose clock lags real time or stops while it says "running" is `behind` (`scene/music-timing.js` `behindMeter`, reported with `clockRatio`); the page's ladder rebuilds it first when behind and after the replay when silent (`scene/music.js` `rebuild`: every node disposed, the old context closed, the room built on a new one), and the controller sends `music_rebuild` to the kiosk alone when the air is silent or the page behind while it plays, at most one every 2 minutes. The browser restart and the on-air ladder come only when the air is still silent `REBUILD_GRACE_MS` (45 s) after it.

## Scene rules

- Estelita is drawn from the character sheet in `docs/SPEC.md`: black, big upright ears, narrow white chest stripe with a small cross, white toes on all four paws, grey muzzle, tongue out, sighthound body.
- The fetch ball (`scene/ball.js`) is always on an anchor: Estelita's mouth point while she carries it, the person's hand at the throw and the pickup, and a ballistic arc with a shadow in between. Never a floating ball.
- All text coming from the chat or the brain is painted with `textContent`, never `innerHTML`.
- Parameter changes are interpolated; there are never abrupt jumps.
- The beach log (#332) is the one scene report besides `music_state` that goes out in every mode: only the beach's own kinds, told from fixed templates (`beachLine` in `scene/activity.js`), a viewer's visit as "Alguien del chat saludó a Estelita" (never a name or a viewer's words), at most one line a second from a timer off the frame loop, a burst summarized per kind. The controller accepts a line only when it is one of its kind's templates (`validateSceneReport`). The site's log and the control center's Actividad feed group lines the same way (`scene/group-log.js`, with a byte-for-byte copy in `site/public/group-log.js`); Actividad passes `visit` as exact, so a dev visit's distinct steps stay separate lines.
- The debug panel only shows with `?panel=1`.
- In the rain Estelita shelters under the umbrella with her ears down and is never wet (no wet fur, no shaking off water); the few people out carry an umbrella or wear a hood.
- The bottom strip rotates configurable messages (`scene/strip-messages.js`, `controller/screen-messages.ts`): the AI disclosure ("Esta música es creada con inteligencia artificial en tiempo real", on by default, about every 5 minutes, never naming the AI vendor), the help tips, the nap note and custom ones, and the radio's activity (#443): what plays ("Suena: cumbia tranqui", built from the music on air), the vote ("Votación: cumbia 4 · reggae 2 · cierra en 3:12", labels and counts only, built from the live count), how to take part (editable texts), the greeting bubbles, the visit lines and the reply line ("La radio le respondió al chat", from the fieldless `chat_replied` the round runner sends only after a reply really went out; never the reply's text). Administración > Mensajes en pantalla edits them (on/off, text where a kind has one, how often, how long; a greeting bubble stays at least 8 s); they live in `settings.json`, go through the settings route (guard and audit), pass the same text checks as the screen line (no links, artists or promotion) and reach the scene live over the WebSocket.
- The sky, the time of day and the precipitation are always the real ones in Mar de Ajó (Argentina time). The chat cannot change them: the controller forces `time_of_day: "auto"` and clamps the waves to the weather (`scene/weather-model.js`), and the bot answers such requests with humor that it is real time. Only the dev center simulates weather and time.
- The overlay is quiet: only the logo with "Radio con IA" under it and one subtle "En vivo · Mar de Ajó · time" pill stay on screen. The pill sits small (22 px text) at the top right, against the frame's top edge (at most 20 px from it); the logo sits at the top left, the same distance from the top as the pill, and the top left shows nothing else (#435). The pill never covers the moon or the sun: it fades out while it would (`skyDiscs` in `scene/frame-math.js`, #430). The weather is one fixed, smaller and fainter line right under the pill, right-aligned with it, "20 °C · parcialmente nublado · Clima: Open-Meteo.com" with its Open-Meteo attribution in the same line, built from the current reading and shown only while there is one (no gap without it), never on a timer; it fades out and back in together with the pill while either would cover the moon or the sun (#437). The AI disclosure ("Radio con IA" on screen, the bot named "DiloFM (IA)" in the chat, the channel description) and the CC BY attribution are required (Anthropic's usage policy, YouTube): never remove them. The bottom always carries the radio's activity (#443): the strip at the bottom left never goes empty while an activity kind is on (an idle cycle of what plays, the vote and how to take part fills it between the moments and the rotating messages), and the greeting bubbles sit at the bottom right (two at once, a summary "N personas saludaron a Estelita" when more than 5 arrive, the latest 3 by name). Nothing of it is in the frame's middle third (rows 240 to 480 at 720, and columns 427 to 853 outside the strip), every line comes from a fixed template or a text that passes `screenTextProblem`, is painted with `textContent`, and fades out while it would cover Estelita or someone next to her. No on-air text is under 18 px at 1280×720, and every size comes from the one type scale (#441: the `--type-…` custom properties in `scene/styles.css`, and `scene/type-scale.js` for the canvas name tags, which `tests/type-scale.test.js` keeps equal); Estelita's snore is a drawing, not text, and the debug panel is not on air.

## Chat rules

- The music runs in blocks (`blocks.blockMinutes`, 30 by default); the block's vote closes `closeMinutes` (5) before its end, when the next block's music is decided by count and its first track is composed, so nothing waits on air. Claude speaks once a pass (`passMinutes`, 5), only if there were valid messages, and is called only for what the classifier could not read since the last pass (`controller/block.ts`).
- The vote is counted in code as messages arrive and the scene shows it live (`scene/vote.js`, counts and labels only, never authors). One vote per viewer per parameter, the latest winning, a viewer being their channel (`voterKey`: YouTube's `authorDetails.channelId`), never their display name; at most 2 changes at a time, `bpm` ±8 per block and `waves` ±0.3 per pass. Waves and Estelita apply at each pass; the music only when the block ends. Wind, like the sky and the rain, is never voted.
- The bot writes at most 1 message per pass and 300 per day (default), only after a pass with valid requests, never nearly the same reply twice within an hour, never a link, a promotion or a call to subscribe, and never a viewer's message quoted verbatim (YouTube spam policy).
- Greetings do not vote: they go to the on-screen greetings queue.
- The YouTube quota's reply reserve counts only the replies still possible before Google's reset (#513, `QuotaBudget.replyReserveUnits` in `controller/youtube.ts`): one a pass at most, so `min(repliesPerDay − replies sent today, passes left)` × 20 units, never the whole daily cap. The stream is used whenever it fits that reserve; when it does not, list polling takes over for 15 minutes and the stream is checked again, never given up until the reset. Inicio's "Lectura del chat" card says how the chat is read (stream, or list every N s and why), counts only.
- The YouTube quota has three shares (#513, Administración > Chat, `settings.json` `youtube`, applied live and audited; `docs/SPEC.md` 4.4): a margin nobody spends (1,000 units), the messages' share only the replies spend (3,000), reading every other call (the rest, 6,000). Reading never spends the messages' share or the margin, and the replies never spend reading's: reading at its limit slows and then waits for the reset while the replies go on, and the other way round. A split over 10,000 units or a negative share is refused. Reading paces by how the chat is (`youtube.activeSeconds` 20 with recent messages, `quietSeconds` 90 when quiet, `emptySeconds` 300 with 0 viewers), never faster than `pollingIntervalMillis`, holding that pace while it has units to spare over the rest of the day at the quiet pace; once the stream has been measured (10 minutes open), it reads with whichever of the stream and the list costs less at that pace, on the units the stream really spent while open. Inicio's quota card shows the spend per share.
- The chat read and replied to is the live video's `activeLiveChatId` (`videos.list`), never just the broadcast's `snippet.liveChatId`, which is only the fallback when the video names none or `videos.list` fails at the lookup (`controller/youtube.ts`, issue #395). The cached id is checked against the video's every 3 hours (`chatCheckMs`) and replaced when they differ; live with viewers and nothing received for 2 hours (`silentWarnMs`), it is re-resolved once and a warning with counts only goes to the log and Inicio.
- A broadcast YouTube ends while `fm-stream` still pushes to `YT_STREAM_KEY` is recreated by `controller/youtube.ts` (issue #412): from the last one's title, description, category, privacy (copied, never changed) and settings, auto-start on and auto-stop off, bound only to the live key's stream (never `YT_TEST_STREAM_KEY`'s), at most one an hour (kept in the cache file), only when the day's quota covers it. When auto-start does not fire it reconnects the stream through the music watchdog's trigger file, never by signalling `fm-stream`. Each creation or refusal is a `high` event with ids only, shown on Inicio; the keys, title and description never reach a log, event or the status.
- Blocks and strikes go by channel (`moderation.blockedChannels`, 30 days like the handles); the older name entries in `blockedAuthors` keep working until removed, and nothing new is added there. An author named like the radio (`impersonatesBot` in `controller/validation.ts`: "DiloFM", the old "DiluxOne", "moderador", "admin", the bot's name, folded) never goes on screen or names a visitor, and the control center marks the bot's chat lines by its channel and prefix, never by name; the old prefix "🤖 DiluxOne FM (IA): " (`LEGACY_BOT_PREFIX` in `controller/chat.ts`) is still recognised on the radio's own lines, never written.
- Music is asked for as a genre (lofi, bossa, cumbia, reggae, electrónica, jazz, rock, pop, cuarteto, chacarera, zamba) plus a vibe (tranqui, arriba, de noche); speed with "más rápido" / "más lento". Keep these words plain and Argentine.
- The music's vote is closed by default (#486, `vote.mode` in the settings, `controller/vote-options.ts`): each vote that opens offers 3 options numbered 1 to 3, chosen in code among the genres the library can play (`eligibleGenres`, the player's own `libraryBucket` check) for the vibe the radio will be playing, the least recently offered first, the genre that will be playing left out with 4 or more eligible; with fewer than 3 eligible, or `vote.mode` `open`, it is the open vote of today. A message counts for an option when it is the number alone ("2", "#3"; read in code, never sent to Claude) or its genre or one of its styles as `understand.ts` reads it; any other genre counts for nothing, Claude's resolutions included. The vibe and the speed keep their words. The scene shows the options with their counts ("1 Cumbia 4 · 2 Rock 2 · 3 Pop 0", labels and counts only) in the vote panel and the strip; after a request outside them or a question about what can be asked, the reply lists them.
- A style word asks for its genre on its own (`STYLE_ALONE` in `controller/understand.ts`) only when it cannot just say where someone is from: "chicha" and "vallenata" anywhere, but "villera", "santafesina", "peruana" or "colombiana" (`STYLE_ORIGIN`) only as the whole message, next to music words or with a wish ("soy peruana" is not a vote).
- The bot never answers message by message: one reply per pass, personal for a few people and a summary for a crowd. Questions about what can be asked always get an answer.
- The brain never sees the raw chat: `controller/audience.ts` sends at most 50 summarized unread messages a pass, so a crowd costs the same as a few viewers.
- Viewer messages reach the screen only in the categories the control center enables (greetings; kind messages and dedications picked by the brain), and only as the author's own words that passed the filter and the screen line's checks (`screenTextProblem`: no link, artist or promotion); an item that fails is dropped alone, never the round. Links are found by `hasLink` (`controller/filter.ts`), spaced and written-out dots included; a false positive goes into its allow list, never a looser pattern.

## Control center

- One app in two modes (`docs/SPEC.md` 4.5): production has only the key controls; development adds the emulation. Production never exposes emulation or scene commands.
- The page has two views that never share a screen: Administración (identical in both modes) and Laboratorio (development only, all the emulation). Administración's menu groups the pages by what an admin tunes (#526): Inicio, Monitor, Al aire, Música, Chat, Claude, Reportes and Datos y retención; a new setting goes on the page of its group, and an old route keeps leading to its control's page (`REDIRECTS` in `simulator/app.js`). Its pages speak plainly to a non-technical admin: no environment variable, command or port outside a collapsed "Detalles técnicos" (`ui.tech`), and "pasada", never "ronda" (`tests/admin-menu.test.js` scans every page). Administración pages use one page scroll, no nested scroll boxes; tables wrap between words, paginate and keep a sticky header, and below 1200px each row stacks with its column names. Credentials are shown as present or missing, never their value. Production pays Claude by API only; the subscription is for development.
- Production is the default. The mode comes only from `FM_MODE` through `controller/mode.ts`: anything but exactly `development` is production. Emulation must be opted into (`npm run dev`), each entry point refuses the other mode, and the scene trusts only the controller's `hello`, never how it is embedded.
- Administración > Transmisión > Monitor shows what goes on air, never its own copy of the scene (#392): the JPEG `fm-stream`'s ffmpeg writes every 2 s of what it encodes (`FM_ONAIR_FRAME`, `/run/diluxone/onair/frame.jpg`, `infra/stream.sh`), served only by `GET /api/monitor/frame` and `/api/monitor/frame-status` behind the admin guard (`controller/onair-frame.ts`, one configured file, never a path from the request). A frame older than 30 s, or none, is "Sin señal", never live. The scene copy stays only as the collapsed "Vista local, no es lo que sale al aire", loaded while open.
- Administración > Sala de escucha lists every track that played (`tracks` in the records, no YouTube user data: the vote only as counts per catalog value) and lets an admin rate it 1 to 5 (audited as `track.rate`); the composer and the procedural generator learn from the ratings of the asked genre and vibe. It plays a track in the control page itself, with the scene's own music engine served read-only from a fixed allow-list (`SCENE_FILES` in `controller/control-server.ts`, never a folder) and started only by a click; it never plays through the live scene or touches the stream. Its Demos section plays a 30-second generated sheet of each cumbia style, cuarteto, chacarera and zamba the same way, in the page only, and lets an admin rate each demo 1 to 5 (`demo_ratings`, audited as `demo.rate`); the composer never reads those ratings.
- Claude can be switched off by hand, by schedule or by a temporary exception, to save the subscription. Off means no `claude -p` calls at all; the scene runs on its own without the "siesta" note, which is only for failures.
- The control center's pages share one live stream (`simulator/live-events.js`, #457): every script listens through `FMLiveEvents.source()`, never its own `EventSource`, so open pages never take the connections the browser allows to the host. The Sala de escucha never waits forever: its loads give up at 15 s with the reason on the row and "Reintentar".
- Settings live in a JSON file outside the repo, are validated on every change and apply live, without a restart. A new stream keeps them. In development the engine chosen by hand (engine, billing, models) is kept there too (`engine`); production ignores it and stays fixed by the environment.
- The daily summary keeps only counts and normalized request labels (passes, audience, filters, requests, minutes per genre and vibe, Claude on/off/autopilot, visits, what went on screen, tokens): never message text, never authors' names. A test checks the written file.
- In development every control gives visible feedback (what it does, a busy state, the scene's activity), and Estelita's state or the music chosen by hand hold until "Automático".
- A scene that reconnects in development gets every held override back right after its `hello` (#465, `controller/dev-overrides.ts`): the forced clock, the forced weather, the music "a mano", the pinned Estelita state, the life density and the mute, in that order, each until it is set back to real; one-shot commands are never replayed, and production never sends one.
- The control server listens on `127.0.0.1` only; remote access goes through one identity source chosen by `FM_ADMIN_IDENTITY`, never both: Cloudflare Tunnel + Access on the VM (the default), or `tailscale serve` on the home target, whose `Tailscale-User-Login` the guard trusts only from a loopback peer with no Cloudflare header and only for a login in `FM_TS_ALLOWED_LOGINS`. On the home target the scene and its socket are served tailnet-only too, so Monitor can show the scene (`FM_SCENE_PUBLIC_ORIGIN`, `FM_SCENE_PUBLIC_WS`, a bare `wss://` origin; `infra/verify.sh tailscale` checks all three ports). Tailscale Funnel is never enabled, on any of them.

## Security

- The public feed to radio.pablodiloreto.com (`controller/public-feed.ts`, #331) carries only what `schema/public-feed.schema.json` allows: counts, catalog values, latency, tokens and cost, and the beach log's lines (#332), each one of the template lines `scene/activity.js` can tell (an enum written by `scripts/build-beach-log.js`, run after changing a template or a genre), with closed objects and no free-text field; never chat text, an author's name, handle or channel id, the bot's reply, what Claude received or a security excerpt. It is fire-and-forget (bounded queue, backoff up to 60 s): the radio never waits on the site, and no Claude call is made for it. The site (`site/`) only shows; it has no control and no route to the control center.
- The public page (`site/public/`) reads as a section of pablodiloreto.com (#477): the blog's fonts and palettes, a light/dark switch (`site/public/theme.js`, the system's choice until the visitor picks one, kept in localStorage), above the fold the one sentence, the video and the 4 live numbers, and below them the sections in five blog-like text tabs ("Cómo funciona", "La playa", "Música" with the vote and the block and track, "La IA" with the passes, the spend vs. caps and the attacks blocked, "Hoy" with the daily totals; `site/public/tabs.js`, an underline on the active one, an old `#vote`-style link opening the tab that holds it), never a grid of cards; the tab row wraps to a second line on a narrow screen, and nothing scrolls sideways from 360 to 1920 px.
- Development may push the same feed to a local site (`npm run dev:site`, `scripts/dev-site.mjs`, on `127.0.0.1` with its token in `data/dev/site`, mode 600), only when `FM_SITE_INGEST_URL` is set (`controller/dev-feed.ts`, #444); production never reads that token file.
- Records (SQLite, `controller/storage.ts`) never keep YouTube user data (chat text, authors, the bot's reply, what Claude received), except security events: the author's handle and channel id and an excerpt of at most 200 characters of the offending text, kept 30 days at most (YouTube API data rules). Any module records security events through `recordSecurityEvent` (`controller/store/events.ts`).
- The services' logs (stdout, journald on the VM) never carry chat text, authors or the bot's reply: only counts, kinds and reasons. journald keeps 30 days and 1G at most (`infra/provision.sh`).
- Internal ports only on `127.0.0.1`. SSH restricted to Dilo's IP.
- The control center goes through the admin guard (`controller/admin-guard.ts`) first, always: in production a valid Cloudflare Access JWT on every request on the VM, or an allowed Tailscale login from `tailscale serve` on the home target, and in both modes security headers, size and rate limits, CSRF checks and the audit of every change with who made it. No route may skip it; the production control server refuses to start without it, or with a bad identity configuration (an unknown source, Tailscale with no login allowed, or both sources at once).
- The emergency door opens only with `FM_ALLOW_LOCAL_UNTIL` (an ISO time at most 4 hours ahead; never the old `FM_ALLOW_LOCAL=1`), closes by itself at that time, records a `high` `local_door_open` event at start and shows on Inicio. In development the guard answers only to `Host` `127.0.0.1:<port>` or `localhost:<port>` (421 otherwise), and the scene's WebSocket refuses a browser `Origin` that is not the scene's or the control center's own.
- Secrets only in `/etc/diluxone/secrets.env` (mode 600). Never in the repo or in logs.
- One data volume (#504): everything the radio keeps across hosts lives under `FM_DATA_DIR` and nowhere else, its path built only through `controller/paths.ts` (no module names `/var/lib/diluxone`); the files of the running machine (the watchdog's trigger files, the on-air frame) live under `FM_RUN_DIR` (`/run/diluxone`), never on the volume; secrets are never on the volume or in an archive. The controller refuses to start on a data folder that is missing, read-only or fails the SQLite probe (`controller/data-dir.ts`), and `npm run data:export` / `data:import` move the volume (`controller/data-archive.ts`, `infra/README.md`, "Moving DiloFM to another host").
- The `diluxone` service user has no sudo.

## Way of working

- Small, iterative deliveries, in the order of `docs/SPEC.md` section 9.
- Each iteration closes with its acceptance criteria verified.
- Test first: logic that can be tested (validation, filter, autopilot, passes and blocks) gets its test before the code.
- `infra/` scripts are idempotent.
- One CI lane (#547, `.github/workflows/ci.yml`): one `ci` run of this repository at a time, from a pull request, the merge queue or main, in one concurrency group with `queue: max`; the others wait their turn and are never cancelled for waiting (no `cancel-in-progress`), and a run whose commit is no longer the tip of what it tests is told so by the `current` job and runs no suite. A merge group waiting in the lane counts against the `main` ruleset's merge queue status check timeout, raised to 360 minutes for it. `tests/ci-workflow.test.mts` holds it.
- E2E for every flow (#459): every user-facing change carries the E2E that drives it in a real browser (Playwright, `e2e/`), with its flow listed in `e2e/flows.json` (a route or control of the control center, an overlay element of the scene, a tab, live number, button or live panel of the public site); a jsdom test alone does not count for UI, and the review checks it. `tests/e2e-flows.test.mts` reads the flows from the sources and fails on one with no entry; `e2e/flows-missing.json` only shrinks: remove a flow once its E2E exists, never add one.
- Coverage gate: CI's `coverage` job merges the unit and E2E coverage over all source (`npm run coverage` locally, config in `coverage.config.json`) and fails the PR when the total drops under the target (lines 90%, branches 87%; `enforce: true`, no per-file thresholds). Add tests with the code; raise the target as coverage grows, never lower it to get a PR through.
