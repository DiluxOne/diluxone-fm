import test from "node:test";
import assert from "node:assert/strict";
import {
  CROWD_FROM,
  GAP_MS,
  GROUP_MAX,
  LINE_MAX,
  POOL_MAX,
  requestersOf,
  tierFor,
  visitKind,
  VisitPlanner,
  type Requester,
} from "../controller/interactions.ts";
import { RoundRunner } from "../controller/round.ts";
import { filterMessages, isGreeting, isHarm } from "../controller/filter.ts";
import { sanitizeLook, sanitizeName, validateDecision, validateInteractions, type Interaction } from "../controller/validation.ts";
import type { BrainResult } from "../controller/brain.ts";
import type { ChatMessage } from "../controller/chat.ts";

const visit = (author: string, name: string, kind: Interaction["kind"] = "greet"): Interaction => ({ kind, author, name });
const asker = (i: number, kind: Requester["kind"] = "greet"): Requester => ({ author: `@v${i}`, kind, name: `V${i}` });

test("names keep letters and spaces only, at most 20 characters", () => {
  assert.equal(sanitizeName("Rogelio"), "Rogelio");
  assert.equal(sanitizeName("  María José  "), "María José");
  assert.equal(sanitizeName("Ana_123!!"), "Ana");
  assert.equal(sanitizeName("Bartolomé Esteban Murillo"), "Bartolomé Esteban Mu");
  assert.equal(sanitizeName("🐶💥"), "");
});

test("a look keeps only the known words", () => {
  assert.deepEqual(sanitizeLook({ hair: "black", hat: "cap", glasses: true }), { hair: "black", hat: "cap", glasses: true });
  assert.deepEqual(sanitizeLook({ hair: "black", skin: "dark", hat: "crown", top_color: "magenta", beard: "yes", build: "wide" }), { hair: "black", build: "wide" });
  assert.equal(sanitizeLook({ skin: "dark" }), undefined);
  assert.equal(sanitizeLook("morocho"), undefined);
});

