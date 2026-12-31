// Lightning near the beach, measured (#634): NOAA's GOES-19 Geostationary Lightning Mapper, public over HTTPS
// with no key (one netCDF-4 file every 20 s, `GLM-L2-LCFA`). Asked only while Open-Meteo's default reading says
// storm (controller/weather-check.ts). The URLs are built from the clock only, never from any input.
import * as hdf5 from "jsfive";

type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;

const BASE = "https://noaa-goes19.s3.amazonaws.com";
// The E2E stack points this at its fake; production never sets it.
const base = () => (process.env.FM_GLM_BASE || BASE).replace(/\/+$/, "");
export const BEACH = { latitude: -36.7167, longitude: -56.6833 };
export const RADIUS_KM = 30;
export const NEAR_KM = 10;
export const WINDOW_MS = 15 * 60 * 1000;
const EARTH_KM = 6371.0088;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const PARALLEL = 8;
// product_time counts seconds from 2000-01-01 12:00 UTC.
const EPOCH_MS = Date.UTC(2000, 0, 1, 12);
// GLM packs flash_time_offset_of_first_event as an unsigned 16-bit integer, seconds = raw × scale + offset. Its
// attributes sit in HDF5's dense storage, which jsfive does not read, so the documented packing is used.
const OFFSET_SCALE = 0.0003814756;
const OFFSET_ADD = -5;

// `flashes` within 30 km and `near` within 10 km, both limits inclusive, in the 15 minutes up to the ask.
export type SatelliteAnswer = { ok: true; flashes: number; near: number; newestEnd: number } | { ok: false; reason: "http" | "timeout" | "parse" | "empty" };
export type Flashes = { lat: ArrayLike<number>; lon: ArrayLike<number>; time: ArrayLike<number> };
export type GlmFile = { key: string; start: number; end: number };

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
function dayOfYear(d: Date): number {
  return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
}
const prefix = (d: Date) => `GLM-L2-LCFA/${d.getUTCFullYear()}/${pad(dayOfYear(d), 3)}/${pad(d.getUTCHours())}/`;

// The listings to read for the window ending at `now`: the current UTC hour, and the one before when the window
// crosses the hour.
export function listingUrls(now: number): string[] {
  const hours = [new Date(now)];
  const from = new Date(now - WINDOW_MS);
  if (prefix(from) !== prefix(hours[0])) hours.unshift(from);
  return hours.map((d) => `${base()}/?list-type=2&prefix=${encodeURIComponent(prefix(d)).replace(/%2F/g, "/")}`);
}

// "2026359230020" + tenth → ms since the epoch (year, day of the year, hour, minute, second, tenth).
function keyTime(s: string): number {
  const year = Number(s.slice(0, 4));
  const day = Number(s.slice(4, 7));
  const ms = Date.UTC(year, 0, day, Number(s.slice(7, 9)), Number(s.slice(9, 11)), Number(s.slice(11, 13))) + Number(s.slice(13, 14)) * 100;
  return ms;
}
const KEY = /^GLM-L2-LCFA\/\d{4}\/\d{3}\/\d{2}\/OR_GLM-L2-LCFA_G19_s(\d{14})_e(\d{14})_c\d{14}\.nc$/;

// The files of an S3 listing (keys matched strictly, anything else left out).
export function parseListing(xml: string): GlmFile[] {
  const out: GlmFile[] = [];
  for (const m of xml.matchAll(/<Key>([^<]{1,200})<\/Key>/g)) {
    const k = KEY.exec(m[1]);
    if (k) out.push({ key: m[1], start: keyTime(k[1]), end: keyTime(k[2]) });
  }
  return out;
}

