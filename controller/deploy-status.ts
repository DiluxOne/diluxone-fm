// The deploy's status for Inicio (#584). infra/deploy.sh (root, 5 minutes after each run ends) writes FM_RUN_DIR/deploy-status.json:
// the commit on air and its subject, the commit before it, when it was deployed, the run's time and result, and the
// pin. The controller only reads it: one configured file (controller/paths.ts), never a path from a request, never a
// link, validated against schema/deploy-status.schema.json, null on any fault. Root never reads what the controller
// writes, so the deploy's events are recorded here: a `high` deploy_done or deploy_rolled_back, with the commits and
// the time only, once per deployedAt (checked against the newest stored event of that type, so a restart of the
// controller, which a deploy makes, records nothing twice). The event follows deployedAt, not this run's result: a
// deploy or rollback read only after the next run (unchanged or held) is still recorded, a rollback told by `refused`.
// A deployedAt older than the security log's 30 days is never recorded: its event was recorded and since purged, and
// recording it again would show an old deploy as a new one.
import fs from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import schema from "../schema/deploy-status.schema.json" with { type: "json" };
import type { SecurityEvent, SecurityInput } from "./security.ts";

export type DeployResult = "deployed" | "unchanged" | "rolled_back" | "held";
export type DeployStatus = { result: DeployResult; commit: string; previous: string | null; title: string; deployedAt: string | null; checkedAt: string; hold: string | null; refused: string | null };

const MAX_BYTES = 4096;
const validate = new Ajv2020({ allErrors: false }).compile(schema);

export function readDeployStatus(file: string): DeployStatus | null {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return validate(value) ? (value as DeployStatus) : null;
  } catch {
    return null;
  }
}

const MAX_AGE_MS = 30 * 86_400_000; // the security log's retention (SECURITY_MAX_DAYS in controller/storage.ts)

type Log = { latest(type: string): Promise<SecurityEvent | null>; record(e: SecurityInput): Promise<unknown> };

// A check to run every 30 s: records the status's deploy or rollback once; resolves to the event type it recorded, or
// null. One check at a time: a call while one is still reading or writing the records waits for it, so two overlapping
// ticks never record the same deploy twice.
export function deployEvents(o: { file: string; security: Log; now?: () => number }): () => Promise<string | null> {
  const now = o.now ?? Date.now;
  let running: Promise<unknown> = Promise.resolve();
  const once = async (): Promise<string | null> => {
    const status = readDeployStatus(o.file);
    if (!status?.deployedAt) return null;
    if (now() - Date.parse(status.deployedAt) > MAX_AGE_MS) return null;
    const type = status.refused ? "deploy_rolled_back" : "deploy_done";
    if ((await o.security.latest(type))?.details?.deployedAt === status.deployedAt) return null;
    await o.security.record({ type, severity: "high", details: { commit: status.commit, previous: status.previous, deployedAt: status.deployedAt } });
    return type;
  };
  return () => {
    const next = running.then(once, once);
    running = next.catch(() => {});
    return next;
  };
}
