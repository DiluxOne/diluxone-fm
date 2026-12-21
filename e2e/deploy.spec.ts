// Inicio shows the deploy (#584): infra/deploy.sh writes FM_RUN_DIR/deploy-status.json and the control center shows
// the commit on air and its title, when it went out, the last run's result and the pin, in a "Despliegue" card. With
// no file, or a file that does not match its schema, there is no card.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "./fixtures";
import { startStack, type Stack } from "./stack";
import { consoleErrors } from "./helpers/admin";

let stack: Stack;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  stack = await startStack("production");
});
test.afterAll(async () => stack?.stop());
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("stack.log", { body: stack.logs.join("\n"), contentType: "text/plain" });
});

const BASE = { commit: "bbbbbbb", previous: "aaaaaaa", title: "feat: the radio deploys itself (#584)", deployedAt: "2026-12-21T13:00:00Z", checkedAt: "2026-12-21T13:12:00Z", hold: null };

function status(value: unknown) {
  fs.writeFileSync(path.join(stack.runDir, "deploy-status.json"), typeof value === "string" ? value : JSON.stringify(value));
}

// Inicio opened afresh: the page reads the state, with the status file as it is now, when it loads.
async function card(page: Page) {
  await page.goto("about:blank");
  await page.goto(`${stack.controlUrl}/#/inicio`);
  await expect(page.locator('section.page[data-page="inicio"] #home-cards .card h2', { hasText: "Transmisión" })).toBeVisible();
  return page.locator("#home-cards .card", { has: page.locator("h2", { hasText: "Despliegue" }) });
}

test("C5: Inicio shows the deploy, the rollback and the pin from deploy.sh's status, and nothing without a valid one", async ({ page }) => {
  const errors = consoleErrors(page);
  // No status file: no card.
  fs.rmSync(path.join(stack.runDir, "deploy-status.json"), { force: true });
  await expect(await card(page)).toHaveCount(0);

  // A deploy: the commit and its title, when (10:00 in Argentina), and the result.
  status({ ...BASE, result: "deployed" });
  let deploy = await card(page);
  await expect(deploy).toBeVisible();
  await expect(deploy.locator(".badge")).toHaveText("Desplegado");
  await expect(deploy).toContainText("Al aire: bbbbbbb · feat: the radio deploys itself (#584).");
  await expect(deploy).toContainText(/Desplegado .*10:00/);
  await expect(deploy).not.toContainText("Fijado");

  // A rollback: the commit on air again and the one refused.
  status({ ...BASE, result: "rolled_back", commit: "aaaaaaa", previous: "bbbbbbb", title: "fix: an older commit", deployedAt: "2026-12-21T13:30:00Z" });
  deploy = await card(page);
  await expect(deploy.locator(".badge")).toHaveText("Revertido");
  await expect(deploy).toContainText("Al aire: aaaaaaa · fix: an older commit.");
  await expect(deploy).toContainText("bbbbbbb no pasó la prueba al aire");
  await expect(deploy).toContainText(/Desplegado .*10:30/);

  // A pin: held, with the ref.
  status({ ...BASE, result: "held", hold: "feat/523-vote-panel" });
  deploy = await card(page);
  await expect(deploy.locator(".badge")).toHaveText("Retenido");
  await expect(deploy).toContainText("Fijado en feat/523-vote-panel");

  // Nothing new.
  status({ ...BASE, result: "unchanged" });
  deploy = await card(page);
  await expect(deploy.locator(".badge")).toHaveText("Sin cambios");

  // A file that does not match the schema is no card, and its text never reaches the page.
  status({ ...BASE, result: "deployed", title: "<img src=x onerror=alert(1)>", extra: "x" });
  await expect(await card(page)).toHaveCount(0);
  status("not json");
  await expect(await card(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});