// The great-circle distance from the beach, in km.
export function distanceKm(lat: number, lon: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat - BEACH.latitude) * rad;
  const dLon = (lon - BEACH.longitude) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(BEACH.latitude * rad) * Math.cos(lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

// The flashes within `radiusKm` of the beach and within the 15 minutes up to `now`, both limits inclusive.
export function countFlashes(f: Flashes, now: number, radiusKm = RADIUS_KM): number {
  let n = 0;
  for (let i = 0; i < f.lat.length; i++) {
    const t = f.time[i];
    if (!Number.isFinite(t) || t < now - WINDOW_MS || t > now) continue;
    if (distanceKm(f.lat[i], f.lon[i]) <= radiusKm) n += 1;
  }
  return n;
}

// One GLM file's flashes: centroid latitude and longitude, and the time of each flash's first event (ms).
export function readFlashes(buffer: ArrayBuffer): Flashes {
  const file = new hdf5.File(buffer, "glm.nc");
  const lat = file.get("flash_lat")?.value as ArrayLike<number> | undefined;
  const lon = file.get("flash_lon")?.value as ArrayLike<number> | undefined;
  const offsets = file.get("flash_time_offset_of_first_event")?.value as ArrayLike<number> | undefined;
  const productTime = file.get("product_time")?.value as unknown;
  const t0 = Array.isArray(productTime) || ArrayBuffer.isView(productTime) ? Number((productTime as ArrayLike<number>)[0]) : Number(productTime);
  if (!lat || !lon || !offsets || lat.length !== lon.length || lat.length !== offsets.length || !Number.isFinite(t0)) throw new Error("not a GLM file");
  const time = Array.from(offsets, (raw) => {
    const unsigned = raw < 0 ? raw + 65536 : raw;
    return Math.round(EPOCH_MS + (t0 + unsigned * OFFSET_SCALE + OFFSET_ADD) * 1000);
  });
  return { lat, lon, time };
}

async function limitedBody(res: Response): Promise<ArrayBuffer> {
  const length = Number(res.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_FILE_BYTES) throw new Error("too big");
  const body = await res.arrayBuffer();
  if (body.byteLength > MAX_FILE_BYTES) throw new Error("too big");
  return body;
}

// Lightning near the beach in the 15 minutes up to `now`. Only the files whose end time is inside the window are
// read, at most 8 at a time; a listing with none is `empty`. `files` keeps what was read from one ask to the next
// (#658): a file in it is not downloaded again, one out of the window is forgotten, and each goes in as soon as it is
// read, so an ask that fails or is cut leaves the next one less to do. The flashes are counted again every time,
// since the window moves over them.
export async function checkSatellite(fetcher: Fetch, now: number, signal?: AbortSignal, files: Map<string, Flashes> = new Map()): Promise<SatelliteAnswer> {
  const failed = (e: unknown): SatelliteAnswer => ({ ok: false, reason: signal?.aborted || (e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError" ? "timeout" : "http" });
  let listed: GlmFile[] = [];
  try {
    for (const url of listingUrls(now)) {
      const res = await fetcher(url, { signal });
      if (!res.ok) return { ok: false, reason: "http" };
      listed.push(...parseListing(await res.text()));
    }
  } catch (e) {
    return failed(e);
  }
  listed = listed.filter((f) => f.end >= now - WINDOW_MS && f.end <= now);
  const inWindow = new Set(listed.map((f) => f.key));
  for (const key of files.keys()) if (!inWindow.has(key)) files.delete(key);
  if (!listed.length) return { ok: false, reason: "empty" };
  const read = async ({ key }: GlmFile) => {
    const res = await fetcher(`${base()}/${key}`, { signal });
    if (!res.ok) throw new Error(`http ${res.status}`);
    const body = await limitedBody(res);
    try {
      files.set(key, readFlashes(body));
    } catch {
      throw Object.assign(new Error("parse"), { parse: true });
    }
  };
  const unread = listed.filter((f) => !files.has(f.key));
  try {
    for (let i = 0; i < unread.length; i += PARALLEL) await Promise.all(unread.slice(i, i + PARALLEL).map(read));
  } catch (e) {
    if ((e as { parse?: boolean }).parse) return { ok: false, reason: "parse" };
    return failed(e);
  }
  const count = (radiusKm: number) => [...inWindow].reduce((n, key) => n + countFlashes(files.get(key)!, now, radiusKm), 0);
  return { ok: true, flashes: count(RADIUS_KM), near: count(NEAR_KM), newestEnd: Math.max(...listed.map((f) => f.end)) };
}
