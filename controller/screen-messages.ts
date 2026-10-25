// "Mensajes en pantalla": the messages that rotate in the scene's bottom strip (scene/strip-messages.js has the
// defaults). Validation for the settings file: each item has its texts, an on/off, how often it comes and how
// long it stays. Texts go through the same checks as the screen line (no links, artists or promotion).
import stripMessages from "../scene/strip-messages.js";
import { screenTextProblem } from "./validation.ts";

export type ScreenMessage = {
  id: string;
  kind: "ai" | "tips" | "nap" | "custom";
  enabled: boolean;
  texts: string[]; // one, except the tips item, which rotates through all of them
  everySec: number;
  showSec: number;
};
export type ScreenMessages = { items: ScreenMessage[] };

export const SCREEN_LIMITS = stripMessages.LIMITS as { textMax: number; textsMax: number; itemsMax: number; everySec: [number, number]; showSec: [number, number] };
const ID = /^[a-z0-9-]{1,40}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

export const screenMessageDefaults = (): ScreenMessages => ({ items: stripMessages.defaults() as ScreenMessage[] });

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
    if (!stripMessages.KINDS.includes(m?.kind)) errors.push(`${at}.kind: ai, tips, nap or custom`);
    else if (stripMessages.BUILT_IN.includes(m.kind) && m.id !== m.kind) errors.push(`${at}.id: ${m.kind} keeps the id ${m.kind}`);
    else if (m.kind === "custom" && stripMessages.BUILT_IN.includes(m.id)) errors.push(`${at}.id: reserved`);
    if (typeof m?.enabled !== "boolean") errors.push(`${at}.enabled: true or false`);
    const [e0, e1] = SCREEN_LIMITS.everySec;
    if (!Number.isInteger(m?.everySec) || m.everySec < e0 || m.everySec > e1) errors.push(`${at}.everySec: whole seconds from ${e0} to ${e1}`);
    const [s0, s1] = SCREEN_LIMITS.showSec;
    if (!Number.isInteger(m?.showSec) || m.showSec < s0 || m.showSec > s1) errors.push(`${at}.showSec: whole seconds from ${s0} to ${s1}`);
    const max = m?.kind === "tips" ? SCREEN_LIMITS.textsMax : 1;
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
  return errors;
}
