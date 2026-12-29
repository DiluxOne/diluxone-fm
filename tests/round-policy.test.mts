import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { RoundRunner, type RoundPolicy } from "../controller/round.ts";
import { filterMessages } from "../controller/filter.ts";
import { validateOnScreen } from "../controller/validation.ts";
import { decide, readAsk, tally, type State } from "../controller/decide.ts";
import type { ChatMessage } from "../controller/chat.ts";

let next = 0;
const msg = (author: string, text: string): ChatMessage => ({ id: String(++next), author, text, at: 0 });
const ALL_ON: RoundPolicy = { brainOn: true, onScreen: { greetings: true, kind: true, dedications: true }, blockedAuthors: [], blockedWords: [] };

function setup(policy: Partial<RoundPolicy> = {}, decide?: (input: any) => any) {
  const sent: any[] = [];
  const inputs: any[] = [];
  const current = { ...ALL_ON, ...policy };
  const runner = new RoundRunner({
    brain: async (input: any) => {
      inputs.push(input);
      return {
        ok: true,
        durationMs: 5,
        usage: { inputTokens: 2, cacheCreationTokens: 10, cacheReadTokens: 20, outputTokens: 30, costUsd: 0.001 },
        decision: {
          round: input.round,
          groups: [{ request: "más olas", votes: 1, applied: true }],
          scene: input.current_state.scene,
          music: input.current_state.music,
          screen: `Ronda ${input.round}`,
          chat_reply: null,
          ...(decide ? decide(input) : {}),
        },
      };
    },
    broadcast: (m) => sent.push(m),
    reply: () => {},
    now: () => Date.parse("2026-10-24T20:00:00Z"),
    policy: () => current,
  });
  return { runner, sent, inputs, current };
}

test("Claude off: no brain call, greetings still go on screen, the scene runs on its own", async () => {
  const { runner, sent, inputs } = setup({ brainOn: false });
  runner.refreshStatus();
  assert.deepEqual(sent.at(-1), { type: "status", mode: "off" });
  runner.receive(msg("@a", "más olas"));
  runner.receive(msg("@b", "saludos desde Córdoba"));
  const report = await runner.runRound();
  assert.equal(inputs.length, 0);
  assert.equal(report.skipped, "brain-off");
  assert.equal(report.mode, "off");
  assert.deepEqual(sent.filter((m) => m.type === "greetings").at(-1).items, [{ author: "@b", text: "saludos desde Córdoba" }]);
  // A scene that connects now hears "off", not the siesta of a failure.
  assert.deepEqual(runner.snapshot()[0], { type: "status", mode: "off" });
});

test("Claude back on: the status goes back to normal and rounds call it again", async () => {
  const { runner, sent, inputs, current } = setup({ brainOn: false });
  runner.refreshStatus();
  current.brainOn = true;
  runner.refreshStatus();
  assert.deepEqual(sent.at(-1), { type: "status", mode: "normal" });
  runner.receive(msg("@a", "más olas"));
  const report = await runner.runRound();
  assert.equal(inputs.length, 1);
  assert.equal(report.usage?.outputTokens, 30);
});

test("greetings switched off: they still do not vote, but nothing goes on screen", async () => {
  const { runner, sent } = setup({ onScreen: { greetings: false, kind: true, dedications: true } });
  runner.receive(msg("@b", "saludos desde Córdoba"));
  runner.receive(msg("@a", "más olas"));
  const report = await runner.runRound();
  assert.equal(report.greetings.length, 1);
  assert.equal(sent.filter((m) => m.type === "greetings").length, 0);
});

test("the brain hears which categories it may pick, and its picks reach the screen", async () => {
  const { runner, sent, inputs } = setup({ onScreen: { greetings: true, kind: true, dedications: false } }, () => ({
    on_screen: [
      { author: "@ana", text: "Estelita sos la más linda", category: "kind" },
      { author: "@luis", text: "feliz cumple ma", category: "dedication" },
    ],
  }));
  runner.receive(msg("@ana", "Estelita sos la más linda 😍"));
  runner.receive(msg("@luis", "feliz cumple ma"));
  runner.receive(msg("@x", "más olas"));
  const report = await runner.runRound();
  assert.deepEqual(inputs[0].on_screen, ["kind"]);
  assert.deepEqual(report.shown, [{ author: "@ana", text: "Estelita sos la más linda", category: "kind" }]);
  assert.deepEqual(sent.filter((m) => m.type === "greetings").at(-1).items, [{ author: "@ana", text: "Estelita sos la más linda" }]);
});

