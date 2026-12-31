#!/usr/bin/env node
// `npm run library:name` (#501): names every library track that has none, in one Claude call (two when a name fails
// its checks), through the brain's engine and settings (controller/library-names.ts). Existing names are never
// touched, and it makes no call when every track has one. It prints ids, names and counts, never a prompt.
import { nameTracks, openNaming, printNaming } from "../controller/library-names.ts";

let naming;
try {
  naming = await openNaming(process.env);
} catch (err) {
  console.error(`library: ${err.message}`);
  process.exit(1);
}
const result = await nameTracks(naming.library, naming.brain, { storage: naming.storage, settings: naming.settings, engine: naming.engine });
printNaming(result);
await naming.close();
process.exit(0);
