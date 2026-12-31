// Finds a line in the Laboratorio's Actividad list (#646). Its rows are as helpers/lab.ts `activityLines` reads them.
import groupLog from "../../scene/group-log.js";

const SUMMARIES: Record<string, string> = groupLog.SUMMARIES;

// `kind`: the line's kind, when consecutive lines of it fold into a summary (scene/group-log.js). `before`: the rows
// read just before what brings the line.
export type Folded = { kind?: string; before?: string[] };

// The row that says `wanted`, or the one where its kind's lines folded ("Pasaron varias personas ×2"), else undefined.
// A summary counts only when that very row was not there `before`: an old one never stands in for a line that did not
// come, and one that grew is a new row (its count and its time changed).
export function findActivity(lines: string[], wanted: RegExp, { kind, before = [] }: Folded = {}): string | undefined {
  const said = lines.find((line) => wanted.test(line));
  if (said !== undefined || kind === undefined || !Object.hasOwn(SUMMARIES, kind)) return said;
  return lines.find((line) => line.includes(`${SUMMARIES[kind]} ×`) && !before.includes(line));
}
