// "Mensajes en pantalla": the messages that rotate in the scene's bottom strip (scene/strip-messages.js has the
// defaults). Validation for the settings file: each item has its texts, an on/off, how often it comes and how
// long it stays. Texts go through the same checks as the screen line (no links, artists or promotion). The weather
// is not one of them: it is a fixed line under the live pill (#437). #443's activity kinds: playing and vote are built
// from live data, howto has editable texts like the tips, and greetings, visits and reply only switch their line on
// or off and say how long it stays (a greeting bubble at least 8 s).
import stripMessages from "../scene/strip-messages.js";
import votePanel from "../scene/vote-panel.js";
import { screenTextProblem } from "./validation.ts";

export type ScreenMessage = {
  id: string;
  kind: "ai" | "tips" | "nap" | "playing" | "vote" | "howto" | "greetings" | "invite" | "visits" | "reply" | "custom";
  enabled: boolean;
  texts: string[]; // one, except the tips item, which rotates through all of them
  everySec: number;
  showSec: number;
  firstSec?: number; // the invite kind only (#530): the first invitation after the scene starts
  quietSec?: number; // the invite kind only: how long the greeting bubbles stay quiet before one shows
};
// The vote panel's moments (#515, scene/vote-panel.js): each on or off with its seconds.
export type PanelMoment = { enabled: boolean; sec: number };
export type PanelMoments = { open: PanelMoment; moved: PanelMoment; beforeClose: PanelMoment; result: PanelMoment };
export type BandKind = "playing" | "vote" | "howto";
// The band's text size (#564): normal 24 px, large 28 px (the default), xlarge 32 px.
export type BandSize = "normal" | "large" | "xlarge";
// `order`: the activity kinds the band cycles through when nothing else is due, and the order the due ones go first.
export type ScreenMessages = { items: ScreenMessage[]; panel: PanelMoments; order: BandKind[]; size: BandSize };
const SIZES = stripMessages.SIZES as BandSize[];
const MOMENTS = votePanel.MOMENTS as (keyof PanelMoments)[];
const ORDER = stripMessages.ORDER as BandKind[];

export const SCREEN_LIMITS = stripMessages.LIMITS as {
  textMax: number;
  textsMax: number;
  itemsMax: number;
  everySec: [number, number];
  showSec: [number, number];
  showSecOf: Record<string, [number, number]>;
  firstSec: [number, number];
  quietSec: [number, number];
};
const ID = /^[a-z0-9-]{1,40}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

export const screenMessageDefaults = (): ScreenMessages => ({
  items: stripMessages.defaults() as ScreenMessage[],
  panel: votePanel.defaults() as PanelMoments,
  order: ORDER.slice(),
  size: stripMessages.SIZE_DEFAULT as BandSize,
});

// A list saved before #515 gets the panel's moments and the band's order from the defaults, and one saved before #564
// the band's size, so the file still loads.
// The value is left as it is when it is not a list.
export function withPanel(value: any): { value: any; added: string[] } {
  if (!Array.isArray(value?.items)) return { value, added: [] };
  const d = screenMessageDefaults();
  const added = (["panel", "order", "size"] as const).filter((k) => value[k] === undefined);
  if (!added.length) return { value, added };
  return { value: { ...value, ...Object.fromEntries(added.map((k) => [k, d[k]])) }, added };
}

function validatePanel(panel: any, errors: string[]): void {
  if (!panel || typeof panel !== "object" || Array.isArray(panel) || Object.keys(panel).sort().join() !== [...MOMENTS].sort().join()) {
    errors.push(`screenMessages.panel: open, moved, beforeClose and result, each on or off with its seconds`);
    return;
  }
  for (const k of MOMENTS) {
    const m = panel[k];
    const at = `screenMessages.panel.${k}`;
    if (!m || typeof m !== "object" || Array.isArray(m) || Object.keys(m).sort().join() !== "enabled,sec") {
      errors.push(`${at}: enabled and sec`);
      continue;
    }
    if (typeof m.enabled !== "boolean") errors.push(`${at}.enabled: true or false`);
    const [s0, s1] = votePanel.secRange(k) as [number, number];
    if (!Number.isInteger(m.sec) || m.sec < s0 || m.sec > s1) errors.push(`${at}.sec: whole seconds from ${s0} to ${s1}`);
  }
}

