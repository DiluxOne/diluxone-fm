// The control center's one live event stream (/api/events, server-sent events), shared by every page of it open in
// the browser (#457). Over HTTP/1.1 a browser opens at most 6 connections to a host: with a stream per page (and per
// script), a few open pages took every slot and the Listening room's engine files were never requested. One page
// leads, elected with the Web Locks API: only it holds the EventSource, and it relays every event, as the server
// wrote it, to the other pages over a BroadcastChannel of the same origin. When it closes, its lock is released and
// the next page takes over with a stream of its own. A page that opens asks for a fresh `hello` (the full
// snapshot): the leader opens a short second stream for it and sends its `hello` to the pages that asked, alone (the
// others already have theirs, and Laboratorio adds a hello's activity to its list); a page that asked before any page
// led asks again when one does, and a new leader keeps its stream's first `hello` to itself. Without locks or BroadcastChannel the
// page opens its own stream, as before. Inside a page, every script listens through the same `source()`.
(function () {
  const URL = "/api/events";
  const NAME = "fm-events"; // the lock's and the channel's name
  const SNAPSHOT_MS = 30000; // how long the leader waits on a new page's `hello` before it closes that stream
  // The events the control center listens to, so a new leader hears them before the other pages say theirs.
  const KNOWN = ["hello", "chat", "report", "running", "next", "settings", "brain", "usage", "state", "visits", "scene", "crowd", "activity", "reset", "composing", "composition", "track_result"];

  const handlers = {}; // event name → this page's listeners
  const status = { role: null, events: 0, errors: 0 };
  let hub = null;

  // Each listener on its own, as the browser does for an EventSource's: one that throws does not stop the others,
  // and is counted (the event's name only, never its data).
  function dispatch(name, data) {
    status.events++;
    // The settings' revision (#597) rides on the snapshots and the settings pushes: the next save sends it back.
    if ((name === "hello" || name === "state" || name === "settings") && window.FMAPI?.noteRev) {
      try {
        window.FMAPI.noteRev(JSON.parse(data));
      } catch {}
    }
    for (const fn of handlers[name] || []) {
      try {
        fn({ data });
      } catch (err) {
        status.errors++;
        console.error(`live-events: a "${name}" listener failed`);
      }
    }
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
    const me = Math.random().toString(36).slice(2); // this page, for a `hello` sent to it alone
    const channel = new BroadcastChannel(NAME);
    let leader = null;
    let hasHello = false; // whether this page got a `hello` (its own snapshot, or the stream it leads)
    let asking = null; // the leader's short stream for new pages' `hello`: { ids, source, timer }
    const doneAsking = () => {
      if (!asking) return;
      clearTimeout(asking.timer);
      asking.source.close();
      asking = null;
    };
    const snapshotFor = (id) => {
      if (asking) return asking.ids.add(id);
      asking = { ids: new Set([id]), source: new EventSource(URL), timer: setTimeout(doneAsking, SNAPSHOT_MS) };
      asking.source.addEventListener("hello", (e) => {
        if (!asking) return;
        channel.postMessage({ type: "event", name: "hello", data: e.data, to: [...asking.ids] });
        doneAsking();
      });
    };
    const forMe = (m) => !Array.isArray(m.to) || m.to.includes(me);
    channel.onmessage = ({ data: m }) => {
      if (!m || typeof m !== "object") return;
      if (m.type === "event" && !leader && typeof m.name === "string" && typeof m.data === "string" && forMe(m)) {
        if (m.name === "hello") hasHello = true;
        dispatch(m.name, m.data);
      }
      else if (m.type === "names" && leader && Array.isArray(m.names)) {
        for (const name of m.names) if (typeof name === "string") leader.add(name);
      } else if (m.type === "hello" && leader && typeof m.from === "string") snapshotFor(m.from);
      else if (m.type === "leader" && !leader) {
        channel.postMessage({ type: "names", names: [...local] });
        // A page whose request went out before any page led (many tabs restored at once) asks the new leader again.
        if (!hasHello) channel.postMessage({ type: "hello", from: me });
      }
    };
    navigator.locks.request(NAME, () => {
      status.role = "leader";
      let opened = false; // whether this stream's first `hello` came
      leader = stream((name, data) => {
        // Relayed first, so nothing on this page can keep it from the others. The first `hello` of the stream stays
        // here: the other pages have theirs, and one that has not asks for it. A later one (the stream reconnected,
        // the controller restarted) is news for every page.
        const first = name === "hello" && !opened;
        if (name === "hello") opened = hasHello = true;
        if (!first) channel.postMessage({ type: "event", name, data });
        dispatch(name, data);
      });
      for (const name of [...KNOWN, ...local]) leader.add(name);
      leader.open();
      channel.postMessage({ type: "leader" });
      return new Promise(() => {}); // held while the page lives
    });
    channel.postMessage({ type: "hello", from: me });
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
