// The read-only records API for the backoffice (shapes in docs/SPEC.md 4.6): security events, rounds, per-day
// stats, the admin audit log and the Listening room's tracks, filtered by Argentina days or months, with CSV for audits.
import type http from "node:http";
import { EVENT_TYPES, toCsv } from "./security.ts";
import type { Library } from "./library.ts";
import type { Storage } from "./storage.ts";

const ROUND_DETAIL = /^\/api\/rounds\/(\d{1,12})$/;
const TRACK_SHEET = /^\/api\/tracks\/(\d{1,12})\/sheet$/;
const BOM = "﻿"; // makes spreadsheets read the accents right

const params = (url: URL) => Object.fromEntries(url.searchParams) as Record<string, string>;

function csv(res: http.ServerResponse, filename: string, body: string) {
  res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" });
  res.end(`${BOM}${body}`);
}

// One row per day: the numbers of the daily summary (maps such as minutes per genre are left out).
function statsCsv(days: Record<string, any>[]): string {
  const keys = Object.keys(days[0] || {}).filter((k) => typeof days[0][k] === "number");
  return toCsv([["fecha", ...keys, "eventos_de_seguridad"], ...days.map((d) => [d.date, ...keys.map((k) => d[k]), d.security.total])]);
}

// Returns true when it answered the request.
// `library` (#485): a library track's rating is the manifest's, one per recorded track.
export async function handleRecords(route: string, url: URL, res: http.ServerResponse, storage: Storage, now: () => number = Date.now, library?: Pick<Library, "get">): Promise<boolean> {
  if (!route.startsWith("GET /api/")) return false;
  const path = route.slice(4);
  const json = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(data));
  const q = params(url);
  try {
    switch (path) {
      case "/api/security":
        json(200, { ...(await storage.security.page(q, now())), types: EVENT_TYPES });
        return true;
      case "/api/security.csv": {
        const range = await storage.security.page({ ...q, pageSize: 1 }, now());
        csv(res, `diluxone-fm-seguridad-${range.from}-a-${range.to}.csv`, await storage.security.csv(q, now()));
        return true;
      }
      case "/api/rounds":
        json(200, await storage.rounds(q, now()));
        return true;
      case "/api/stats":
        json(200, await storage.stats(q, now()));
        return true;
      case "/api/stats.csv": {
        const stats = await storage.stats(q, now());
        csv(res, `diluxone-fm-resumen-${stats.from}-a-${stats.to}.csv`, statsCsv(stats.days));
        return true;
      }
      case "/api/audit":
        json(200, await storage.auditPage(q, now()));
        return true;
      // Requests we don't cover, most asked first, and the catalog backlog (docs/SPEC.md 4.6).
      case "/api/uncovered":
        json(200, await storage.uncovered(q, now()));
        return true;
      case "/api/uncovered.csv": {
        const range = await storage.uncovered(q, now());
        csv(res, `diluxone-fm-pedidos-sin-cubrir-${range.from}-a-${range.to}.csv`, await storage.uncoveredCsv(q, now()));
        return true;
      }
      case "/api/backlog":
        json(200, { items: await storage.backlog() });
        return true;
      // "Lo entendió mal" cases, and the same as lines for tests/understanding/cases.jsonl.
      case "/api/review":
        json(200, { items: await storage.reviews() });
        return true;
      // The Listening room: every track that played, newest first, and each one's sheet for the player.
      case "/api/tracks": {
        const page = await storage.tracks(q);
        if (library) for (const t of page.items) if (t.libraryId) t.rating = library.get(t.libraryId)?.rating ?? null;
        json(200, page);
        return true;
      }
      // The demos' ratings (#372), for the samples that ship now.
      case "/api/demos":
        json(200, await storage.demoRatings());
        return true;
      case "/api/review.jsonl":
        res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "content-disposition": 'attachment; filename="diluxone-fm-casos-revisados.jsonl"', "cache-control": "no-store" });
        res.end((await storage.reviewsJsonl()) + "\n");
        return true;
    }
    const sheet = TRACK_SHEET.exec(path);
    if (sheet || path.startsWith("/api/tracks/")) {
      const found = sheet ? await storage.trackSheet(Number(sheet[1])) : null;
      if (found) json(200, found);
      else json(404, { error: "no such track" });
      return true;
    }
    const detail = ROUND_DETAIL.exec(path);
    if (detail || path.startsWith("/api/rounds/")) {
      const row = detail ? await storage.round(Number(detail[1])) : null;
      if (row) json(200, row);
      else json(404, { error: "no such round" });
      return true;
    }
  } catch (err) {
    if (err instanceof RangeError) {
      json(400, { error: err.message });
      return true;
    }
    throw err;
  }
  return false;
}
