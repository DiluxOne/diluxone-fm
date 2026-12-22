import { PGlite } from "@electric-sql/pglite";
let t0=Date.now();
const db = await PGlite.create();
console.log("create", Date.now()-t0);
await db.exec("create table a (id int)");
t0=Date.now(); const dump = await db.dumpDataDir("none"); console.log("dump", Date.now()-t0, dump.size);
t0=Date.now(); const d2 = await PGlite.create({ loadDataDir: dump }); await d2.query("select * from a"); console.log("load", Date.now()-t0);
t0=Date.now(); const d3 = await PGlite.create({ loadDataDir: dump }); await d3.query("select * from a"); console.log("load2", Date.now()-t0);
if (db.clone) { t0=Date.now(); const c = await db.clone(); await c.query("select * from a"); console.log("clone", Date.now()-t0); }
