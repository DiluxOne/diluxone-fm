// Dilo Radio's public page: the sections in five tabs below the live numbers (#477, after #417). One panel shows at a
// time; the others only carry `hidden`, so site.js keeps painting them live. The chosen tab is the URL hash (a panel
// id, or an older section's id, which opens the tab that now holds it and scrolls to it, as the live numbers' "Ver
// más" links do, #491); anything else opens "how".
// The hash is only compared with fixed lists of ids, never put into the DOM or a selector.
(function () {
  "use strict";
  var DEFAULT = "how";
  // The sections that were tabs (#417) or cards, and the tab that holds each now.
  var HELD = { vote: "music", block: "music", passes: "ai", spend: "ai", blocked: "ai", daily: "today" };
  var list = document.querySelector('[role="tablist"]');
  if (!list) return;
  var tabs = Array.prototype.slice.call(list.querySelectorAll('[role="tab"]'));
  var ids = tabs.map(function (tab) { return tab.getAttribute("aria-controls"); });

  function pick(hash) {
    var id = String(hash || "").replace(/^#/, "");
    if (ids.indexOf(id) >= 0) return id;
    if (Object.prototype.hasOwnProperty.call(HELD, id)) return HELD[id];
    return DEFAULT;
  }

  function select(id) {
    tabs.forEach(function (tab, i) {
      var on = ids[i] === id;
      tab.setAttribute("aria-selected", on ? "true" : "false");
      tab.setAttribute("tabindex", on ? "0" : "-1");
      var panel = document.getElementById(ids[i]);
      if (panel) panel.hidden = !on;
    });
  }

  // Selects the tab and keeps it in the hash without jumping to the anchor, so a link or a reload opens it.
  function choose(id) {
    select(id);
    if (location.hash !== "#" + id) history.replaceState(null, "", "#" + id);
  }

  // Opens a section that a tab holds (#491): its tab, the section in the hash, the section scrolled into view and its
  // heading focused. A panel's own id, or anything else, opens as a tab does, with no scroll.
  function open(id) {
    if (!Object.prototype.hasOwnProperty.call(HELD, id)) return choose(pick(id));
    select(HELD[id]);
    if (location.hash !== "#" + id) history.replaceState(null, "", "#" + id);
    var section = document.getElementById(id);
    if (!section) return;
    if (typeof section.scrollIntoView === "function") section.scrollIntoView({ block: "start" });
    var heading = document.getElementById(id + "-title");
    if (heading) heading.focus({ preventScroll: true });
  }

  // The live numbers' "Ver más" links (#491): handled here, since the browser's own jump fails while the panel is
  // hidden, and a link whose hash is already set fires no hashchange.
  Array.prototype.slice.call(document.querySelectorAll("a.stat-more")).forEach(function (link) {
    link.addEventListener("click", function (event) {
      var id = String(link.getAttribute("href") || "").replace(/^#/, "");
      if (!Object.prototype.hasOwnProperty.call(HELD, id)) return;
      event.preventDefault();
      open(id);
    });
  });

  // A hash on load or a hash change: a section scrolls into view, a tab or anything else only selects.
  function follow() {
    var id = String(location.hash || "").replace(/^#/, "");
    if (Object.prototype.hasOwnProperty.call(HELD, id)) open(id);
    else select(pick(id));
  }

  tabs.forEach(function (tab, i) {
    tab.addEventListener("click", function () { choose(ids[i]); });
    // Left/Right move to the previous/next tab, wrapping; Home/End to the first/last (the ARIA tabs pattern).
    tab.addEventListener("keydown", function (event) {
      var next;
      if (event.key === "ArrowRight") next = (i + 1) % tabs.length;
      else if (event.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = tabs.length - 1;
      else return;
      event.preventDefault();
      choose(ids[next]);
      tabs[next].focus();
    });
  });
  window.addEventListener("hashchange", follow);

  follow();
})();
