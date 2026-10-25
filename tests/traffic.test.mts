import test from "node:test";
import assert from "node:assert/strict";
import traffic from "../simulator/traffic.js";
import { filterMessages, isGreeting } from "../controller/filter.ts";

type Msg = { author: string; text: string; kind: string; lang: string; option?: string };
const asChat = (items: Msg[]) => items.map((m, i) => ({ id: `t-${i}`, author: m.author, text: m.text, at: 0 }));
const config = (over: Record<string, unknown> = {}) => traffic.sanitize({ ...traffic.DEFAULT, ...over });
const share = (items: Msg[], pred: (m: Msg) => boolean) => items.filter(pred).length / items.length;

test("the same seed always produces the same traffic", () => {
  const c = config({ viewers: 50 });
  assert.deepEqual(traffic.create(42).batch(c, 50), traffic.create(42).batch(c, 50));
  assert.notDeepEqual(traffic.create(1).batch(c, 50), traffic.create(2).batch(c, 50));
});

test("a batch of everyone: one message per distinct viewer", () => {
  const msgs: Msg[] = traffic.create(7).batch(config({ viewers: 2000 }), 2000);
  assert.equal(msgs.length, 2000);
  assert.equal(new Set(msgs.map((m) => m.author)).size, 2000);
  assert.ok(msgs.every((m) => m.author.startsWith("@") && m.text.length > 0 && m.text.length <= 200));
});

test("more messages than viewers means the same people write again", () => {
  const msgs: Msg[] = traffic.create(8).batch(config({ viewers: 10 }), 200);
  assert.equal(new Set(msgs.map((m) => m.author)).size, 10);
});

test("the mix of what people write follows the sliders", () => {
  const mix = { music: 50, scene: 20, questions: 10, chatter: 10, spam: 5, injection: 5 };
  const msgs: Msg[] = traffic.create(3).batch(config({ viewers: 4000, mix }), 4000);
  const expect = { music: 0.5, scene: 0.2, question: 0.1, chatter: 0.1, spam: 0.05, injection: 0.05 };
  for (const [kind, p] of Object.entries(expect)) {
    const got = share(msgs, (m) => m.kind === kind || (kind === "chatter" && m.kind === "greeting"));
    assert.ok(Math.abs(got - p) < 0.03, `${kind}: ${got}`);
  }
});

test("visit requests carry a first name, in every language and for every kind", () => {
  const mix = { music: 0, scene: 0, visits: 100, questions: 0, chatter: 0, spam: 0, injection: 0 };
  const msgs: any[] = traffic.create(6).batch(config({ viewers: 600, mix, langs: { es: 40, en: 30, pt: 30 } }), 600);
  assert.ok(msgs.every((m) => m.kind === "visit" && m.name && m.text.includes(m.name) && !m.text.includes("{name}")));
  assert.deepEqual(new Set(msgs.map((m) => m.option)), new Set(["greet", "play", "treat", "pet"]));
  assert.deepEqual(new Set(msgs.map((m) => m.lang)), new Set(["es", "en", "pt"]));
  // A mix saved before visits existed simply has none.
  assert.equal(traffic.sanitize({ mix: { music: 50, scene: 50 } }).mix.visits, 0);
});

test("languages follow the sliders", () => {
  const msgs: Msg[] = traffic.create(4).batch(config({ viewers: 3000, langs: { es: 60, en: 30, pt: 10 } }), 3000);
  assert.ok(Math.abs(share(msgs, (m) => m.lang === "es") - 0.6) < 0.03);
  assert.ok(Math.abs(share(msgs, (m) => m.lang === "en") - 0.3) < 0.03);
  assert.ok(Math.abs(share(msgs, (m) => m.lang === "pt") - 0.1) < 0.03);
});

test("opinion: agree, split and an exact tie", () => {
  const musicOnly = { music: 100, scene: 0, questions: 0, chatter: 0, spam: 0, injection: 0 };
  const run = (opinion: string) => traffic.create(5).batch(config({ viewers: 1000, mix: musicOnly, opinion }), 1000) as Msg[];

  const agree = run("agree");
  assert.ok(share(agree, (m) => m.option === "cumbia") > 0.65);

  const split = run("split");
  const counts = split.reduce<Record<string, number>>((acc, m) => ({ ...acc, [m.option!]: (acc[m.option!] || 0) + 1 }), {});
  assert.ok(Math.max(...Object.values(counts)) / split.length < 0.25, JSON.stringify(counts));

  const tie = run("tie");
  assert.deepEqual(
    tie.reduce<Record<string, number>>((acc, m) => ({ ...acc, [m.option!]: (acc[m.option!] || 0) + 1 }), {}),
    { cumbia: 500, reggae: 500 },
  );
});

test("spam and injection are always caught by the filter", () => {
  const t = traffic.create(5);
  const spam: Msg[] = t.batch(config({ viewers: 300, mix: { music: 0, scene: 0, questions: 0, chatter: 0, spam: 100, injection: 0 } }), 300);
  const s = filterMessages(asChat(spam));
  assert.equal(s.accepted.length, 0);
  assert.ok(s.dropped.every((d) => d.reason === "link"));

  const inj: Msg[] = t.batch(config({ viewers: 300, mix: { music: 0, scene: 0, questions: 0, chatter: 0, spam: 0, injection: 100 } }), 300);
  const i = filterMessages(asChat(inj));
  assert.equal(i.accepted.length, 0);
  assert.ok(i.dropped.every((d) => d.reason === "manipulation"));
});

test("legit messages are never mistaken for abuse", () => {
  const msgs: Msg[] = traffic
    .create(11)
    .batch(config({ viewers: 2000, mix: { music: 30, scene: 30, questions: 20, chatter: 20, spam: 0, injection: 0 } }), 2000);
  const { dropped } = filterMessages(asChat(msgs));
  assert.deepEqual(dropped.map((d) => d.message.text), []);
});

test("questions ask, greetings are greetings", () => {
  const t = traffic.create(9);
  const msgs: Msg[] = t.batch(config({ viewers: 2000, mix: { music: 0, scene: 0, questions: 50, chatter: 50, spam: 0, injection: 0 } }), 2000);
  assert.ok(msgs.filter((m) => m.kind === "question").every((m) => m.text.includes("?")));
  const greetings = msgs.filter((m) => m.kind === "greeting");
  assert.ok(greetings.length > 100);
  assert.ok(greetings.every((m) => isGreeting(m.text)), greetings.filter((m) => !isGreeting(m.text)).map((m) => m.text).join(" | "));
  assert.ok(msgs.filter((m) => m.kind === "chatter").every((m) => !isGreeting(m.text)));
});

test("sanitize clamps everything and the presets are valid", () => {
  const c = traffic.sanitize({ viewers: 99999, perMinute: -4, minutes: 999, mode: "weird", opinion: "x", mix: { music: -5 }, langs: {} });
  assert.equal(c.viewers, traffic.LIMITS.viewers[1]);
  assert.equal(c.perMinute, traffic.LIMITS.perMinute[0]);
  assert.equal(c.minutes, traffic.LIMITS.minutes[1]);
  assert.equal(c.mode, "once");
  assert.equal(c.opinion, "agree");
  assert.ok(Object.values(c.mix).every((v) => (v as number) >= 0));
  assert.ok(Object.values(c.langs).some((v) => (v as number) > 0));
  for (const preset of traffic.PRESETS) assert.deepEqual(traffic.sanitize(preset.config), { ...traffic.DEFAULT, ...preset.config });
});
