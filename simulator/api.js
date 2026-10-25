// Typed client for the control center's HTTP API. The history APIs (rounds, security, stats, costs, account)
// come from the data store; while a route is not there yet (404) the client answers from a stub built with what
// the page already has, and marks the result `stub: true` so the page says so.
(function () {
  /**
   * @typedef {{ id: string, at: number, round: number | null, skipped: string | null, mode: string,
   *   messages: number, valid: number, filtered: number, greetings: number, brainMs: number | null,
   *   outputTokens: number | null, costUsd: number | null, screen: string | null, chatReply: string | null,
   *   input: unknown, decision: unknown, errors: string[] }} RoundRecord
   * @typedef {{ id: string, at: number, type: string, severity: "info" | "warn" | "high", actor: string,
   *   message: string, details: unknown }} SecurityEvent
   * @typedef {{ items: any[], total: number, page: number, pageSize: number, stub?: boolean }} Page
   * @typedef {{ from: string, to: string, days: any[], totals: Record<string, any>, top: { label: string, votes: number }[], stub?: boolean }} Stats
   * @typedef {{ date: string, claude: { rounds_usd: number, composer_usd: number,
   *   tokens: { in: number, out: number, cache_read: number, cache_write: number }, equivalent_usd: number,
   *   limit_warnings: number }, infra_usd: number, total_usd: number }} CostDay
   * @typedef {{ days: CostDay[], month_to_date_usd: number, projected_month_usd: number,
   *   budgets: { daily_usd: number | null, monthly_usd: number | null, stop_brain_at_budget?: boolean },
   *   billing?: "subscription" | "api", hours_on_air?: number, stub?: boolean }} Costs
   * @typedef {{ billing: "subscription" | "api", credentials: { subscription: { present: boolean, name: string },
   *   api: { present: boolean, name: string } }, stub?: boolean }} Account
   */
  const PAGE_SIZE = 25;
  const reports = []; // the rounds the page has seen (SSE), for the Registros stub
  const REPORTS_MAX = 300;

  async function get(url) {
    const res = await fetch(url);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.json();
  }
  async function post(url, body) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = res.status === 404 ? "todavía no disponible" : data.error || String(res.status);
      window.FMUI.toast(`No se pudo: ${error}`, "bad");
      return { ...data, error };
    }
    return data;
  }
  const query = (params) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
    const s = q.toString();
    return s ? `?${s}` : "";
  };
  const { ymd } = window.FMUI;
  const inRange = (at, from, to) => (!from || ymd(at) >= from) && (!to || ymd(at) <= to);

  /** @returns {RoundRecord} */
  function toRecord(r) {
    return {
      id: `${r.at}-${r.round || "s"}`,
      at: r.at,
      round: r.round || null,
      skipped: r.skipped || null,
      mode: r.mode,
      messages: r.accepted.length + r.dropped.length + r.greetings.length,
      valid: r.accepted.length,
      filtered: r.dropped.length,
      greetings: r.greetings.length,
      brainMs: r.brainMs ?? null,
      outputTokens: r.usage ? r.usage.outputTokens : null,
      costUsd: r.usage ? r.usage.costUsd : null,
      screen: r.decision ? r.decision.screen : null,
      chatReply: r.decision ? r.decision.chat_reply : null,
      input: r.input || null,
      decision: r.decision || null,
      errors: r.errors || [],
      dropped: r.dropped.map((d) => ({ reason: d.reason })), // reasons only: the stub keeps no chat text
    };
  }
  function remember(report) {
    reports.unshift(toRecord(report));
    if (reports.length > REPORTS_MAX) reports.pop();
  }
  function forget() {
    reports.length = 0;
  }

  /** @returns {Promise<Page>} */
  async function rounds({ from, to, outcome, q, page = 1, pageSize = PAGE_SIZE } = {}) {
    const data = await get(`/api/rounds${query({ from, to, outcome, q, page, pageSize })}`);
    if (data) return data;
    const text = (q || "").toLowerCase();
    const items = reports.filter((r) => {
      if (!inRange(r.at, from, to)) return false;
      if (outcome === "decided" && !r.decision) return false;
      if (outcome === "skipped" && !r.skipped) return false;
      if (outcome === "error" && !r.errors.length) return false;
      return !text || JSON.stringify(r.decision || "").toLowerCase().includes(text);
    });
    return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize, stub: true };
  }

  /** @returns {Promise<Page>} */
  async function security({ from, to, type, severity, q, page = 1, pageSize = PAGE_SIZE } = {}) {
    const data = await get(`/api/security${query({ from, to, type, severity, q, page, pageSize })}`);
    return data || { items: [], total: 0, page, pageSize, stub: true };
  }
  const securityCsv = (params) => `/api/security.csv${query(params)}`;

  // Requests we don't cover, and the catalog backlog.
  const uncovered = async ({ from, to } = {}) => (await get(`/api/uncovered${query({ from, to })}`)) || { items: [], stub: true };
  const uncoveredCsv = (params) => `/api/uncovered.csv${query(params)}`;
  const backlog = async () => (await get("/api/backlog")) || { items: [], stub: true };
  const promote = (kind, name) => post("/api/uncovered/promote", { kind, name });
  const setBacklogStatus = (id, status) => post("/api/backlog/status", { id, status });

  const sumDays = (days) => {
    const totals = {};
    for (const d of days) for (const [k, v] of Object.entries(d)) if (typeof v === "number") totals[k] = (totals[k] || 0) + v;
    return totals;
  };
  /** @returns {Promise<Stats>} */
  async function stats({ from, to }) {
    const data = await get(`/api/stats${query({ from, to })}`);
    if (data) return data;
    const usage = await get("/api/usage");
    const days = (usage ? usage.days : []).filter((d) => d.date >= from && d.date <= to);
    const top = usage && usage.today && usage.today.date >= from && usage.today.date <= to ? usage.top : [];
    return { from, to, days, totals: sumDays(days), top, stub: true };
  }
  const statsCsv = (params) => `/api/stats.csv${query(params)}`;

  /** @returns {Promise<Costs>} */
  async function costs({ from, to }) {
    const data = await get(`/api/costs${query({ from, to })}`);
    if (data) return data;
    // Stub: Claude's API-equivalent from the daily usage; no infra figures, no budgets.
    const usage = await get("/api/usage");
    const days = (usage ? usage.days : [])
      .filter((d) => d.date >= from && d.date <= to)
      .map((d) => ({
        date: d.date,
        claude: {
          rounds_usd: 0,
          composer_usd: 0,
          tokens: { in: d.inputTokens, out: d.outputTokens, cache_read: d.cacheReadTokens, cache_write: d.cacheCreationTokens },
          equivalent_usd: d.costUsd,
          limit_warnings: 0,
        },
        infra_usd: 0,
        total_usd: 0,
        hours_on_air: (d.brainOnMinutes + d.brainOffMinutes) / 60,
      }));
    return { days, month_to_date_usd: 0, projected_month_usd: 0, budgets: { daily_usd: null, monthly_usd: null, stop_brain_at_budget: false }, billing: "subscription", stub: true };
  }
  const costsCsv = (params) => `/api/costs.csv${query(params)}`;
  const setBudgets = (budgets) => post("/api/costs/budgets", budgets);

  /** @returns {Promise<Account>} */
  // Production pays Claude by API only (Anthropic's terms ask for the API for public services).
  async function account(mode) {
    const data = await get("/api/account");
    return (
      data || {
        billing: mode === "production" ? "api" : "subscription",
        credentials: { subscription: { present: null, name: "CLAUDE_CODE_OAUTH_TOKEN" }, api: { present: null, name: "ANTHROPIC_API_KEY" } },
        stub: true,
      }
    );
  }
  const setAccount = (billing) => post("/api/account", { billing, confirm: true });

  // CSV links that may not exist yet: try the server, else build the file here from the rows on screen.
  async function csvOrLocal(url, name, header, rows) {
    const res = await fetch(url, { method: "HEAD" }).catch(() => null);
    if (res && res.ok) {
      const a = window.FMUI.el("a");
      a.href = url;
      a.download = name;
      a.click();
      return;
    }
    window.FMUI.downloadCsv(name, header, rows());
  }

  window.FMAPI = {
    PAGE_SIZE,
    get,
    post,
    config: () => get("/api/config"),
    settings: (patch) => post("/api/settings", patch),
    dev: (command) => post("/api/dev", command),
    remember,
    forget,
    rounds,
    security,
    securityCsv,
    uncovered,
    uncoveredCsv,
    backlog,
    promote,
    setBacklogStatus,
    stats,
    statsCsv,
    costs,
    costsCsv,
    setBudgets,
    account,
    setAccount,
    csvOrLocal,
  };
})();