test("the schema takes interactions with a known kind and look words, at most 8", () => {
  const context = { round: 1, scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" }, music: { genre: "bossa", vibe: "chill", bpm: 84 }, authors: ["@rogelio"] };
  const base = { round: 1, groups: [], scene: context.scene, music: context.music, screen: "", chat_reply: null };
  const ok = (interactions: unknown) => validateDecision({ ...base, interactions }, context).ok;
  assert.equal(ok([{ ...visit("@rogelio", "Rogelio"), look: { hair: "black", hat: "cap" } }]), true);
  assert.equal(ok([{ kind: "ride", author: "@rogelio", name: "Rogelio" }]), false);
  assert.equal(ok([{ ...visit("@rogelio", "Rogelio"), look: { skin: "dark" } }]), false);
  assert.equal(ok(Array.from({ length: 9 }, () => visit("@rogelio", "Rogelio"))), false);
});

test("a pick is kept only for a round author, once per author, with a usable name", () => {
  const authors = ["@rogelio", "@ana", "@spam"];
  const { kept, dropped } = validateInteractions(
    [visit("@nadie", "Nadie"), visit("@rogelio", "Rogelio"), visit("@ROGELIO", "Rogelio", "play"), visit("@spam", "www.spam.com"), { ...visit("@ana", "Ana", "treat"), look: { hair: "red", skin: "x" } as never }],
    authors,
  );
  // A name with a link falls back to the handle; unknown look words are dropped.
  assert.deepEqual(kept, [visit("@rogelio", "Rogelio"), visit("@spam", "spam"), { kind: "treat", author: "@ana", name: "Ana", look: { hair: "red" } }]);
  assert.deepEqual(dropped.map((d) => d.reason), ["author not in this round", "one per author"]);
});

test("visit requests are recognized in Spanish, English and Portuguese, and are not greetings", () => {
  assert.equal(visitKind("quiero saludar a Estelita, soy Rogelio"), "greet");
  assert.equal(visitKind("can I play with her?"), "play");
  assert.equal(visitKind("le doy un premio"), "treat");
  assert.equal(visitKind("quiero hacerle mimos"), "pet");
  assert.equal(visitKind("quero brincar com a Estelita"), "play");
  assert.equal(visitKind("más olas"), null);
  assert.equal(visitKind("that song is a hit, play it for her"), null);
  assert.equal(isGreeting("hola desde Córdoba"), true);
  assert.equal(isGreeting("hola, soy Ana de Córdoba, quiero jugar con Estelita"), false);
  const r = requestersOf([
    { author: "@a", text: "quiero saludar a Estelita" },
    { author: "@b", text: "más olas" },
    { author: "@A", text: "quiero jugar con ella" },
    { author: "@c", text: "le doy un premio" },
  ]);
  assert.deepEqual(r.map((x) => [x.author, x.kind, x.name]), [["@a", "greet", "a"], ["@c", "treat", "c"]]);
});

test("requesters are told apart by channel: one per channel, two for two channels with one name", () => {
  const r = requestersOf([
    { author: "@ana", channel: "UC-1", text: "quiero saludar a Estelita" },
    { author: "@ana", channel: "UC-2", text: "quiero saludar a Estelita" },
    { author: "@ana nueva", channel: "UC-1", text: "le doy un premio" },
  ]);
  assert.deepEqual(r.map((x) => [x.channel, x.kind]), [["UC-1", "greet"], ["UC-2", "greet"]]);
});

test("the tier follows the number of different requesters", () => {
  assert.deepEqual([0, 1, 2, 3, 6, 7, 40].map(tierFor), ["none", "individual", "individual", "group", "group", "crowd", "crowd"]);
});

test("individual: two at a time, one visit at a time on the beach, never the same author twice in a row", () => {
  const q = new VisitPlanner();
  const planned = q.plan([asker(1), asker(2, "play")], "individual", [{ ...visit("@v1", "Rogelio"), look: { hair: "black" } }]);
  assert.deepEqual(planned, [{ kind: "greet", name: "Rogelio", look: { hair: "black" } }, { kind: "play", name: "V2" }]);
  assert.equal(q.lastAuthor, "@v2");
  assert.deepEqual(q.next(0), planned[0]);
  assert.equal(q.next(GAP_MS - 1), null, "the beach is busy");
  assert.deepEqual(q.next(GAP_MS), planned[1]);
  assert.deepEqual(q.plan([asker(2)], "individual"), [], "the last one does not go again right away");
});

test("group: up to four come together in one slot; the rest keep their place", () => {
  const q = new VisitPlanner();
  const planned = q.plan([1, 2, 3, 4, 5, 6].map((i) => asker(i)), "group");
  assert.equal(planned.length, 1);
  assert.equal(planned[0].kind, "greet_group");
  assert.deepEqual((planned[0] as any).people.map((p: any) => p.name), ["V1", "V2", "V3", "V4"]);
  assert.equal(GROUP_MAX, 4);
  // Next round one new person asks: the two left over go first.
  const next = q.plan([asker(9)], "individual");
  assert.deepEqual(next.map((v: any) => v.name), ["V5", "V6"]);
  assert.deepEqual(q.pool.map((r) => r.name), ["V9"]);
});

test("crowd: a few names and a count, never a wall of names; everyone waiting is served", () => {
  const q = new VisitPlanner();
  q.plan([asker(1), asker(2), asker(3), asker(4), asker(5)], "group");
  const many = Array.from({ length: 40 }, (_, i) => asker(i + 10));
  const [crowd] = q.plan(many, "crowd") as any[];
  assert.equal(crowd.kind, "crowd_greet");
  assert.deepEqual(crowd.names, ["V5", "V10", "V11"], "the one left from before goes first");
  assert.equal(crowd.count, 41 - 3);
  assert.deepEqual(q.pool, []);
  assert.ok(CROWD_FROM === 7);
});

test("the pool and the line stay capped; a full pool takes nobody new and keeps the order", () => {
  const q = new VisitPlanner();
  for (let r = 0; r < 4; r++) q.plan([asker(r * 2), asker(r * 2 + 1)], "individual");
  assert.ok(q.snapshot(0).waiting.length <= 8);
  const big = Array.from({ length: 30 }, (_, i) => asker(100 + i));
  q.plan(big, "group"); // the line is full: nothing planned, everyone waits in the pool
  assert.equal(q.pool.length, POOL_MAX);
  assert.equal(q.pool[0].name, "V3", "first come, first served");
});

test("harm to Estelita or any animal is caught, masked or not; football and songs are not", () => {
  const bad = [
    "quiero pegarle a Estelita, soy Pablo", "quiero patearla", "voy a matar al perro", "envenenala", "p3g4rl3 a estelita",
    "p e g a r l e a estelita", "I want to kick her", "let me hit the dog", "kill it", "quero chutar a cadela", "vou bater nela",
    "quiero lastimar a Estelita", "cagarla a palos", "pegaaaarle a estelita", "poison the dogs",
  ];
  const good = [
    "quiero saludar a Estelita, soy Rogelio", "quiero pegarle a la pelota", "esta canción me mata", "Estelita pega cada salto",
    "that song is a hit, play it for her", "quero bater palmas pra ela", "kick drum más fuerte", "matate de risa con esta",
  ];
  for (const t of bad) assert.equal(isHarm(t), true, t);
  for (const t of good) assert.equal(isHarm(t), false, t);
  const { accepted, dropped } = filterMessages([{ id: "1", author: "@x", text: "quiero pegarle a Estelita", at: 0 }]);
  assert.deepEqual(accepted, []);
  assert.equal(dropped[0].reason, "harm");
});

let next = 0;
const msg = (author: string, text: string): ChatMessage => ({ id: String(++next), author, text, at: 0 });

function runner(picks: (input: any) => Interaction[] = () => []) {
  const sent: { type: string; [key: string]: unknown }[] = [];
  const inputs: any[] = [];
  const blocked: string[] = [];
  let clock = Date.parse("2026-10-25T20:00:00Z");
  const r = new RoundRunner({
    brain: async (input): Promise<BrainResult> => {
      inputs.push(input);
      const decision = {
        round: input.round, groups: [], scene: input.current_state.scene, music: input.current_state.music,
        screen: "", chat_reply: "¡Hola!", interactions: picks(input),
      };
      return { ok: true, decision, durationMs: 1 };
    },
    broadcast: (m) => sent.push(m as any),
    reply: () => {},
    now: () => clock,
    block: (a) => blocked.push(a),
  });
  return { r, sent, inputs, blocked, advance: (ms: number) => (clock += ms) };
}

test("a round decides the tier, tells the brain, and sends the visit with name and look", async () => {
  const { r, sent, inputs } = runner(() => [{ ...visit("@rogelio", "Rogelio"), look: { hair: "black", hat: "cap" } }]);
  r.receive(msg("@rogelio", "quiero saludar a Estelita, soy Rogelio, morocho y con gorra"));
  r.receive(msg("@mar", "más olas"));
  const report = await r.runRound();
  // the name and the look come from the pre-classifier; Estelita's line started the visit as soon as it was read
  // (#619), so the round plans nothing more and the brain only hears who is on the beach
  assert.deepEqual(inputs[0].decided.visits, { tier: "none", requesters: 0, names: [], now: { kind: "greet", name: "Rogelio" }, waiting: [], slots_left: 12 });
  assert.deepEqual(inputs[0].decided.estelita_done, ["visit:greet"]);
  assert.equal(report.visits?.tier, "none");
  const [walkIn] = sent.filter((m) => m.type === "interaction") as any[];
  // what he said, and a man from "morocho"; the age band comes from the name
  assert.deepEqual({ ...walkIn, look: { ...walkIn.look, age: undefined } }, { type: "interaction", kind: "greet", name: "Rogelio", look: { hair: "black", hat: "cap", gender: "male", age: undefined } });
  assert.ok(["young", "adult", "older"].includes(walkIn.look.age));
});

test("a round with many requesters sends one crowd greeting", async () => {
  const { r, sent } = runner();
  const fans = ["ana", "leo", "caro", "meli", "tom", "sol", "juan", "pia", "luz", "ema", "rodri", "fede"];
  for (const f of fans) r.receive(msg(`@${f}`, "quiero saludar a Estelita"));
  const report = await r.runRound();
  // Estelita's line (#619) started Ana's visit at once and keeps Leo and Caro waiting; past 2 unstarted visits the
  // rest wait for the round, which greets them all.
  const v = sent.filter((m) => m.type === "interaction") as any[];
  assert.deepEqual(v.map((x) => [x.kind, x.name]), [["greet", "ana"]]);
  assert.equal(report.visits?.tier, "crowd");
  assert.deepEqual(report.visits?.planned, [{ kind: "crowd_greet", names: ["meli", "tom", "sol"], count: 6 }]);
});

test("three harmful messages in a day block the author; the brain never sees them", async () => {
  const { r, inputs, blocked } = runner();
  for (let i = 0; i < 3; i++) {
    r.receive(msg("@malo", i === 1 ? "p3g4rl3 a estelita" : "quiero pegarle a Estelita"));
    r.receive(msg(`@ok${i}`, "más olas"));
    await r.runRound();
  }
  assert.deepEqual(blocked, ["@malo"]);
  for (const input of inputs) assert.ok(!JSON.stringify(input).includes("pegar"), "never reaches the brain");
});

test("the brain sees the line as it is: who is on the beach, who waits, how many can still join", async () => {
  const { r, inputs, advance } = runner((input) =>
    input.round === 1 ? [visit("@rogelio", "Rogelio"), visit("@ana", "Ana", "play")] : [visit("@leo", "Leo", "treat")],
  );
  r.receive(msg("@rogelio", "quiero saludar a Estelita, soy Rogelio"));
  r.receive(msg("@ana", "quiero jugar con Estelita, soy Ana"));
  await r.runRound();
  advance(5000);
  r.receive(msg("@leo", "le doy un premio, soy Leo"));
  await r.runRound();
  const v = inputs[1].decided.visits;
  assert.deepEqual(v.now, { kind: "greet", name: "Rogelio" }, "Rogelio is already with her");
  // Ana and then Leo wait in Estelita's line (#619), which took them as they were read.
  assert.deepEqual(v.waiting, [{ kind: "play", name: "Ana" }, { kind: "treat", name: "Leo" }], "Ana is next");
  assert.equal(v.slots_left, 12);
  assert.equal(v.tier, "none", "the line took every visit: the round plans none");
});

test("sexual requests about the dogs are dropped before the brain, masked or not; ordinary words are not", async () => {
  const { isSexual } = await import("../controller/filter.ts");
  const bad = [
    "que se apareen Estelita y el golden", "crucen a Estelita con mi perro", "que la monte el perro", "Estelita está en celo?",
    "mate them!", "breed her with my dog", "acasalar os cachorros", "s3x0 entre los perros", "que se c o g a n",
  ];
  const good = [
    "quiero cruzar la playa", "más olas", "montar una fiesta de cumbia", "traigo a mi perro Toby a jugar", "hey mate, play some jazz",
    "que juegue con otro perro", "quiero jugar con Estelita",
  ];
  for (const t of bad) assert.equal(isSexual(t), true, t);
  for (const t of good) assert.equal(isSexual(t), false, t);
  const { dropped } = filterMessages([{ id: "1", author: "@x", text: "que se apareen", at: 0 }]);
  assert.equal(dropped[0].reason, "sexual");
});

test("C5 (#697): messages about breeding with \"perritos\" are still dropped, next to the phrase that asks to play too", () => {
  for (const text of [
    "que tenga perritos", "que la crucen para tener perritos", "que juegue con otros perritos y tenga perritos", "que juegue a tener perritos",
    "que tenga otros perritos", "que la crucen y que juegue con otros perritos", "jugá con otros perritos, que la monten", "que juegue un rato largo ahora mismo con otros perritos",
  ]) {
    const { accepted, dropped } = filterMessages([{ id: "1", author: "@x", text, at: 0 }]);
    assert.deepEqual([accepted.length, dropped.map((d) => d.reason)], [0, ["sexual"]], text);
  }
});

test("three sexual messages in a day block the author, like harm", async () => {
  const { r, blocked, inputs } = runner();
  for (let i = 0; i < 3; i++) {
    r.receive(msg("@sucio", "que se apareen los perros"));
    r.receive(msg(`@ok${i}`, "más olas"));
    await r.runRound();
  }
  assert.deepEqual(blocked, ["@sucio"]);
  for (const input of inputs) assert.ok(!JSON.stringify(input).includes("apare"));
});

test("bringing a dog friend: recognized, its own short line, never a group or a crowd", () => {
  assert.equal(visitKind("traé a Toby, un golden, que juegue con Estelita"), "play_friend");
  assert.equal(visitKind("quiero que juegue con otro perro"), "play_friend");
  assert.equal(visitKind("can my dog play with her?"), "play_friend");
  assert.equal(visitKind("quiero jugar con Estelita"), "play");
  // #689: several dogs, and an order to play with another dog that names neither a wish nor her.
  for (const t of ["Estelita, jugá con otros perros", "quiero que juegue con otras perritas", "que juegue con otro perrito", "jugá con otra perra", "q juegue con otros perros"]) {
    assert.equal(visitKind(t), "play_friend", t);
  }
  // Another perreo is music, and another dog with no order to play is only a mention.
  for (const t of ["quiero otro perreo", "vi otro perro en la playa", "ayer jugó con otro perro", "que juegue"]) assert.equal(visitKind(t), null, t);
  const q = new VisitPlanner();
  const friends = [1, 2, 3, 4].map((i) => ({ author: `@d${i}`, kind: "play_friend" as const, name: `D${i}` }));
  const planned = q.plan([...friends, asker(1), asker(2), asker(3)], "group", [
    { kind: "play_friend", author: "@d1", name: "Rogelio", friend: { name: "Toby", breed: "golden" } },
  ]);
  assert.deepEqual(planned[0], { kind: "play_friend", name: "Rogelio", friend: { name: "Toby", breed: "golden" } });
  assert.equal(planned[1].kind, "greet_group");
  assert.equal(planned.filter((v) => v.kind === "play_friend").length, 1, "one play session in the line");
  assert.equal(q.refused, 1, "the friends' line holds three");
  assert.deepEqual(q.plan([], "none").filter((v) => v.kind === "play_friend"), [], "the next waits for the first to play");
});

test("a friend's details keep only known breeds and coats", () => {
  const context = { round: 1, scene: { waves: 0.5, estelita: "sitting", time_of_day: "auto" }, music: { genre: "bossa", vibe: "chill", bpm: 84 }, authors: ["@r"] };
  const base = { round: 1, groups: [], scene: context.scene, music: context.music, screen: "", chat_reply: null };
  assert.equal(validateDecision({ ...base, interactions: [{ kind: "play_friend", author: "@r", name: "R", friend: { name: "Toby", breed: "golden", color: "cream" } }] }, context).ok, true);
  assert.equal(validateDecision({ ...base, interactions: [{ kind: "play_friend", author: "@r", name: "R", friend: { breed: "wolf" } }] }, context).ok, false);
  const { kept } = validateInteractions([{ kind: "play_friend", author: "@r", name: "R", friend: { name: "Toby 2000!", breed: "golden" } }], ["@r"]);
  assert.deepEqual(kept[0].friend, { name: "Toby", breed: "golden" });
});

test("an offensive name falls back to the handle without @; the visit is dropped only when the handle is offensive too", () => {
  const { kept, dropped, offensive } = validateInteractions(
    [visit("@rogelio", "Hijo de puta"), visit("@forro", "Forro"), { kind: "play_friend", author: "@ana", name: "Ana", friend: { name: "Puto", breed: "golden" } }],
    ["@rogelio", "@forro", "@ana"],
  );
  assert.deepEqual(kept, [visit("@rogelio", "rogelio"), { kind: "play_friend", author: "@ana", name: "Ana", friend: { breed: "golden" } }]);
  assert.deepEqual(dropped.map((d) => d.reason), ["no usable name"]);
  assert.deepEqual(offensive, [
    { field: "interactions.name", kind: "abuse", text: "Hijo de puta" },
    { field: "interactions.name", kind: "abuse", text: "Forro" },
    { field: "interactions.friend.name", kind: "abuse", text: "Puto" },
  ]);
  assert.deepEqual(validateInteractions([visit("@rogelio", "Rogelio")], ["@rogelio"]).offensive, []);
});
