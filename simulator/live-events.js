// The control center's one live event stream (/api/events, server-sent events), shared by every page of it open in
// the browser (#457). Over HTTP/1.1 a browser opens at most 6 connections to a host: with a stream per page (and per
// script), a few open pages took every slot and the Listening room's engine files were never requested. One page
// leads, elected with the Web Locks API: only it holds the EventSource, and it relays every event, as the server
// wrote it, to the other pages over a BroadcastChannel of the same origin. When it closes, its lock is released and
// the next page takes over with a stream of its own. A page that opens asks for a fresh `hello` (the full
// snapshot): the leader reopens its stream, which sends one to every page. Without locks or BroadcastChannel the
// page opens its own stream, as before. Inside a page, every script listens through the same `source()`.
(function () {
  const URL = "/api/events";
  const NAME = "fm-events"; // the lock's and the channel's name
  // The events the control center listens to, so a new leader hears them before the other pages say theirs.
  const KNOWN = ["hello", "chat", "report", "running", "next", "settings", "brain", "usage", "state", "visits", "scene", "crowd", "activity", "reset", "composing", "composition", "track_result"];

  const handlers = {}; // event name → this page's listeners
  const status = { role: null, events: 0 };
  let hub = null;

  function dispatch(name, data) {
    status.events++;
    for (const fn of handlers[name] || []) fn({ data });
  }

  // An EventSource that listens to every name it is given, before or after it opens, and can reopen.
  function stream(onEvent) {
    const names = new Set();
    let source = null;
    const hear = (name) => source.addEventListener(name, (e) => onEvent(name, e.data));
    const open = () => {
      source = new EventSource(URL);
      for (const name of names) hear(name);
    };
    return {
      open,
      add(name) {
        if (names.has(name)) return;
        names.add(name);
        if (source) hear(name);
      },
      reopen() {
        if (source && source.close) source.close();
        open();
      },
    };
  }

  function own() {
    status.role = "own";
    const s = stream(dispatch);
    s.open();
    return { add: (name) => s.add(name) };
  }

  function shared() {
    status.role = "follower";
    const local = new Set();
    const channel = new BroadcastChannel(NAME);
    let leader = null;
    channel.onmessage = ({ data: m }) => {
      if (!m || typeof m !== "object") return;
      if (m.type === "event" && !leader && typeof m.name === "string" && typeof m.data === "string") dispatch(m.name, m.data);
      else if (m.type === "names" && leader && Array.isArray(m.names)) {
        for (const name of m.names) if (typeof name === "string") leader.add(name);
      } else if (m.type === "hello" && leader) leader.reopen();
      else if (m.type === "leader" && !leader) channel.postMessage({ type: "names", names: [...local] });
    };
    navigator.locks.request(NAME, () => {
      status.role = "leader";
      leader = stream((name, data) => {
        dispatch(name, data);
        channel.postMessage({ type: "event", name, data });
      });
      for (const name of [...KNOWN, ...local]) leader.add(name);
      leader.open();
      channel.postMessage({ type: "leader" });
      return new Promise(() => {}); // held while the page lives
    });
    channel.postMessage({ type: "hello" });
    return {
      add(name) {
        if (local.has(name)) return;
        local.add(name);
        if (leader) leader.add(name);
        else channel.postMessage({ type: "names", names: [name] });
      },
    };
  }

  function start() {
    const canShare = typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function" && typeof BroadcastChannel === "function";
    return canShare ? shared() : own();
  }

  window.FMLiveEvents = {
    // An EventSource-like object: addEventListener(name, fn), fn getting { data } as the server wrote it.
    source() {
      hub = hub || start();
      return {
        addEventListener(name, fn) {
          (handlers[name] = handlers[name] || []).push(fn);
          hub.add(name);
        },
      };
    },
    // For the browser's console: whether this page leads, follows or streams alone, and how many events it got.
    status: () => ({ ...status }),
  };
})();
