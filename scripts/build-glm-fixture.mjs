// Writes the edge files of the lightning check from a recorded GOES-19 GLM file: the same netCDF-4 file with its
// first two flashes moved north of the beach (never beyond the distance, after float32 rounding) and every other one
// on the equator, far away. `edges` (#634, the default): 30 km and 31 km, both at the file's product_time. `near`
// (#658): 10 km at product_time and 11 km 20 s later. The tests never run this; run it once by hand:
//   node scripts/build-glm-fixture.mjs tests/fixtures/weather/glm-no-flash.nc tests/fixtures/weather/glm-edges.nc
//   node scripts/build-glm-fixture.mjs tests/fixtures/weather/glm-no-flash.nc tests/fixtures/weather/glm-near.nc near
// It rewrites each variable's one chunk in place (shuffle, then deflate, as the file stores it) and fixes the chunk's
// size in its B-tree; it refuses a file laid out otherwise.
import fs from "node:fs";
import zlib from "node:zlib";
import * as hdf5 from "jsfive";

const [input, output, kind = "edges"] = process.argv.slice(2);
if (!input || !output || !["edges", "near"].includes(kind)) throw new Error("usage: build-glm-fixture.mjs <recorded.nc> <out.nc> [edges|near]");
const bytes = Buffer.from(fs.readFileSync(input));
const open = (b) => new hdf5.File(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), "glm.nc");

const BEACH = { lat: -36.7167, lon: -56.6833 };
const KM_PER_DEG = (Math.PI / 180) * 6371.0088;
const LON = Math.fround(BEACH.lon);
// The haversine distance from the beach, as controller/glm.ts measures it.
function km(lat, lon) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat - BEACH.lat) * r) / 2) ** 2 + Math.cos(BEACH.lat * r) * Math.cos(lat * r) * Math.sin(((lon - BEACH.lon) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(a));
}
// The float32 latitude at `d` km north of the beach, nudged toward it so its distance is never above `d`.
function latAt(d) {
  const f = new Float32Array([BEACH.lat + d / KM_PER_DEG]);
  while (km(f[0], LON) > d) f[0] = Math.fround(f[0] - 4e-6); // more than one float32 step at this latitude
  return f[0];
}
// Raw unsigned offset of 0 s (GLM packs seconds = raw × 0.0003814756 − 5).
const AT_PRODUCT_TIME = Math.round(5 / 0.0003814756);
// 20 s, to the millisecond it is read at; not 65535, the usual fill value.
const AT_20_S = 65534;
// The first two flashes of each kind: km from the beach and raw time.
const FLASHES = { edges: [[30, AT_PRODUCT_TIME], [31, AT_PRODUCT_TIME]], near: [[10, AT_PRODUCT_TIME], [11, AT_20_S]] }[kind];

function shuffle(raw, size) {
  const n = raw.length / size;
  const out = Buffer.alloc(raw.length);
  for (let i = 0; i < n; i++) for (let b = 0; b < size; b++) out[b * n + i] = raw[i * size + b];
  return out;
}

function rewrite(name, fill, size) {
  const d = open(bytes).get(name);
  const length = d.shape[0];
  void d.value; // jsfive reads the chunk layout with the data
  const tree = d._dataobjects._chunk_address;
  if (bytes.toString("latin1", tree, tree + 4) !== "TREE" || bytes.readUInt16LE(tree + 6) !== 1) throw new Error(`${name}: not one chunk`);
  const key = tree + 24; // signature, type, level, entries, two sibling addresses
  const stored = bytes.readUInt32LE(key);
  const child = Number(bytes.readBigUInt64LE(key + 24));
  const chunk = zlib.inflateSync(bytes.subarray(child, child + stored));
  const raw = Buffer.alloc(chunk.length);
  const n = chunk.length / size;
  for (let i = 0; i < n; i++) fill(raw, i, i < length);
  const packed = zlib.deflateSync(shuffle(raw, size), { level: 9 });
  if (packed.length > stored) throw new Error(`${name}: the new chunk does not fit`);
  packed.copy(bytes, child);
  bytes.writeUInt32LE(packed.length, key);
}

const lat = FLASHES.map(([d]) => latAt(d));
rewrite("flash_lat", (b, i) => b.writeFloatLE(i < 2 ? lat[i] : 0, i * 4), 4);
rewrite("flash_lon", (b, i) => b.writeFloatLE(i < 2 ? LON : 0, i * 4), 4);
rewrite("flash_time_offset_of_first_event", (b, i) => b.writeUInt16LE(i < 2 ? FLASHES[i][1] : AT_PRODUCT_TIME, i * 2), 2);

const check = open(bytes);
console.log("km", km(lat[0], LON), km(lat[1], LON), "lat", Array.from(check.get("flash_lat").value.slice(0, 3)), "time raw", Array.from(check.get("flash_time_offset_of_first_event").value.slice(0, 2)));
fs.writeFileSync(output, bytes);
