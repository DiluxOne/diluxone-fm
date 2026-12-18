# Administración review · December 2026

Dilo tunes the radio live, by watching the stream and the chat, and wants as much as possible to be a setting in Administración rather than a code change (#521). This review has two parts: what is still hard-coded in `controller/`, `scene/` and `simulator/` that an admin would want to change, and how Administración reads and works today for a non-technical admin, page by page, at 1366 and 390 px. It records findings and proposals only: it opens no issue and changes no code. Dilo picks from the list at the end.

## How it was done

- **Read at.** The code was read at commit `79955d7` (`main` on 2026-12-18). Every `file:line` below points into that commit: later changes move lines, and the document is not kept in step with them.
- **Screenshots.** `UX_REVIEW=1 npx playwright test e2e/ux-review.spec.ts -g "production.*(laptop|phone)"`, the evidence pass of the October review (`docs/ux/review-2026-10.md`), run as is: production mode (`npm run control` on the emulated YouTube), a few chat messages and one round, then a full-page screenshot of every page at 1366×768 and 390×844. Each page's two screenshots are in `admin-review-2026-12/<page>-1366.png` and `<page>-390.png`, named by the menu link's `data-page`. The evidence pass clicks every button of a page, so a toast from one page can show in the next page's screenshot ("Moderación guardada" over Pedidos sin cubrir, "Presupuesto guardado" over Configuración): that is the pass, not a finding.
- **Evidence.** The pass's JSON (Tab order, focus visibility, live regions, what each click announced) fed the findings and is not committed.
- **What the emulation does not show.** The stream's frame (Monitor says it exists only on the VM or at home), the scene's audio load, recorded library tracks: those parts of the pages were judged from their code and their empty states.
- **Severity**, adapted from the October review to settings and wording: *high*: someone cannot do a task, or the admin is misled about what goes on air. *medium*: a task works but is hard, confusing or silent, or a setting is hard to find. *low*: wording, consistency, or a minor gap with a workaround.

## Hard-coded values that could be settings

What is already a setting is left out: Claude on, off, its schedule and exceptions; `rounds.repliesPerDay`; `blocks` (block, pass and close minutes); the on-screen categories; the moderation lists; retention; the "lo entendió mal" review; `budget`; `music` (creativity, motif repetition, complexity, model, repertoire); `audio` (Calidad de audio); `library` (`minApproved`, `repeatHours`, `crossfadeSeconds`); `vote.mode`; the infra rates; and every strip message's on/off, text, `everySec` and `showSec` (Mensajes en pantalla). The strip's built-in timings in `scene/ticker.js` are overwritten by those settings and are not listed.

"Would an admin change it": *yes* when Dilo would plausibly tune it while watching the stream, *maybe* when it is a tuning knob for rare cases, *no* when it is internal (kept in the table so nobody asks again). Every text proposed as editable goes through `screenTextProblem` and the link, artist and promotion checks, like the strip's texts today.

### Hard-coded

| Where | Constant | Today's value | Would an admin change it | Proposal (page · control · range · default) |
| --- | --- | --- | --- | --- |
| **Music and blocks** | | | | |
| `controller/music-settings.ts:53` | `trackMinutes` | `5` | yes | Claude › Música · "Duración de cada tema (min)" · 2–12 · 5 |
| `controller/music-settings.ts:52` | `surprises` | `0.35` | yes | Claude › Música · slider "Sorpresas" next to Creatividad · 0–100 % · 35 % |
| `controller/music-settings.ts:57` | `maxCompositionsPerHour` | `20` | yes | Claude › Música · "Composiciones por hora, como máximo" · 0–60 · 20 |
| `controller/music-settings.ts:56` | `composerTimeoutSeconds` | `60` | maybe | Claude › Música · "Esperar al compositor (s)" · 10–180 · 60 |
| `controller/music-settings.ts:58` | `claudeOnlyWithChat` | `true` | yes | Claude › Música · switch "Componer con Claude solo si hay chat" · on |
| `controller/music-settings.ts:59` | `chatWindowMinutes` | `15` | yes | Claude › Música · "Chat activo: mensajes en los últimos (min)" · 1–120 · 15 |
| `controller/decide.ts:21` | `HOLD_MINUTES` | `3` | maybe | Claude › Bloques y pasadas · "Un cambio dura al aire al menos (min)" · 0–15 · 3 |
| `controller/decide.ts:22` | `HOLD_SHARE` | `0.6` | maybe | Claude › Bloques y pasadas · "Mayoría para cambiar antes (%)" · 50–90 · 60 |
| `controller/decide.ts:23` | `HOLD_RATIO` | `2` | no | Stays in code |
| `controller/decide.ts:18` | `CLEAR_CONFIDENCE` | `0.8` | maybe | Claude › Prendido o apagado · "Cuánto tiene que estar seguro el clasificador" · 50–95 % · 80 % (lower: fewer calls to Claude) |
| `controller/round.ts:47` | `BRAIN_TIMEOUT_MS` | `20_000` | maybe | Claude › Prendido o apagado · "Esperar a Claude por pasada (s)" · 10–60 · 20 |
| `controller/autopilot.ts:7` | `FAILURES_TO_AUTOPILOT` | `3` | maybe | Claude › Prendido o apagado · "Fallos seguidos antes del autopiloto" · 1–10 · 3 |
| `scene/autopilot.js:11` | `MUSIC` (autopilot genre and vibe by hour) | `bossa/lofi 6–12, cumbia/reggae 12–18.5, …` | yes | A new "Piloto automático" section in Claude · a table of hour slots with a genre and a vibe from the catalog · today's slots |
| `scene/autopilot.js:17` | `WAVES` by time of day | `dawn 0.35, day 0.55, dusk 0.45, night 0.3` | maybe | Claude › Piloto automático · one slider per time of day · 0–1 · today's values, still clamped to the weather |
| `scene/music.js:478` | `LOUDNESS_TARGET` | `-25` | maybe | Claude › Calidad de audio · "Volumen de la música compuesta (dB)" · −30 to −20 · −25 |
| `scene/sfx.js:23` | `MASTER_DB` (barks and thunder) | `-13` | maybe | Claude › Calidad de audio · "Volumen de los efectos (dB)" · −30 to −6 · −13 |
| `scene/music.js:1227` | `RAMP_SECONDS` | `4` | no | Stays in code: parameter changes are interpolated (AGENTS.md) |
| `scene/main.js:11` | `PALETTE_FADE_MS` | `12000` | no | Stays in code |
| `controller/composer.ts:52` | `REPERTOIRE_TRIED` | `5` | no | Stays in code |
| **Vote** | | | | |
| `controller/vote-options.ts:9` | `OPTIONS_COUNT` | `3` | maybe | Claude › Bloques y pasadas · "Opciones de la votación cerrada" · 2–4 · 3 (the number parser, the schema and the scene's panel follow it) |
| `controller/block.ts:19` | `VALUES_SHOWN` | `5` | maybe | En pantalla › Votación · "Valores por fila del panel" · 3–5 · 5 |
| `scene/vote.js:8` | `FIELD_LABELS` | `"Música", "Onda", "Ritmo", "Olas", "Estelita"` | maybe | En pantalla › Votación · the panel's labels, editable · 1–20 characters · today's |
| `controller/block.ts:178` | `ON_AIR_ESTELITA` labels | `"sentada", "mirando el mar", …` | maybe | En pantalla › Votación · the labels of Estelita's states, editable · 1–20 characters · today's |
| `controller/block.ts:18` | `VOTE_THROTTLE_MS` | `1000` | no | Stays in code |
| `controller/round.ts:50` | `OFFERED_KEPT` | `24` | no | Stays in code |
| **Chat replies** | | | | |
| `controller/decide.ts:339` | `WHAT_TO_ASK` | `"Podés pedir música (rock, cumbia…)…"` | yes | A new "Respuestas del bot" page (or a section of Moderación) · editable text · 1–200 characters · today's |
| `controller/decide.ts:351` | `WHAT_ELSE` | `"También podés pedir que Estelita corra…"` | yes | Respuestas del bot · editable text · 1–200 characters · today's |
| `controller/decide.ts:359` | win reply and its crowd cut-off | `"¡Ganó … con N votos!"` above `30` voters, else `"¡Va …!"` | yes | Respuestas del bot · two templates with `{cambios}` and `{votos}` · "Público grande desde" 5–200 · 30 |
| `controller/decide.ts:361` | held reply | `"… sigue un rato más; si siguen pidiendo …"` | maybe | Respuestas del bot · template with `{pedido}` · today's |
| `controller/decide.ts:364` | tie reply | `"Empate entre {a} y {b}: …"` | maybe | Respuestas del bot · template with `{a}` and `{b}` · today's |
| `controller/decide.ts:366` | real time and weather reply | `"Acá el cielo y la hora son los de verdad…"` | yes | Respuestas del bot · editable text (the rule stays: only the wording changes) · today's |
| `controller/decide.ts:367` | rain shelter reply | `"Con esta lluvia Estelita no sale…"` | yes | Respuestas del bot · editable text · today's |
| `controller/decide.ts:368` | crowd visit reply | `"¡Son un montón! Estelita los saluda…"` | yes | Respuestas del bot · editable text · today's |
| `controller/decide.ts:369` | named visit reply | `"¡{nombres} pasa(n) a saludar a Estelita!"` | maybe | Respuestas del bot · template with `{nombres}` · today's |
| `controller/decide.ts:344` | options line | `"Para la próxima: escribí …"` | maybe | Respuestas del bot · template with `{opciones}` · today's |
| `controller/audience.ts:8` | `BRAIN_ITEMS_MAX` | `50` | maybe | Claude › Consumo · "Mensajes que lee Claude por pasada" · 10–50 · 50 (never above 50, AGENTS.md) |
| `controller/audience.ts:9` | `QUESTIONS_MAX` | `15` | no | Stays in code |
| `controller/round.ts:43` | `STRIKES_TO_BLOCK` | `3` | yes | Moderación › Advertencias · "Advertencias para bloquear el canal, en un día" · 1–10 · 3 |
| `controller/settings.ts:102` | `BLOCK_DAYS` | `30` | maybe | Moderación › Canales bloqueados · "Días de bloqueo" · 1–30 · 30 (never above 30, YouTube data rules) |
| `controller/youtube.ts:286` | `silentWarnMs` | `2 * 3600_000` | yes | Inicio › Chat de YouTube · "Avisar si el chat calla (h)" · 0.5–12 · 2 |
| `controller/youtube.ts:285` | `chatCheckMs` | `3 * 3600_000` | maybe | Configuración › YouTube · "Revisar el chat del video cada (h)" · 1–12 · 3 |
| `controller/youtube.ts:291` | `recoverAfterMs` | `6 * 60_000` | maybe | Configuración › YouTube · "Recrear la transmisión terminada después de (min)" · 3–30 · 6 |
| `controller/youtube.ts:280` | `idlePollMs` | `60_000` | no | Stays in code: YouTube quota |
| `controller/youtube.ts:294` | `recreateMinIntervalMs` | `3600_000` | no | Stays in code: at most one new broadcast an hour (AGENTS.md) |
| **Estelita and the beach** | | | | |
| `scene/autopilot.js:26` | `BLOCK_SECONDS` (Estelita's routine step) | `150` | yes | En pantalla › Estelita · "Cambia de actividad cada (s)" · 60–600 · 150 |
| `scene/autopilot.js:20` | `ROUTINE` by time of day | `day: watching_sea, trotting, chasing_foam, …` | maybe | En pantalla › Estelita · an ordered list of states per time of day · today's |
| `scene/life.js:221` | life `density` (a Laboratorio override only) | `1` | yes | En pantalla › Vida en la playa · slider "Cuánta gente y animales" · 0–2 · 1 |
| `scene/life.js:48` | `RATES` (seconds between people, dogs and birds) | `day person [22, 65], …` | maybe | Covered by the density slider above, never the raw ranges |
| `scene/life.js:54` | `CAPS` | `person: 2, dog: 1, gulls: 1, sanderlings: 1` | maybe | En pantalla › Vida en la playa · "Personas a la vez" · 0–4 · 2 |
| `scene/life.js:58` | `FRIEND_MINUTES` | `dawn [12, 25], day [6, 14], dusk [10, 20], night null` | yes | En pantalla › Vida en la playa · "Un amigo viene a jugar cada (min)" per time of day · 3–60 · today's, never at night |
| `controller/interactions.ts:15` | `GAP_MS` between visits | `30_000` | maybe | En pantalla › Visitas · "Pausa entre visitas (s)" · 15–120 · 30 |
| `controller/interactions.ts:20` | `CROWD_FROM` | `7` | maybe | En pantalla › Visitas · "Saludo a la multitud desde (personas)" · 4–20 · 7 |
| `controller/interactions.ts:16` | `POOL_MAX` | `12` | no | Stays in code |
| `scene/estelita.js:132` | `SNIFF_MS` | `3200` | no | Stays in code |
| **Overlay and strip** | | | | |
| `scene/ticker.js:189` | the greeting bubbles' calls to action | `"Mandá tus saludos y salen en pantalla", …` | yes | Mensajes en pantalla · a new kind "Invitaciones a saludar" · texts, one per line, up to 90 characters · today's |
| `scene/ticker.js:207` | `ctaEveryMs` | `300_000` | yes | Mensajes en pantalla › Invitaciones a saludar · "Cada cuánto aparece" · 1–60 min · 5 min |
| `scene/ticker.js:206` | `ctaFirstMs` | `90_000` | maybe | Mensajes en pantalla › Invitaciones a saludar · "La primera, a los (s)" · 0–600 · 90 |
| `scene/ticker.js:208` | `ctaQuietMs` | `150_000` | maybe | Mensajes en pantalla › Invitaciones a saludar · "Solo si nadie saludó en (s)" · 30–900 · 150 |
| `scene/ticker.js:209` | `ctaMs` | `8000` | maybe | Mensajes en pantalla › Invitaciones a saludar · "Cuánto se queda" · 8–30 s · 8 s |
| `scene/overlay.js:10` | `TRACK_DELAY_MS` | `1500` | no | Stays in code |
| `scene/ticker.js:198` | spacing between bubbles | `2000` | no | Stays in code |
| `controller/block.ts:140` | `SCREEN_LINE_MAX` | `60` | no | Stays in code: the screen line's size is part of the layout |
| **Watchdogs, as they affect the air** | | | | |
| `controller/music-health.ts:38` | `ON_AIR_SILENT_RESTART_MS` | `60_000` | maybe | Inicio › Música · "Silencio al aire antes de reiniciar (s)" · 30–300 · 60 |
| `controller/music-health.ts:35` | `BROWSER_RESTART_EVERY_MS` | `15 * 60_000` | maybe | Inicio › Música · "Pausa entre reinicios (min)" · 5–60 · 15 |
| `controller/music-health.ts:41` | `ON_AIR_RECOVERED_MS` | `15 * 60_000` | maybe | Inicio › Música · "Aire sano para empezar de nuevo (min)" · 5–60 · 15 |
| `scene/main.js:485` | `PROBE_EVERY_MS` (render load probe) | `10 * 60_000` | maybe | Claude › Calidad de audio · "Medir la carga cada (min)" · 5–60 · 10 |
| `controller/music-health.ts:37` | `ON_AIR_SILENT_DB` | `-70` | no | Stays in code (also copied in `simulator/admin.js`) |
| `scene/director.js:21` | `RELOAD_EVERY_MS` | `10 * 60 * 1000` | no | Stays in code |
| **Administración itself** | | | | |
| `simulator/api.js:33` | `PAGE_SIZE` | `25` | yes | Configuración › General · "Filas por página" (this browser) · 10–100 · 25 |
| `simulator/ui.js:136` | toast duration | `3500` | maybe | Configuración › General · "Los avisos duran (s)" (this browser) · 2–10 · 3.5 |
| `simulator/admin.js:1508` | Inicio's refresh | `60_000` | maybe | Configuración › General · "Actualizar Inicio cada (s)" · 15–300 · 60 |
| `simulator/listening.js:34` | `DEMO_SECONDS` | `30` | maybe | Sala de escucha › Demos · "Duración de cada demo (s)" · 15–120 · 30 |
| `simulator/listening.js:36` | `LOAD_MS` (give-up) | `15000` | no | Stays in code: the 15 s give-up is a rule (AGENTS.md) |
| `simulator/admin.js:146` | `FRAME_POLL_MS` | `2_000` | no | Stays in code: the stream writes one frame every 2 s |
| `simulator/admin.js:13` | `CHAT_MAX` | `400` | no | Stays in code |

### Not configurable

These stay fixed whatever Administración offers, because AGENTS.md or a policy behind it requires them.

| What | Why it stays fixed |
| --- | --- |
| The video output: 1280×720, 30 fps, H.264 3000 kbps, a keyframe every 2 s, AAC 128 kbps, no pointer (`infra/stream.sh`) | AGENTS.md, video rules: a fixed output, no 1080p without an explicit request, the pointer never on air. |
| The AI disclosure: "Radio con IA" on screen (`scene/index.html:17`), the bot named "DiloFM (IA)" (`controller/chat.ts:6`) | Required by Anthropic's usage policy and YouTube; never removed. The strip's own disclosure text is editable, its existence and the overlay's line are not. |
| The CC BY weather attribution "Clima: Open-Meteo.com" (`scene/weather-model.js:137`) | Required by Open-Meteo's CC BY licence. |
| That the spend caps exist, and `ROUNDS_PER_HOUR` (`controller/round.ts:42`, 20) as a ceiling | AGENTS.md, brain rules: a hard cap by default. The amounts are already settings (Costos › Presupuesto); a setting may lower the hourly ceiling, never lift it. |
| The filters: `hasLink`, `artistNamedIn`, `screenTextProblem`, injection and harm checks (`controller/filter.ts`, `controller/validation.ts`) | AGENTS.md: never a link, a promotion or an artist on air; a false positive goes into the allow list, never a looser check. |
| The bot's reply limits: one per pass, never nearly the same within an hour (`controller/reply.ts:7`), never a viewer quoted (`controller/validation.ts:55`) | YouTube's spam policy. The daily count (`repliesPerDay`, 300 by default) is already a setting; the per-pass and per-hour rules are not. |
| Steps per change: at most 2 changes, `bpm` ±8 per block, `waves` ±0.3 per pass (`controller/decide.ts:19`, `controller/validation.ts:39`) | AGENTS.md, chat rules: parameter changes are gradual. |
| One vote per viewer per parameter, by channel id | AGENTS.md, chat rules: a vote is a channel, never a display name. |
| The real sky, time and weather in Mar de Ajó (`controller/decide.ts:242`, `controller/weather.ts:12`) | AGENTS.md, scene rules: the chat cannot change them, only Laboratorio simulates them. |
| The music's tone shaping: −6 dB at 4.5 kHz, 10 kHz low-pass (`scene/music.js:930`) | AGENTS.md, video rules: nothing harsh above 5 kHz, at every audio quality. |
| Security records: 30 days at most, an excerpt of 200 characters at most (`controller/settings.ts:92`, `controller/round.ts:192`) | YouTube API data rules. |
| `127.0.0.1` only, the admin guard, the emergency door of 4 hours at most (`controller/control.ts:65`, `controller/admin-guard.ts:50`) | AGENTS.md, security: no route skips the guard, internal ports only on loopback. |
| The beach log's fixed templates and its pace of one line a second (`scene/activity.js:211`) | AGENTS.md, scene rules: the log never names a viewer and is accepted only as one of its templates. |
| The type scale's 18 px floor and the overlay's placement outside the frame's middle third | AGENTS.md, scene rules: legible on a phone, never over Estelita. |

## Administración's usability

Each page below has its two screenshots and its findings, or "Sin hallazgos". Dimensions: finding (can the admin find it), grouping, wording (for a non-technical admin), feedback (after a change), live preview (of an on-air setting), undo/reset to default, consistency (between pages). The October findings still open (F12–F17) are not repeated, except where they meet a new one.

### Every page

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A1 | high | grouping | The settings that shape the air are spread across pages whose names do not say so: the block, pass and vote settings and the bot's replies per day are in Claude, the budget is in Costos (a sub-page of Resumen, a report), Calidad de audio is in Claude, the strip in Mensajes en pantalla and the on-screen categories in En pantalla. Dilo, watching the stream, has to know which page holds a knob. | Regroup the menu by what an admin tunes: "Al aire" (En pantalla + Mensajes en pantalla + the new Estelita, beach and vote panel settings), "Música" (blocks, vote, Música, Calidad de audio, Piloto automático), "Chat" (replies per day, Respuestas del bot, Moderación), "Claude" (on/off, schedule, budget, account), and the reports. |
| A2 | medium | consistency | Some controls save on change (Claude › Bloques y pasadas, Votación de la música, Respuestas del bot por día; the En pantalla checkboxes), others wait for a "Guardar" in their card (Música, Calidad de audio, Horario, Presupuesto, Retención), and Moderación's "Guardar" is at the top right of the page, far from its two text boxes. Nothing marks a card with unsaved changes, and leaving the page loses them silently. | One rule for the whole of Administración: either every card saves on change with its toast, or every card has its own "Guardar", enabled only with changes, and the page warns before leaving with changes unsaved. |
| A3 | medium | undo/reset to default | Only Calidad de audio ("Valores de fábrica") and Mensajes en pantalla ("Restaurar valores por defecto", the whole page at once) can go back to the defaults; no setting shows its default next to it, and nothing can be undone after a save. | Show "(de fábrica: X)" under every setting that differs, a per-card "Valores de fábrica", and "Deshacer" in the toast of every save for a few seconds. |
| A4 | low | wording | Several pages speak to a developer: environment variable names ("Sin FM_SITE_INGEST_URL o FM_PUBLIC_FEED_TOKEN" on Inicio, "(FM_ONAIR_FRAME)" on Monitor), a command ("se suman con npm run library:import" in Sala de escucha), process ports and "npm run control" in Configuración. | Say what it means for the radio ("El sitio público no recibe datos: falta configurarlo en el servidor") and keep the variable or command in a tooltip or the docs. |
| A5 | low | consistency | The same thing has two names: "pasada" (Inicio, Claude, Monitor) and "ronda" (Registros, Resumen, Claude's "Rondas con Claude", Costos). | Use "pasada" everywhere on screen, as the chat rules call it. |

## Inicio

![Inicio at 1366 px](admin-review-2026-12/inicio-1366.png) · ![Inicio at 390 px](admin-review-2026-12/inicio-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A6 | medium | finding | The cards say what is wrong ("Sin escena", "Sin datos", "Alertas de seguridad hoy 2") but none links to the page that fixes or explains it. | Each card links to its page (Monitor, Seguridad, Costos, Claude), and a card in trouble says what to do next. |
| A7 | low | wording | "Próxima pasada" packs four facts in one line ("Bloque 1 · la música cambia en 119:59 · la votación cierra en 114:59 · una pasada cada 30 min · Última: pasada 1."), with minutes over 60 shown as 119:59. | Two lines, hours as "1 h 59 min", and the cadence left to Claude. |

## Monitor

![Monitor at 1366 px](admin-review-2026-12/monitor-1366.png) · ![Monitor at 390 px](admin-review-2026-12/monitor-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A8 | low | wording | The lead says "Arrastrá la línea del medio para cambiar el tamaño", also at 390 px where the frame and the chat stack and there is no line to drag. | Show that sentence only when the divider is there. |
| A9 | low | consistency | The bot's own chat line shows its name twice: the "DiloFM (IA)" badge and then "🤖 DiloFM (IA): ¡Va más olas!" (the prefix that YouTube shows). | Strip the radio's own prefix from the text when the badge is shown. |

## Claude

![Claude at 1366 px](admin-review-2026-12/claude-1366.png) · ![Claude at 390 px](admin-review-2026-12/claude-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A10 | medium | grouping | The page mixes six subjects (on/off, blocks and vote, schedule, today's spend, music composition, audio quality, the account) and is 4664 px tall at 390 px; the vote and the bot's replies per day have nothing to do with Claude. | Split as A1 proposes; until then, an in-page index at the top. |
| A11 | medium | live preview | A change to the block or the vote applies "desde el próximo bloque" or "desde la próxima votación", and a music or audio change from the next track: nothing shows when that will be or what the air will sound like. | Next to each such setting, "Se aplica en 23 min (próximo bloque)", and a "Probar en la Sala de escucha" link for music settings. |
| A12 | low | wording | The "Votación de la música" select cuts its own option ("Cerrada: 3 opciones num…") at 1366 px, and "Cuerdas pulsadas…" cuts "Filtro de peine (de fábrica, el más ca…" at 390 px. | Shorter option labels, with the detail in the help text under the select. |

## En pantalla

![En pantalla at 1366 px](admin-review-2026-12/pantalla-1366.png) · ![En pantalla at 390 px](admin-review-2026-12/pantalla-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A13 | medium | consistency | The "Consejos" card says "Cada unos 3 minutos la franja de abajo muestra un consejo" (fixed text, `simulator/index.html:329`), while Mensajes en pantalla sets the tips every 200 s, and any value an admin saves there: the page states a number it does not read. | Build the sentence from the saved setting, or drop the number. |
| A14 | low | grouping | Three checkboxes and a pointer to another page: the page is too thin to stand alone, and "En pantalla" and "Mensajes en pantalla" read as the same thing in the menu. | Merge it into one "En pantalla" page with the strip's messages, as A1 proposes. |

## Mensajes en pantalla

![Mensajes en pantalla at 1366 px](admin-review-2026-12/mensajes-1366.png) · ![Mensajes en pantalla at 390 px](admin-review-2026-12/mensajes-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A15 | medium | live preview | Nine kinds of message with their texts and timings, and no way to see how one looks on the strip before it goes on air ("Los cambios llegan al aire al guardar"). | A small preview of the strip next to each card, painted with the scene's own styles, and a "Ver en Monitor" after saving. |
| A16 | medium | feedback | One "Guardar cambios" at the bottom of a page 3745 px tall at 390 px: a change at the top is saved only after scrolling to the end, and nothing says the page has unsaved changes. | A sticky save bar that shows when something changed (with A2). |
| A17 | low | undo/reset to default | "Restaurar valores por defecto" resets all nine kinds at once. | A reset per card (with A3). |
| A18 | low | consistency | "Cada cuánto aparece" is chosen in minutes for some kinds and in seconds for others with the same control; the values do not convert when the unit changes. | One unit per kind's natural scale, or convert the number when the unit changes. |

## Moderación

![Moderación at 1366 px](admin-review-2026-12/moderacion-1366.png) · ![Moderación at 390 px](admin-review-2026-12/moderacion-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A19 | low | wording | "Usuarios bloqueados" (by name, the older way) and "Canales bloqueados" (by channel, the one that holds) sit side by side; nothing says which to use, and the help says the channel is the one that keeps working. | Mark the name list as the old way ("solo para los bloqueados antes"), and let a row of Advertencias block its channel. |

## Pedidos sin cubrir

![Pedidos sin cubrir at 1366 px](admin-review-2026-12/pedidos-1366.png) · ![Pedidos sin cubrir at 390 px](admin-review-2026-12/pedidos-390.png)

Sin hallazgos.

## Sala de escucha

![Sala de escucha at 1366 px](admin-review-2026-12/escucha-1366.png) · ![Sala de escucha at 390 px](admin-review-2026-12/escucha-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A20 | low | feedback | The 1–5 buttons of a demo and a track look the same before and after a rating: which score was given is not visible from afar. | Fill the chosen score and the ones below it, like stars. |

## Seguridad

![Seguridad at 1366 px](admin-review-2026-12/seguridad-1366.png) · ![Seguridad at 390 px](admin-review-2026-12/seguridad-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A21 | medium | wording | A settings change is listed as "Cambio de configuración" in both "Tipo" and "Qué pasó", and "local" as who: the list never says which setting changed, from what to what. | "Qué pasó" names the setting and the new value ("Pasada cada 30 min → 10 min"), from the audit entry it already keeps. |
| A22 | medium | finding | The "Ver detalle" buttons of the rows get no visible focus (9 stops at 1366 px, 17 at 390 px in the evidence's Tab walk). | Give them the shared focus ring. |

## Registros

![Registros at 1366 px](admin-review-2026-12/registros-1366.png) · ![Registros at 390 px](admin-review-2026-12/registros-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A23 | low | finding | The row's "Ver detalle" button gets no visible focus, as on Seguridad (A22). | The same fix as A22. |

## Resumen

![Resumen at 1366 px](admin-review-2026-12/resumen-1366.png) · ![Resumen at 390 px](admin-review-2026-12/resumen-390.png)

Sin hallazgos.

## Costos

![Costos at 1366 px](admin-review-2026-12/costos-1366.png) · ![Costos at 390 px](admin-review-2026-12/costos-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A24 | medium | finding | The budget, the one setting that switches Claude off, is a card inside a cost report reached through a small sub-link under Resumen; Claude's page only mentions it in a help sentence, with no link. | Move "Presupuesto" next to Claude's on/off (with A1), and keep a read-only bar here that links to it. |

## Configuración

![Configuración at 1366 px](admin-review-2026-12/configuracion-1366.png) · ![Configuración at 390 px](admin-review-2026-12/configuracion-390.png)

| ID | Severity | Dimension | What happens | Proposal |
| --- | --- | --- | --- | --- |
| A25 | low | grouping | "General" shows the scene and WebSocket ports and the block length read-only; the block length is edited in Claude. "Configuración" holds retention and the "lo entendió mal" review, not the radio's configuration the name suggests. | Rename it "Datos y retención", drop the ports (or fold them in a details box), and link the block length to where it is edited. |

## Proposed issues

Sorted by severity, then by what it is worth to Dilo tuning the radio live. Each item is a candidate issue for Dilo to pick; none is opened by this review. The A-numbers point to the findings above, the constants to the first part.

1. **high** · Every page · Regroup Administración's menu by what an admin tunes (al aire, música, chat, Claude, reportes) so every on-air knob is found where its effect is, as A1 proposes; the new settings below land in that structure.
2. **medium** · Every page · One save model for every card (on change with a toast, or a "Guardar" per card enabled only with changes) and a warning before leaving with changes unsaved (A2, A16).
3. **medium** · Moderación · A "Respuestas del bot" section that edits the template replies (`WHAT_TO_ASK`, `WHAT_ELSE`, win, held, tie, real time, rain, visits, the options line) and the crowd cut-off, each through the same text checks as the strip.
4. **medium** · Claude · Expose the composer's settings that `MusicSettings` already validates but Administración does not show: track length, surprises, compositions per hour, the composer's wait, composing only with chat and its window.
5. **medium** · Mensajes en pantalla · A new kind "Invitaciones a saludar" with the greeting bubbles' calls to action and their timing (`scene/ticker.js` `CTA`, `ctaEveryMs`, `ctaFirstMs`, `ctaQuietMs`, `ctaMs`), and a live preview of the strip for every kind (A15).
6. **medium** · En pantalla · Settings for Estelita and the beach: how often Estelita changes activity, the beach's life density (today a Laboratorio override only), people at once and friends' visits, and the pause between visits; and the "Consejos" sentence built from the saved setting (A13).
7. **medium** · Claude · A "Piloto automático" section with the autopilot's genre and vibe by hour and its waves by time of day (`scene/autopilot.js` `MUSIC`, `WAVES`), today fixed in the scene.
8. **medium** · Costos · Move the budget next to Claude's on/off and leave a read-only bar with a link in Costos (A24).
9. **medium** · Seguridad · Name the setting and its new value in "Qué pasó" for every settings change, and give the rows' "Ver detalle" a visible focus here and in Registros (A21, A22, A23).
10. **medium** · Every page · Show each setting's default when it differs, a per-card "Valores de fábrica" and "Deshacer" in the save toast (A3, A17).
11. **medium** · Inicio · Link every card to its page and say what to do when a card is in trouble (A6); add "Avisar si el chat calla (h)" (`silentWarnMs`) to the YouTube card.
12. **medium** · Claude · Say when a block, vote or music change reaches the air ("Se aplica en 23 min") next to each such setting (A11).
13. **low** · Moderación · Make the strikes before a channel block and the block's length settings (`STRIKES_TO_BLOCK`, `BLOCK_DAYS`, never above 30 days), and mark the name list as the older way (A19).
14. **low** · Claude · Tuning knobs for rare cases: the classifier's confidence, Claude's wait per pass, failures before the autopilot, the hold of a new genre, and the music and effects volumes.
15. **low** · Every page · Plain wording for a non-technical admin: no environment variables, commands or ports on screen, and "pasada" everywhere instead of "ronda" (A4, A5, A25).
16. **low** · Claude · Shorter option labels in the "Votación de la música" and audio selects so they are never cut (A12).
17. **low** · Monitor · Hide "Arrastrá la línea del medio" when there is no divider, and drop the bot's prefix next to its badge (A8, A9).
18. **low** · Mensajes en pantalla · Convert the number when the unit of "Cada cuánto aparece" changes (A18).
19. **low** · Sala de escucha · Show the chosen score of a demo or a track like filled stars (A20).
20. **low** · Configuración · Rows per page, the toast's length and Inicio's refresh as per-browser preferences, and rename the page "Datos y retención" (A25).
