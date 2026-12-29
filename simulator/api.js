// Typed client for the control center's HTTP API: the records (docs/SPEC.md 4.6), costs and account (4.8) and the
// settings. Dates are Argentina days ("YYYY-MM-DD"); lists come newest first, paged.
(function () {
  /**
   * @typedef {{ id: number, at: number, time: string, day: string, round: number | null, skipped: string | null,
   *   mode: string, outcome: "ok" | "skipped" | "error", summary: string, messages: number, valid: number,
   *   filtered: number, greetings: number, filteredBy: Record<string, number>, brainMs: number | null,
   *   outputTokens: number | null, costUsd: number | null,
   *   tokens: { input: number, output: number, cacheRead: number, cacheCreation: number } | null,
   *   screen: string | null, chatReply: null, input: null,
   *   decision: { scene?: object, music?: object, screen?: string, trackTitle?: string } | null,
   *   groups: { label: string, votes: number, applied: boolean }[], errors: string[] }} RoundRecord
   * @typedef {{ id: number, at: number, time: string, type: string, label: string, severity: "info" | "warn" | "high",
   *   actor: string | null, message: string, excerpt: string | null, details: unknown }} SecurityEvent
   * @typedef {{ from: string, to: string, items: any[], total: number, page: number, pageSize: number }} Page
   * @typedef {{ from: string, to: string, days: any[], totals: Record<string, any>, top: { label: string, votes: number }[] }} Stats
   * @typedef {{ date: string, claude: { rounds_usd: number, composer_usd: number, equivalent_usd: number,
   *   limit_warnings: number, calls: { rounds: number, composer: number },
   *   tokens: { in: number, out: number, cache_read: number, cache_write: number } },
   *   infra_usd: number, infra_source: "entered" | "estimated", hours_on_air: number, total_usd: number }} CostDay
   * @typedef {{ from: string, to: string, days: CostDay[], month_to_date_usd: number, projected_month_usd: number,
   *   hours_on_air?: number, min_hours_for_rate?: number, cost_per_hour_usd?: number | null,
   *   budgets: { daily_usd: number, monthly_usd: number, stop_brain_at_budget: boolean },
   *   billing: "subscription" | "api" }} Costs
   * @typedef {{ id: number, at: number, time: string, number: number, title: string, genre: string, vibe: string, bpm: number,
   *   style: { key: string, mode: string, progression: string, grooves: number[], instruments: Record<string, string> } | null,
   *   profile: string | null, source: "claude" | "procedural", engine: string | null, model: string | null, brief: Record<string, unknown>,
   *   round: number | null, block: number | null, votes: Record<string, Record<string, number>>, costUsd: number,
   *   rating: number | null, ratedAt: number | null, plays: number, lastPlayedAt: number }} Track
   * @typedef {{ billing: "subscription" | "api", engine: "claude-code" | "api", allowed: ("api" | "subscription")[],
   *   credentials: { subscription: { present: boolean, name: string }, api: { present: boolean, name: string } } }} Account
   */
  const PAGE_SIZE = 25;
  // Rows per page: this browser's preference (Datos y retención > En este navegador, #531), 25 without one.
  const preferredPageSize = () => (window.FMUI && window.FMUI.prefs ? window.FMUI.prefs().rowsPerPage : PAGE_SIZE);
  // The settings' revision last read (#597): every settings save sends it back, and the server refuses a stale one.
  let rev = null;
  const noteRev = (data) => {
    if (data && typeof data.rev === "number") rev = data.rev;
  };

  async function get(url) {
    const res = await fetch(url, { headers: { accept: "application/json" } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `${res.status}`);
    noteRev(data);
    return data;
  }
  async function post(url, body) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = data.error || String(res.status);
      window.FMUI.toast(`No se pudo: ${error}`, "bad");
      return { ...data, error };
    }
    noteRev(data);
    return data;
  }
  const query = (params) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
    const s = q.toString();
    return s ? `?${s}` : "";
  };
  // A file the server builds (CSV): the browser downloads it with the server's name.
  function download(url) {
    const a = window.FMUI.el("a");
    a.href = url;
    a.download = "";
    a.click();
  }

  window.FMAPI = {
    PAGE_SIZE,
    get,
    post,
    download,
    config: () => get("/api/config"),
    settings: (patch) => post("/api/settings", { ...patch, rev }),
    // The live stream's snapshots and settings pushes carry the revision too (simulator/live-events.js).
    noteRev,
    rev: () => rev,
    dev: (command) => post("/api/dev", command),
    /** @returns {Promise<Page>} items: RoundRecord[] */
    rounds: ({ from, to, outcome, q, page = 1, pageSize = preferredPageSize() } = {}) => get(`/api/rounds${query({ from, to, outcome, q, page, pageSize })}`),
    /** @returns {Promise<RoundRecord>} */
    round: (id) => get(`/api/rounds/${encodeURIComponent(id)}`),
    /** @returns {Promise<Page & { types: Record<string, { severity: string, label: string }> }>} items: SecurityEvent[] */
    security: ({ from, to, type, severity, q, page = 1, pageSize = preferredPageSize() } = {}) => get(`/api/security${query({ from, to, type, severity, q, page, pageSize })}`),
    securityCsv: ({ from, to, type, severity, q }) => `/api/security.csv${query({ from, to, type, severity, q })}`,
    /** @returns {Promise<Stats>} */
    stats: ({ from, to }) => get(`/api/stats${query({ from, to })}`),
    statsCsv: ({ from, to }) => `/api/stats.csv${query({ from, to })}`,
    /** @returns {Promise<Costs>} */
    costs: ({ from, to }) => get(`/api/costs${query({ from, to })}`),
    costsCsv: ({ from, to }) => `/api/costs.csv${query({ from, to })}`,
    setBudgets: (budgets) => post("/api/costs/budgets", budgets),
    /** @returns {Promise<Account>} */
    account: () => get("/api/account"),
    setAccount: (billing) => post("/api/account", { billing, confirm: true }),
    /** @returns {Promise<{ from: string, to: string, items: Uncovered[] }>} requests we don't cover, most asked first */
    uncovered: ({ from, to }) => get(`/api/uncovered${query({ from, to })}`),
    uncoveredCsv: ({ from, to }) => `/api/uncovered.csv${query({ from, to })}`,
    /** @returns {Promise<{ items: BacklogItem[] }>} */
    backlog: () => get("/api/backlog"),
    promote: (kind, name) => post("/api/uncovered/promote", { kind, name }),
    setBacklogStatus: (id, status) => post("/api/backlog/status", { id, status }),
    /** @returns {Promise<{ items: Track[], total: number, page: number, pageSize: number }>} the Listening room, newest first */
    /** @returns {Promise<{ tracks: { id: string, name: string | null, genre: string, vibe: string, bucket: string, title: string, durationSeconds: number, status: string, rating: number | null }[], summary: Record<string, { approved: number, pending: number, discarded: number }>, minApproved: number, error: string | null }>} the library (#485) */
    library: () => get("/api/library"),
    /** the page-only player's source for a library track, by its id */
    libraryAudio: (id) => `/api/library/${encodeURIComponent(id)}/audio`,
    /** approve, discard or send back to pending ("approve", "discard", "pending") a library track */
    libraryStatus: (id, action) => post(`/api/library/${action === "approve" ? "approve" : action === "pending" ? "pending" : "discard"}`, { id }),
    /** #493: one status for many library tracks, all or nothing; answers { changed, unchanged } and the listing */
    libraryBatch: (action, ids) => post("/api/library/batch", { action, ids }),
    /** a library track's rating, 1 to 5 or null */
    rateLibrary: (id, rating) => post("/api/library/rate", { id, rating }),
    /** #501: a library track's own name; answers { id, name } or { error } with the reason */
    renameLibrary: (id, name) => post("/api/library/rename", { id, name }),
    tracks: ({ page = 1, pageSize = preferredPageSize() } = {}) => get(`/api/tracks${query({ page, pageSize })}`),
    /** @returns {Promise<object>} the track's sheet, for the player */
    trackSheet: (id) => get(`/api/tracks/${encodeURIComponent(id)}/sheet`),
    /** 1 to 5, or null to clear it */
    rateTrack: (id, rating) => post("/api/tracks/rate", { id, rating }),
    /** @returns {Promise<{ samples: string, items: { genre: string, style: string | null, rating: number, ratedAt: number }[] }>} the demos' ratings */
    demos: () => get("/api/demos"),
    /** a demo's rating (its genre, its style or null), 1 to 5, or null to clear it */
    rateDemo: (genre, style, rating) => post("/api/demos/rate", { genre, style, rating }),
    /** @returns {Promise<{ items: ReviewCase[] }>} "Lo entendió mal" */
    reviews: () => get("/api/review"),
    reviewsJsonl: () => "/api/review.jsonl",
    addReview: (item) => post("/api/review", item),
    deleteReview: (id) => post("/api/review/delete", { id }),
  };
})();
