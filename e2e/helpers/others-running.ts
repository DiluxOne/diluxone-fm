// How many of the run's other tests have not ended yet, for the music spec (#462, e2e/music.spec.ts): its silences are
// measured on the browser's audio thread, which the other workers' stacks starve, so it waits until it is alone. A
// Playwright reporter (playwright.config.ts) counts them in the runner's process and keeps the number in a file the
// workers read through FM_E2E_OTHERS_FILE. A project dependency would say the same, but it breaks --shard (#644).
// Pure but for that file, so tests/e2e-others-running.test.mts can check it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const OTHERS_ENV = "FM_E2E_OTHERS_FILE";
const MUSIC_PROJECT = "music";

type TestLike = { id: string; parent: { project(): { name: string } | undefined } };
type SuiteLike = { allTests(): TestLike[] };

export default class OthersRunning {
  #left = new Set<string>();
  #dir = "";
  #file = "";

  #others(test: TestLike): boolean {
    return test.parent.project()?.name !== MUSIC_PROJECT;
  }
  #write(): void {
    if (this.#file) fs.writeFileSync(this.#file, String(this.#left.size));
  }
  // The tests this run (or its --shard part) holds. Before any worker starts, so each one inherits the variable.
  onBegin(_config: unknown, suite: SuiteLike): void {
    this.#left = new Set(suite.allTests().filter((t) => this.#others(t)).map((t) => t.id));
    this.#dir = fs.mkdtempSync(path.join(os.tmpdir(), "diluxone-e2e-others-"));
    this.#file = path.join(this.#dir, "left");
    this.#write();
    process.env[OTHERS_ENV] = this.#file;
  }
  // A retry runs again: it counts until it ends again.
  onTestBegin(test: TestLike): void {
    if (this.#others(test) && !this.#left.has(test.id)) {
      this.#left.add(test.id);
      this.#write();
    }
  }
  onTestEnd(test: TestLike): void {
    if (this.#left.delete(test.id)) this.#write();
  }
  onEnd(): void {
    delete process.env[OTHERS_ENV];
    this.#file = "";
    if (this.#dir) fs.rmSync(this.#dir, { recursive: true, force: true });
  }
  printsToStdio(): boolean {
    return false;
  }
}

// How many other tests are left, 0 when nothing counts them (another reporter was asked for on the command line).
export function othersLeft(env: Record<string, string | undefined> = process.env): number {
  const file = env[OTHERS_ENV];
  if (!file) return 0;
  try {
    return Number(fs.readFileSync(file, "utf8")) || 0;
  } catch {
    return 0;
  }
}