function validateOrder(order: any, errors: string[]): void {
  const ok = Array.isArray(order) && order.length === ORDER.length && ORDER.every((k) => order.includes(k));
  if (!ok) errors.push(`screenMessages.order: ${ORDER.slice(0, -1).join(", ")} and ${ORDER.at(-1)}, each once`);
}

// A text over the limit, shortened where a word ends (#373: saved under the old 110-character limit): no ellipsis
// and no dangling separator; one word longer than the limit is cut at it.
export function shortenScreenText(text: string, max = SCREEN_LIMITS.textMax): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1).search(/\s\S*$/);
  const head = cut > 0 ? text.slice(0, cut) : text.slice(0, max);
  return head.replace(/[\s,;:·–-]+$/, "") || text.slice(0, max);
}

export type ShortenedText = { id: string; index: number; max: number; from: string; to: string };

// Every text over the limit shortened, and what changed. The list is left as it is when it is not one.
export function shortenScreenMessages(value: any): { value: any; shortened: ShortenedText[] } {
  const shortened: ShortenedText[] = [];
  if (!Array.isArray(value?.items)) return { value, shortened };
  const items = value.items.map((m: any) => {
    if (!Array.isArray(m?.texts)) return m;
    const texts = m.texts.map((t: unknown, index: number) => {
      if (typeof t !== "string" || t.length <= SCREEN_LIMITS.textMax) return t;
      const to = shortenScreenText(t);
      shortened.push({ id: String(m.id), index, max: SCREEN_LIMITS.textMax, from: t, to });
      return to;
    });
    return { ...m, texts };
  });
  return { value: shortened.length ? { ...value, items } : value, shortened };
}

// Kinds the strip no longer has: #435's weather message, a fixed line under the live pill since #437.
const RETIRED_KINDS = ["weather"];

// A list saved with a retired kind's item loses that item, so the file still loads instead of failing on an unknown
// kind; only the kind decides, so a custom item someone named "weather" stays. The list is left as it is when it is
// not one.
export function withoutRetired(value: any): { value: any; dropped: string[] } {
  if (!Array.isArray(value?.items)) return { value, dropped: [] };
  const retired = (m: any) => RETIRED_KINDS.includes(m?.kind);
  const dropped = value.items.filter(retired).map((m: any) => String(m.id));
  if (!dropped.length) return { value, dropped };
  return { value: { ...value, items: value.items.filter((m: any) => !retired(m)) }, dropped };
}

// A list saved before a built-in item existed gets it from the defaults, after its own items, so
// the file still loads instead of failing "cannot be removed". The list is left as it is when it is not one.
export function withBuiltIns(value: any): { value: any; added: string[] } {
  if (!Array.isArray(value?.items)) return { value, added: [] };
  const have = new Set(value.items.map((m: any) => m?.id));
  const missing = screenMessageDefaults().items.filter((m) => !have.has(m.id));
  if (!missing.length) return { value, added: [] };
  return { value: { ...value, items: [...value.items, ...missing] }, added: missing.map((m) => m.id) };
}

// A how-to line saved as an old default (#486: "Escribí un género…" before the closed vote) becomes its new default;
// a text an admin wrote stays. The list is left as it is when it is not one.
export function withHowto(value: any): { value: any; replaced: number } {
  if (!Array.isArray(value?.items)) return { value, replaced: 0 };
  let replaced = 0;
  const legacy: Record<string, string> = stripMessages.LEGACY_HOWTO;
  const items = value.items.map((m: any) => {
    if (m?.kind !== "howto" || !Array.isArray(m.texts)) return m;
    const texts = m.texts.map((t: unknown) => (typeof t === "string" && Object.hasOwn(legacy, t) ? (replaced++, legacy[t]) : t));
    return { ...m, texts };
  });
  return replaced ? { value: { ...value, items }, replaced } : { value, replaced };
}