// C4: an author named like the radio never reaches the screen, as a greeting or as a pick; the rest still does.
test("a greeting or a pick from an author named like the radio never goes on screen", async () => {
  const { runner, sent } = setup({}, () => ({
    on_screen: [
      { author: "@Moderador", text: "Estelita sos la más linda", category: "kind" },
      { author: "@ana", text: "Estelita sos hermosa", category: "kind" },
    ],
  }));
  runner.receive(msg("DiluxOne FM (IA)", "hola a todos"));
  runner.receive(msg("DiloFM (IA)", "buenas desde la radio"));
  runner.receive(msg("Dilo FM", "saludos desde Rosario"));
  runner.receive(msg("@Moderador", "saludos desde Córdoba"));
  runner.receive(msg("@Moderador", "Estelita sos la más linda"));
  runner.receive(msg("@ana", "Estelita sos hermosa"));
  runner.receive(msg("@b", "buenas tardes desde Mendoza"));
  const report = await runner.runRound();
  const shown = sent.filter((m) => m.type === "greetings").flatMap((m) => m.items.map((i: any) => i.author));
  assert.deepEqual([...new Set(shown)], ["@b", "@ana"]);
  assert.deepEqual(report.greetings.map((m) => m.author), ["@b"]);
  assert.deepEqual(report.dropped.filter((d) => d.reason === "screen").map((d) => d.message.author), ["DiluxOne FM (IA)", "DiloFM (IA)", "Dilo FM", "@Moderador"]);
  assert.deepEqual(report.shown, [{ author: "@ana", text: "Estelita sos hermosa", category: "kind" }]);
});

test("a pick with a promotion, a link or an artist is dropped; the rest of the round applies", async () => {
  const { runner, sent } = setup({}, () => ({
    on_screen: [
      { author: "@ana", text: "Estelita sos la más linda", category: "kind" },
      { author: "@luis", text: "te lo dedico, seguime en instagram", category: "dedication" },
      { author: "@rosa", text: "para mi vieja que escucha Soda Stereo", category: "dedication" },
    ],
  }));
  runner.receive(msg("@ana", "Estelita sos la más linda"));
  runner.receive(msg("@luis", "te lo dedico, seguime en instagram"));
  runner.receive(msg("@rosa", "para mi vieja que escucha Soda Stereo"));
  runner.receive(msg("@x", "más olas"));
  const report = await runner.runRound();
  assert.deepEqual(report.shown, [{ author: "@ana", text: "Estelita sos la más linda", category: "kind" }]);
  assert.deepEqual(sent.filter((m) => m.type === "greetings").at(-1).items, [{ author: "@ana", text: "Estelita sos la más linda" }]);
  assert.equal(report.decision?.screen, "Ronda 1");
  assert.equal(report.rejected, undefined);
  assert.equal(report.fallback, undefined);
});

test("validateOnScreen gives the screen line's reason for a promotion, a link or an artist", () => {
  const texts = ["te lo dedico, seguime en instagram", "para vos, entren a mipagina.com", "para mi vieja que escucha Soda Stereo"];
  const r = validateOnScreen(
    texts.map((text) => ({ author: "@ana", text, category: "dedication" as const })),
    texts.map((text) => ({ author: "@ana", text })),
    { kind: true, dedication: true },
  );
  assert.equal(r.kept.length, 0);
  assert.deepEqual(
    r.dropped.map((d) => d.reason),
    ["promotes the channel or asks to subscribe, like or follow", "contains a link", "names Soda Stereo"],
  );
});

test("no categories for the brain: it is told so", async () => {
  const { runner, inputs } = setup({ onScreen: { greetings: true, kind: false, dedications: false } });
  runner.receive(msg("@x", "más olas"));
  await runner.runRound();
  assert.deepEqual(inputs[0].on_screen, []);
});

