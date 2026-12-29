// One hook for any module that sees something security-relevant (the chat filter, the harm filter, the brain,
// the control center): recordSecurityEvent({ type, severity?, author?, excerpt?, details? }). The radio's entry
// points connect it to the database (useSecurityLog); without that (unit tests, a script) it does nothing. It
// never throws: a security record must never stop the chat.
import type { SecurityInput } from "../security.ts";

type Recorder = { record(e: SecurityInput): unknown };
let recorder: Recorder | null = null;

export function useSecurityLog(log: Recorder | null): void {
  recorder = log;
}

// What a dropped event's log line says of the error: its name and code only, never the driver's message, which
// can carry the offending value, a user or a host.
function errorKind(err: unknown): string {
  const e = err as { name?: unknown; code?: unknown } | null;
  const name = typeof e?.name === "string" ? e.name : "Error";
  return typeof e?.code === "string" ? `${name} ${e.code}`.slice(0, 80) : name.slice(0, 80);
}

export function recordSecurityEvent(e: SecurityInput): void {
  if (!recorder) return;
  const dropped = (err: unknown) => console.error(JSON.stringify({ securityEventDropped: e.type, error: errorKind(err) }));
  try {
    Promise.resolve(recorder.record(e)).catch(dropped);
  } catch (err) {
    dropped(err);
  }
}
