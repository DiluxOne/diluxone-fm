// Shared by the Administración specs (e2e/admin-*.spec.ts, #460): the admin identity the audit records, the
// console errors a page shows, and the audit and the security log read back through the control center's API.
import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { ROOT, type Stack } from "../stack";

// The stack comes in through the emergency door (FM_ALLOW_LOCAL_UNTIL): the guard records its changes as "local".
export const ADMIN = "local";

// Seeds the records (e2e/helpers/records.mts) before the stack starts.
export const records = (...args: string[]) => execFileSync(process.execPath, ["e2e/helpers/records.mts", ...args], { cwd: ROOT, encoding: "utf8" });

// Every console error and uncaught page error from now on, as text.
export function consoleErrors(page: Page): string[] {
  const seen: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") seen.push(`console: ${msg.text()}`);
  });
  page.on("pageerror", (err) => seen.push(`pageerror: ${err.message}`));
  return seen;
}

// Today's audit entries for one action, newest first.
export async function audited(stack: Stack, action: string): Promise<{ actor: string; action: string; details: any; target: string | null }[]> {
  const res = await stack.get(`/api/audit?action=${encodeURIComponent(action)}&pageSize=200`);
  return res.data.items;
}

// The stored settings, as GET /api/config answers them.
export async function settings(stack: Stack): Promise<any> {
  return (await stack.config()).settings;
}
