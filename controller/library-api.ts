// The control center's library routes (#485), behind the admin guard like every route: Administración > Sala de
// escucha lists the tracks by bucket ("Temas nuevos"), plays one in the page (pending ones too: the page only,
// never the scene or the stream), and approves, discards or rates it, each audited with who made it
// (library.approve, library.discard, library.rate). A track is reached only by its manifest id, never a path.
// #493: POST /api/library/batch changes the status of many tracks in one request, all or nothing, each changed track
// audited as its own entry (library.approve|discard|pending, with batch: true); POST /api/library/pending sends one
// approved or discarded track back to pending.
// #501: POST /api/library/rename gives a track its own name (or changes it), checked like every name
// (trackNameProblem: unique, no artist, song, link or promotion), audited as library.rename with the old and new name.
import type http from "node:http";
import type { AdminGuard, AdminIdentity } from "./admin-guard.ts";
import { bucketOf, libraryTitle, sendAudio, type Library, type LibraryStatus } from "./library.ts";
import type { Settings } from "./settings.ts";

export const LIBRARY_ACTIONS: Record<string, string> = {
  "POST /api/library/approve": "library.approve",
  "POST /api/library/discard": "library.discard",
  "POST /api/library/pending": "library.pending",
  "POST /api/library/rate": "library.rate",
  "POST /api/library/rename": "library.rename",
};
// The batch route audits each track it changes itself (control-server.ts keeps it out of the generic audit).
export const LIBRARY_BATCH = "POST /api/library/batch";
const BATCH_STATUS: Record<string, LibraryStatus> = { approve: "approved", discard: "discarded", pending: "pending" };
const STATUS_ACTION: Record<LibraryStatus, string> = { approved: "library.approve", discarded: "library.discard", pending: "library.pending" };
const AUDIO = /^\/api\/library\/([^/]+)\/audio$/;

export type LibraryRouteContext = {
  library?: Library;
  settings: () => Settings;
  guard?: AdminGuard;
  who: AdminIdentity;
  readBody: () => Promise<Record<string, any>>;
};

// What the page lists: no prompt, no provenance, no file path.
function listing(library: Library | undefined, settings: Settings) {
  const minApproved = settings.library.minApproved;
  if (!library) return { tracks: [], summary: {}, minApproved, error: null };
  const tracks = library.tracks().map((t) => ({
    id: t.id,
    name: t.name ?? null,
    genre: t.genre,
    vibe: t.vibe,
    bucket: bucketOf(t.genre, t.vibe),
    title: libraryTitle(t.genre, t.vibe),
    durationSeconds: t.durationSeconds,
    bpm: t.bpm,
    key: t.key,
    status: t.status,
    rating: t.rating,
    importedAt: t.importedAt,
  }));
  return { tracks, summary: library.summary(), minApproved, error: library.error() };
}

export async function handleLibrary(route: string, url: URL, req: http.IncomingMessage, res: http.ServerResponse, c: LibraryRouteContext): Promise<boolean> {
  const json = (status: number, data: unknown) => res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(data));
  if (route === "GET /api/library") {
    json(200, listing(c.library, c.settings()));
    return true;
  }
  const audio = req.method === "GET" || req.method === "HEAD" ? AUDIO.exec(url.pathname) : null;
  if (audio) {
    let id = "";
    try {
      id = decodeURIComponent(audio[1]);
    } catch {}
    const found = await c.library?.resolveChecked(id);
    if (!found) res.writeHead(404, { "cache-control": "no-store" }).end();
    else sendAudio(req, res, found.file);
    return true;
  }
  if (route === LIBRARY_BATCH) {
    const { action, ids } = await c.readBody();
    if (!c.library) return json(404, { error: "no library" }), true;
    const status = typeof action === "string" && Object.hasOwn(BATCH_STATUS, action) ? BATCH_STATUS[action] : null;
    if (!status) return json(400, { error: "action: approve, discard or pending" }), true;
    let changed: Awaited<ReturnType<Library["setStatusMany"]>>;
    try {
      changed = await c.library.setStatusMany(ids, status);
    } catch (err) {
      return json(400, { error: (err as Error).message }), true;
    }
    for (const { track, old } of changed) {
      await c.guard?.audit(c.who, STATUS_ACTION[status], { target: `library ${track.id}`, details: { id: track.id, old, status: track.status, batch: true } });
    }
    json(200, { changed: changed.length, unchanged: ids.length - changed.length, ...listing(c.library, c.settings()) });
    return true;
  }
  const action = LIBRARY_ACTIONS[route];
  if (!action) return false;
  const { id, rating, name } = await c.readBody();
  if (!c.library) {
    json(404, { error: "no library" });
    return true;
  }
  try {
    if (action === "library.rename") {
      const renamed = await c.library.rename(id, name);
      if (!renamed) return json(404, { error: "no such track" }), true;
      await c.guard?.audit(c.who, action, { target: `library ${renamed.track.id}`, details: { id: renamed.track.id, old: renamed.old, name: renamed.track.name } });
      json(200, { id: renamed.track.id, name: renamed.track.name, rating: renamed.track.rating, status: renamed.track.status });
      return true;
    }
    if (action === "library.rate") {
      const rated = await c.library.rate(id, rating === undefined ? null : rating);
      if (!rated) return json(404, { error: "no such track" }), true;
      await c.guard?.audit(c.who, action, { target: `library ${rated.track.id}`, details: { id: rated.track.id, old: rated.old, rating: rated.track.rating } });
      json(200, { id: rated.track.id, rating: rated.track.rating, status: rated.track.status });
      return true;
    }
    const changed = await (action === "library.approve" ? c.library.approve(id) : action === "library.pending" ? c.library.setStatus(id, "pending") : c.library.discard(id));
    if (!changed) return json(404, { error: "no such track" }), true;
    await c.guard?.audit(c.who, action, { target: `library ${changed.track.id}`, details: { id: changed.track.id, old: changed.old, status: changed.track.status } });
    json(200, { id: changed.track.id, rating: changed.track.rating, status: changed.track.status });
  } catch (err) {
    json(400, { error: (err as Error).message });
  }
  return true;
}
