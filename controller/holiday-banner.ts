// The holiday banner's setting (#691): `holidayBanner` in the station's settings. Its limits, colors, defaults and days
// are the scene's own (scene/holiday-banner.js, #690); here, what is refused and why, in the words the admin reads.
import rules from "../scene/holiday-banner.js";
import { screenTextProblem } from "./validation.ts";

export type HolidayBanner = { enabled: boolean; texts: string[]; color: "dorado" | "celeste" | "rosa" | "verde"; from: string; to: string };
export const holidayBannerDefaults = (): HolidayBanner => rules.defaults() as HolidayBanner;

const KEYS = Object.keys(rules.defaults());
const LINE_BREAK = /[\p{Cc}\p{Zl}\p{Zp}]/u; // and any other control character
const isDay = (day: unknown) => day !== "" && rules.check({ ...rules.defaults(), from: day });

// screenTextProblem's answers in Spanish, and a general sentence for any it may give later.
export function textProblemInSpanish(problem: string): string {
  if (problem === "contains a link") return "tiene un enlace";
  if (problem.startsWith("names ")) return `nombra a ${problem.slice("names ".length)}, y en pantalla no se nombran artistas`;
  if (problem.startsWith("promotes ")) return "promociona el canal o pide suscribirse, likes o que lo sigan";
  return "dice algo que no puede salir en pantalla";
}

function textProblem(text: unknown): string | null {
  if (typeof text !== "string") return "no es un texto";
  if (!text.trim()) return "está vacío";
  if (text !== text.trim() || LINE_BREAK.test(text)) return "tiene saltos de línea o espacios en las puntas";
  if (text.length > rules.LIMITS.textMax) return `tiene ${text.length} caracteres, el máximo es ${rules.LIMITS.textMax}`;
  const problem = screenTextProblem(text);
  return problem && textProblemInSpanish(problem);
}

// Every problem of a banner, none when it may be saved. Off, its texts and days may be empty; on, it needs at least one
// text and both days.
export function holidayBannerErrors(value: unknown): string[] {
  const errors: string[] = [];
  const say = (sentence: string) => void errors.push(`Cartel de fiesta: ${sentence}`);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    say("llegó vacío o con otra forma");
    return errors;
  }
  const { enabled, texts, color, from, to } = value as Record<string, unknown>;
  if (Object.keys(value).some((key) => !KEYS.includes(key))) say("llegó un dato que el cartel no tiene");
  if (typeof enabled !== "boolean") say("falta decir si está prendido o apagado");
  if (!Array.isArray(texts)) say("los textos tienen que ser una lista");
  else if (texts.length > rules.LIMITS.textsMax) say(`hay ${texts.length} textos, el máximo es ${rules.LIMITS.textsMax}`);
  else {
    if (enabled === true && texts.length < rules.LIMITS.textsMin) say("para prenderlo falta al menos un texto");
    texts.forEach((text, i) => {
      const problem = textProblem(text);
      if (problem) say(`el texto ${i + 1} ${problem}`);
    });
  }
  if (!rules.COLORS.includes(color as string)) say(`el color tiene que ser ${rules.COLORS.slice(0, -1).join(", ")} o ${rules.COLORS.at(-1)}`);
  for (const [name, day] of [["primer", from], ["último", to]] as const) {
    if (day === "") {
      if (enabled === true) say(`para prenderlo falta el ${name} día`);
    } else if (!isDay(day)) say(`el ${name} día no es una fecha que exista`);
  }
  if (isDay(from) && isDay(to) && (to as string) < (from as string)) say("el último día es anterior al primero");
  return errors;
}