test("on-screen picks must be the author's own words, from this round, without links", () => {
  const messages = [
    { author: "@ana", text: "Estelita sos la más linda del mundo" },
    { author: "@pepe", text: "más olas" },
  ];
  const enabled = { kind: true, dedication: true };
  const r = validateOnScreen(
    [
      { author: "@ana", text: "Estelita sos la más linda", category: "kind" }, // trimmed, ok
      { author: "@ana", text: "Estelita es fea", category: "kind" }, // not what she wrote
      { author: "@nadie", text: "hola", category: "kind" }, // not in the round
      { author: "@pepe", text: "más olas", category: "dedication" }, // fine by the rules
      { author: "@ana", text: "linda", category: "kind" }, // too short a cut
    ],
    messages,
    enabled,
  );
  assert.deepEqual(r.kept.map((k) => k.text), ["Estelita sos la más linda", "más olas"]);
  assert.equal(r.dropped.length, 3);
  assert.equal(validateOnScreen([{ author: "@pepe", text: "más olas", category: "dedication" }], messages, { kind: true, dedication: false }).kept.length, 0);
  assert.equal(validateOnScreen([{ author: "@ana", text: "mirá www.spam.com", category: "kind" }], [{ author: "@ana", text: "mirá www.spam.com" }], enabled).kept.length, 0);
});

test("blocked words and authors never reach the brain", () => {
  const { accepted, dropped } = filterMessages(
    [msg("@a", "qué PELOTUDO"), msg("@b", "más olas"), msg("@Troll", "hola")],
    new Set(["@troll"]),
    ["pelotudo"],
  );
  assert.deepEqual(accepted.map((m) => m.author), ["@b"]);
  assert.deepEqual(dropped.map((d) => d.reason), ["blocked", "blocked"]);
});

test("a blocked channel is dropped whatever name it writes with; a name is never read as a channel", () => {
  const { accepted, dropped } = filterMessages(
    [{ ...msg("@nuevo", "cumbia"), channel: "UCx" }, { ...msg("@UCx", "más olas"), channel: "UCy" }],
    new Set(),
    [],
    new Set(["UCx"]),
  );
  assert.deepEqual(dropped.map((d) => [d.message.author, d.reason]), [["@nuevo", "blocked"]]);
  assert.deepEqual(accepted.map((m) => m.author), ["@UCx"]);
});

test("policy authors and words are applied by the runner", async () => {
  const { runner, inputs } = setup({ blockedAuthors: ["@troll"], blockedWords: ["boludo"] });
  runner.receive(msg("@troll", "más olas"));
  runner.receive(msg("@a", "che boludo"));
  runner.receive(msg("@b", "cumbia"));
  const report = await runner.runRound();
  assert.equal(report.dropped.length, 2);
  assert.deepEqual(inputs[0].decided.changes.map((c: any) => c.what), ["cumbia"]);
});

// C3: a block is by channel, so a blocked viewer who changes their display name is still kept out.
test("a blocked channel that changes its display name is still dropped, live and in the round", async () => {
  const { runner, inputs } = setup({ blockedChannels: ["UCtroll0000000000000000"] });
  const as = (author: string, text: string, channel: string): ChatMessage => ({ ...msg(author, text), channel });
  runner.receive(as("@NuevoNombre", "cumbia", "UCtroll0000000000000000"));
  runner.receive(as("@OtroNombre", "saludos desde Córdoba", "UCtroll0000000000000000"));
  runner.receive(as("@NuevoNombre", "más olas", "UCother0000000000000000"));
  assert.equal(runner.tally.voters("music"), 0, "the blocked channel never reaches the live count");
  const report = await runner.runRound();
  assert.deepEqual(report.dropped.map((d) => [d.message.author, d.reason]), [["@OtroNombre", "blocked"], ["@NuevoNombre", "blocked"]]);
  assert.deepEqual(report.accepted.map((m) => m.channel), ["UCother0000000000000000"], "another channel with the same name still writes");
  assert.deepEqual(report.greetings, []);
  assert.equal(JSON.stringify(inputs).includes("cumbia"), false);
});