export function validateScreenMessages(value: any): string[] {
  const errors: string[] = [];
  const items = value?.items;
  if (!Array.isArray(items) || items.length > SCREEN_LIMITS.itemsMax) return [`screenMessages.items: up to ${SCREEN_LIMITS.itemsMax} messages`];
  const ids = new Set<string>();
  items.forEach((m: any, i: number) => {
    const at = `screenMessages.items[${i}]`;
    if (!m || typeof m.id !== "string" || !ID.test(m.id)) errors.push(`${at}.id: lowercase letters, digits and dashes`);
    else if (ids.has(m.id)) errors.push(`${at}.id: repeated`);
    else ids.add(m.id);
    if (!stripMessages.KINDS.includes(m?.kind)) errors.push(`${at}.kind: ${stripMessages.KINDS.slice(0, -1).join(", ")} or custom`);
    else if (stripMessages.BUILT_IN.includes(m.kind) && m.id !== m.kind) errors.push(`${at}.id: ${m.kind} keeps the id ${m.kind}`);
    else if (m.kind === "custom" && stripMessages.BUILT_IN.includes(m.id)) errors.push(`${at}.id: reserved`);
    if (typeof m?.enabled !== "boolean") errors.push(`${at}.enabled: true or false`);
    const [e0, e1] = SCREEN_LIMITS.everySec;
    if (!Number.isInteger(m?.everySec) || m.everySec < e0 || m.everySec > e1) errors.push(`${at}.everySec: whole seconds from ${e0} to ${e1}`);
    const [s0, s1] = stripMessages.showRange(m?.kind);
    if (!Number.isInteger(m?.showSec) || m.showSec < s0 || m.showSec > s1) errors.push(`${at}.showSec: whole seconds from ${s0} to ${s1}`);
    // The invitations to greet (#530): when the first one comes, and the quiet it waits for; no other kind has them.
    for (const field of ["firstSec", "quietSec"] as const) {
      const [lo, hi] = SCREEN_LIMITS[field];
      if (m?.kind === "invite") {
        if (!Number.isInteger(m[field]) || m[field] < lo || m[field] > hi) errors.push(`${at}.${field}: whole seconds from ${lo} to ${hi}`);
      } else if (m && m[field] !== undefined) errors.push(`${at}.${field}: only the invite message has it`);
    }
    if (stripMessages.NO_TEXT.includes(m?.kind)) {
      if (!Array.isArray(m.texts) || m.texts.length) errors.push(`${at}.texts: no text, the ${m.kind} message has no stored text`);
      return;
    }
    const max = stripMessages.MANY_TEXTS.includes(m?.kind) ? SCREEN_LIMITS.textsMax : 1;
    if (!Array.isArray(m?.texts) || m.texts.length < 1 || m.texts.length > max) errors.push(`${at}.texts: ${max === 1 ? "one text" : `1 to ${max} texts`}`);
    else
      m.texts.forEach((t: unknown, j: number) => {
        if (typeof t !== "string" || !t.trim()) return void errors.push(`${at}.texts[${j}]: empty`);
        if (t !== t.trim() || CONTROL.test(t)) return void errors.push(`${at}.texts[${j}]: no line breaks or spaces at the ends`);
        if (t.length > SCREEN_LIMITS.textMax) return void errors.push(`${at}.texts[${j}]: at most ${SCREEN_LIMITS.textMax} characters`);
        const problem = screenTextProblem(t);
        if (problem) errors.push(`${at}.texts[${j}]: ${problem}`);
      });
  });
  for (const id of stripMessages.BUILT_IN) if (!ids.has(id)) errors.push(`screenMessages.items: the ${id} message cannot be removed`);
  // The panel's moments and the band's order (#515): the settings always carry them (mergeSettings fills them from the
  // current ones, a file saved before them gets the defaults); a bare list is checked for its items only.
  if (value?.panel !== undefined) validatePanel(value.panel, errors);
  if (value?.order !== undefined) validateOrder(value.order, errors);
  // The band's size (#564): one of a closed list.
  if (value?.size !== undefined && !SIZES.includes(value.size)) errors.push(`screenMessages.size: ${SIZES.slice(0, -1).join(", ")} or ${SIZES.at(-1)}`);
  const extra = Object.keys(value || {}).filter((k) => !["items", "panel", "order", "size"].includes(k));
  if (extra.length) errors.push(`screenMessages: items, panel, order and size only (not ${extra.join(", ")})`);
  return errors;
}
