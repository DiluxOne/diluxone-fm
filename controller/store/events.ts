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

export function recordSecurityEvent(e: SecurityInput): void {
  if (!recorder) return;
  const dropped = (err: unknown) => console.error(JSON.stringify({ securityEventDropped: e.type, error: String((err as Error)?.message ?? err).slice(0, 200) }));
  try {
    Promise.resolve(recorder.record(e)).catch(dropped);
  } catch (err) {
    dropped(err);
  }
}