test("the third strike blocks the channel, not the name it wrote with", async () => {
  const blocked: [string, string | undefined][] = [];
  const runner = new RoundRunner({
    brain: async () => ({ ok: false, error: "off", durationMs: 1 }) as any,
    broadcast: () => {},
    reply: () => {},
    now: () => Date.parse("2026-10-24T20:00:00Z"),
    policy: () => ALL_ON,
    block: (author, channel) => blocked.push([author, channel]),
  });
  ["@uno", "@dos", "@tres"].forEach((author) => runner.receive({ ...msg(author, "quiero pegarle a Estelita"), channel: "UCtroll0000000000000000" }));
  const report = await runner.runRound();
  assert.deepEqual(blocked, [["@tres", "UCtroll0000000000000000"]]);
  assert.deepEqual(report.struck, ["@tres"]);
});

test("a visit keys on the channel inside the round, but the report's interactions never carry it", async () => {
  const { runner } = setup();
  runner.receive({ ...msg("@ana_cba", "quiero jugar con Estelita, soy Ana"), channel: "UCana00000000000000000000" });
  const report = await runner.runRound();
  assert.deepEqual(report.interactions?.map((i) => [i.author, i.name]), [["@ana_cba", "Ana"]]);
  assert.equal(JSON.stringify(report.interactions).includes("UCana"), false);
});

