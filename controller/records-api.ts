// The read-only records API for the backoffice (shapes in docs/SPEC.md 4.6): security events (and their CSV for
// audits), rounds, per-day stats and the admin audit log, filtered by Argentina days or months.
import type http from "node:http";
import { EVENT_TYPES } from "./security.ts";
import type { Storage } from "./storage.ts";

const ROUND_DETAIL = /^\/api\/rounds\/(\d{1,12})$/;

const params = (url: URL) => Object.fromEntries(url.searchParams) as Record<string, string>;

// Returns true when it answered the request.
export async function handleRecords(route: string, url: URL, res: http.ServerResponse, storage: Storage, now: () => number = Date.now): Promise<boolean> {
  if (!route.startsWith("GET /api/")) return false;
  const path = route.slice(4);
  const json = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(data));
  const q = params(url);
  try {
    switch (path) {
      case "/api/security":
        json(200, { ...storage.security.page(q, now()), types: EVENT_TYPES });
        return true;
      case "/api/security.csv": {
        const csv = storage.security.csv(q, now());
        const range = storage.security.page({ ...q, pageSize: 1 }, now());
        res.writeHead(200, {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="diluxone-fm-seguridad-${range.from}-a-${range.to}.csv"`,
          "cache-control": "no-store",
        });
        res.end(`﻿${csv}`); // the BOM makes spreadsheets read the accents right
        return true;
      }
      case "/api/rounds":
        json(200, storage.rounds(q, now()));
        return true;
      case "/api/stats":
        json(200, storage.stats(q, now()));
        return true;
      case "/api/audit":
        json(200, storage.auditPage(q, now()));
        return true;
    }
    const detail = ROUND_DETAIL.exec(path);
    if (detail) {
      const row = storage.round(Number(detail[1]));
      if (row) json(200, row);
      else json(404, { error: "no such round" });
      return true;
    }
    if (path.startsWith("/api/rounds/")) {
      json(404, { error: "no such round" });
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
