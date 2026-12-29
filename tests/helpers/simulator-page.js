// The control center's real page (simulator/index.html) in jsdom, with the simulator scripts run as the browser
// runs them (plain scripts on `window`). The real file path is kept so coverage counts the files. fetch and
// EventSource are fakes the test drives; timers can be a manual clock.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const DIR = path.join(__dirname, "..", "..", "simulator");

class FakeEventSource {
  static all = [];
  constructor(url) {
    this.url = url;
    this.handlers = {};
    FakeEventSource.all.push(this);
  }
  addEventListener(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
  /** Server-sent event: `data` goes through as JSON, as the server writes it. */
  emit(name, data) { for (const fn of this.handlers[name] || []) fn({ data: data === undefined ? "" : JSON.stringify(data) }); }
}

// routes: { "GET /api/config": body | (url, init, body) => body | { status, body } }. Matches the path without its query.
function makeFetch(routes, calls) {
  return async (url, init = {}) => {
    const method = init.method || "GET";
    const sentBody = init.body ? JSON.parse(init.body) : undefined;
    // A settings save carries the revision it read (#597): kept apart as `rev`, so `body` is the card's section alone.
    const settingsSave = method === "POST" && url.split("?")[0] === "/api/settings" && sentBody && typeof sentBody === "object";
    const { rev, ...section } = settingsSave ? sentBody : {};
    const body = settingsSave ? section : sentBody;
    calls.push(settingsSave ? { method, url, body, rev } : { method, url, body });
    const handler = routes[`${method} ${url.split("?")[0]}`];
    if (handler === undefined) return { ok: false, status: 404, json: async () => ({ error: "no route" }) };
    const out = typeof handler === "function" ? handler(url, init, body) : handler;
    const status = out && out.status ? out.status : 200;
    return { ok: status < 400, status, json: async () => { if (out && out.status && out.body === null) throw new SyntaxError("not JSON"); return out && out.status ? out.body : out; } };
  };
}

// `at` fixes the epoch the page's clock starts at (a test that reads the hour or the day); the default is the real time.
function manualClock(window, at) {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  const start = at ?? window.Date.now();
  window.Date.now = () => start + now; // Date.now follows the manual clock too
  window.setTimeout = (fn, ms = 0) => { timers.set(++seq, { fn, at: now + ms, every: null }); return seq; };
  window.setInterval = (fn, ms = 0) => { timers.set(++seq, { fn, at: now + ms, every: Math.max(1, ms) }); return seq; };
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id); };
  return {
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, t] = due;
        now = t.at;
        if (t.every) t.at += t.every; else timers.delete(id);
        t.fn();
      }
      now = end;
    },
    pending: () => timers.size,
  };
}

/**
 * @param {{ routes?: object, scripts?: string[], hash?: string, clock?: boolean, loadScripts?: boolean, now?: number }} options
 */
function openSimulator({ routes = {}, scripts = [], hash = "", clock = true, now } = {}) {
  const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8").replace(/<script\b[^>]*><\/script>/g, "");
  const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url: `http://localhost/${hash}` });
  const { window } = dom;
  const calls = [];
  FakeEventSource.all = [];
  window.fetch = makeFetch(routes, calls);
  window.EventSource = FakeEventSource;
  window.scrollTo = () => {};
  window.confirm = () => true;
  const timers = clock ? manualClock(window, now) : null;
  const context = dom.getInternalVMContext();
  const load = (file) => vm.runInContext(fs.readFileSync(path.join(DIR, file), "utf8"), context, { filename: path.join(DIR, file) });
  for (const file of scripts) load(file);
  const $ = (id) => window.document.getElementById(id);
  const click = (node) => node.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  const fire = (node, type) => node.dispatchEvent(new window.Event(type, { bubbles: true }));
  // jsdom only focuses what is shown: take the hidden attribute off the node and its ancestors.
  const reveal = (node) => { for (let n = node; n; n = n.parentElement) n.hidden = false; return node; };
  const type = (node, value, event = "input") => { node.value = value; fire(node, event); };
  return {
    dom, window, document: window.document, calls, timers, load, $, click, fire, type, reveal,
    sources: () => FakeEventSource.all,
    sent: (method, url) => calls.filter((c) => c.method === method && c.url.split("?")[0] === url),
    close: () => window.close(),
  };
}

// Lets pending promises (a fetch and its .then chain) settle.
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

module.exports = { openSimulator, settle, FakeEventSource };