test("decide: a new genre mostly asked as one artist carries that style and lands inside its tempo", () => {
  const start: State = { round: 1, scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" }, music: { genre: "lofi", vibe: "chill", bpm: 80 }, screen: "", now: 0 };
  const round = (...texts: string[]) => decide(tally(texts.map((text, i) => readAsk({ author: `@v${i}`, text }).ask)), start);

  const calamaro = round("algo tipo Calamaro");
  assert.equal(calamaro.style, "andres_calamaro");
  assert.deepEqual(calamaro.decision.music, { genre: "rock", vibe: "chill", bpm: 82 }, "the vibe's bpm is already inside 76–104");
  assert.equal("style" in calamaro.decision, false, "never in the decision");
  // The profile's range (62–76) clamped to rock's (76–110): the typical 82 comes down to 76.
  const piojos = round("algo tipo Los Piojos");
  assert.equal(piojos.style, "los_piojos");
  assert.equal(piojos.decision.music.bpm, 76);

  // More than half of the genre's votes: "rock" ×1 and "tipo Calamaro" ×2 is the style; a mostly plain round is not.
  assert.equal(round("rock", "algo tipo Calamaro", "tipo calamaro porfa").style, "andres_calamaro");
  assert.equal(round("rock", "pongan rock", "algo tipo Calamaro").style, undefined);
  assert.equal(round("pongan rock", "algo tipo Calamaro").style, undefined, "half is not more than half");
  const plain = round("pongan rock");
  assert.equal(plain.style, undefined);
  assert.equal("style" in plain, false);
  assert.equal(plain.decision.music.bpm, 82);
  // No genre change, no style.
  assert.equal(decide(tally([readAsk({ author: "@a", text: "algo tipo Calamaro" }).ask]), { ...start, music: { genre: "rock", vibe: "chill", bpm: 82 } }).style, undefined);
});

test("a viewer who votes and then greets Estelita in one pass: one vote, the greeting on screen to her (#514 C2)", async () => {
  const { runner, sent } = setup();
  runner.receive({ ...msg("Dilo", "quiero pop"), channel: "UCdilo" });
  runner.receive({ ...msg("Dilo", "y un saludo a estelita que esta lloviendo"), channel: "UCdilo" });
  const report = await runner.runPass();
  assert.deepEqual(runner.tally.counts("music")["music.genre"]!.map((c) => [c.value, c.votes]), [["pop", 1]]);
  assert.equal(report.greetings.length, 1);
  assert.equal(report.greetingsShown, 1);
  assert.equal(report.dropped.filter((d) => d.reason === "repeat").length, 0);
  const items = sent.filter((m) => m.type === "greetings").at(-1).items;
  assert.deepEqual(items, [{ author: "Dilo", text: "y un saludo a estelita que esta lloviendo", toEstelita: true }]);
});

test("one vote per viewer a pass: a second vote is a repeat, up to 3 other messages are kept (#514 C3)", async () => {
  const { runner } = setup();
  const said = (text: string) => runner.receive({ ...msg("Ana", text), channel: "UCana" });
  said("quiero pop");
  said("quiero rock");
  const chatter = ["que linda la playa", "estelita sos hermosa", "feliz cumple ma", "me encanta esta radio"];
  for (const t of chatter) said(t);
  const report = await runner.runPass();
  const votes = Object.values(runner.tally.counts("music")).flat().reduce((n, c) => n + c!.votes, 0);
  assert.equal(votes, 1);
  assert.deepEqual(report.accepted.map((m) => m.text), ["quiero pop", ...chatter.slice(0, 3)]);
  assert.deepEqual(report.dropped.map((d) => [d.message.text, d.reason]), [["quiero rock", "repeat"], [chatter[3], "repeat"]]);
  // Two viewers' message to the brain counts people, not messages.
  const { summarize } = await import("../controller/audience.ts");
  const ana = { ...msg("Ana", "que linda la playa"), channel: "UCana" };
  assert.deepEqual(summarize([ana, { ...ana, id: "x" }]).messages.map((m) => m.authors), [1]);
});

test("a greeting only Claude can read goes to the greetings queue (#514 C5)", async () => {
  const unread = ["che estelita que linda que sos", "mandale un beso a la perra"];
  let answer: any;
  const { runner, sent, inputs } = setup({}, (input) => {
    answer = {
      resolved: input.messages.filter((m: any) => unread.includes(m.text)).map((m: any) => ({ id: m.id, greeting: "estelita" })),
      screen: "Saludos para Estelita",
      chat_reply: null,
    };
    return answer;
  });
  runner.receive({ ...msg("Ana", unread[0]), channel: "UCana" });
  runner.receive({ ...msg("Leo", unread[1]), channel: "UCleo" });
  const report = await runner.runPass();
  // The code drops neither: the brain's input carries both.
  assert.equal(inputs.length, 1);
  assert.deepEqual(inputs[0].messages.map((m: any) => m.text).sort(), [...unread].sort());
  // The answer is one the brain's schema accepts.
  const Ajv2020 = (await import("ajv/dist/2020.js")).default as any;
  const schema = JSON.parse(fs.readFileSync(new URL("../schema/brain.schema.json", import.meta.url), "utf8"));
  const check = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
  assert.ok(check(answer), JSON.stringify(check.errors));
  // The merge: both go to the greetings queue, to her, and vote for nothing.
  assert.deepEqual(report.greetings.map((m) => m.text).sort(), [...unread].sort());
  assert.equal(report.greetingsShown, 2);
  const items = sent.filter((m) => m.type === "greetings").at(-1).items;
  assert.deepEqual(items, [
    { author: "Ana", text: unread[0], toEstelita: true },
    { author: "Leo", text: unread[1], toEstelita: true },
  ]);
  assert.equal(Object.values(runner.tally.counts("music")).flat().length, 0);
  // With greetings off the screen, none is shown; one to the radio has no toEstelita.
  const off = setup({ onScreen: { greetings: false, kind: true, dedications: true } }, (input) => ({ resolved: input.messages.map((m: any) => ({ id: m.id, greeting: "estelita" })), screen: "x", chat_reply: null }));
  off.runner.receive(msg("Ana", unread[0]));
  assert.equal((await off.runner.runPass()).greetingsShown, 0);
  assert.equal(off.sent.filter((m) => m.type === "greetings").length, 0);
  const radio = setup({}, (input) => ({ resolved: input.messages.map((m: any) => ({ id: m.id, greeting: "radio" })), screen: "x", chat_reply: null }));
  radio.runner.receive(msg("Ana", "que lindo todo lo que hacen chicos"));
  await radio.runner.runRound();
  assert.deepEqual(radio.sent.filter((m) => m.type === "greetings").at(-1).items, [{ author: "Ana", text: "que lindo todo lo que hacen chicos" }]);
});

test("only a bubble new in this message is marked toEstelita; a reconnecting scene gets none, a repeat later gets it again (#514)", async () => {
  const { runner, sent } = setup();
  runner.receive({ ...msg("Ana", "hola estelita"), channel: "UCana" });
  await runner.runPass();
  assert.deepEqual(sent.filter((m) => m.type === "greetings").at(-1).items, [{ author: "Ana", text: "hola estelita", toEstelita: true }]);
  // A scene that reconnects gets the list to show, with nothing for her to react to.
  assert.deepEqual(runner.snapshot().find((m) => m.type === "greetings"), { type: "greetings", items: [{ author: "Ana", text: "hola estelita" }] });
  // Another greeting: the old bubble stays listed, unmarked.
  runner.receive({ ...msg("Leo", "saludos desde Córdoba"), channel: "UCleo" });
  await runner.runPass();
  assert.deepEqual(sent.filter((m) => m.type === "greetings").at(-1).items, [{ author: "Ana", text: "hola estelita" }, { author: "Leo", text: "saludos desde Córdoba" }]);
  // The same viewer greets her with the same words again while the first is still listed: she reacts again.
  runner.receive({ ...msg("Ana", "hola estelita"), channel: "UCana" });
  await runner.runPass();
  assert.deepEqual(sent.filter((m) => m.type === "greetings").at(-1).items.at(-1), { author: "Ana", text: "hola estelita", toEstelita: true });
  assert.equal(sent.filter((m) => m.type === "greetings").at(-1).items.filter((g: any) => g.toEstelita).length, 1);
});

test("a visit is not a vote: one viewer's vote and visit both count in a pass, in either order; two visits are one (#514)", async () => {
  for (const order of [["quiero rock", "quiero tirarle la pelota a Estelita"], ["quiero tirarle la pelota a Estelita", "quiero rock"]]) {
    const { runner } = setup();
    for (const t of order) runner.receive({ ...msg("Ana", t), channel: "UCana" });
    const report = await runner.runPass();
    assert.deepEqual(report.dropped.map((d) => [d.message.text, d.reason]), [], order.join(" / "));
    assert.deepEqual(runner.tally.counts("music")["music.genre"]!.map((c) => [c.value, c.votes]), [["rock", 1]]);
    // Estelita's line (#619) started the visit as it was read: the pass plans no other.
    assert.equal(report.visits!.requesters, 0);
    assert.deepEqual(report.interactions!.map((i) => i.author), ["Ana"]);
  }
  // Two visits from one viewer: both are kept as messages, and still one visit.
  const { runner } = setup();
  runner.receive({ ...msg("Leo", "quiero tirarle la pelota a Estelita"), channel: "UCleo" });
  runner.receive({ ...msg("Leo", "quiero jugar con estelita"), channel: "UCleo" });
  const report = await runner.runPass();
  assert.equal(report.visits!.requesters, 0);
  assert.equal(report.interactions!.length, 1);
});

test("one vote per viewer in a whole round too: a vote the brain resolves replaces the viewer's own, never adds to it (#514)", async () => {
  const unread = "algo para la previa";
  const { runner, inputs } = setup({}, (input) => ({
    resolved: input.messages.filter((m: any) => m.text === unread).map((m: any) => ({ id: m.id, genre: "cumbia" })),
    screen: "Cumbia",
    chat_reply: null,
  }));
  runner.receive({ ...msg("Ana", "quiero pop"), channel: "UCana" });
  runner.receive({ ...msg("Ana", unread), channel: "UCana" });
  runner.receive({ ...msg("Leo", unread), channel: "UCleo" });
  const report = await runner.runRound();
  // The unread message reached the brain, and nothing was dropped as a repeat.
  assert.ok(inputs[0].messages.some((m: any) => m.text === unread));
  assert.equal(report.dropped.filter((d) => d.reason === "repeat").length, 0);
  // Two viewers, two votes: Ana's latest (the resolved one) wins over her pop.
  const groups = report.decision!.groups.map((g) => [g.request, g.votes]);
  assert.deepEqual(groups, [["cumbia", 2]]);
});
