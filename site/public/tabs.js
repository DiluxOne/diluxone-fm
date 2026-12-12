// DiluxOne FM's public page: the panels as tabs (#417). One panel shows at a time; the others only carry `hidden`,
// so site.js keeps painting them live. The chosen tab is the URL hash (a panel id); anything else opens "how".
// The hash is only compared with the fixed list of tab ids, never put into the DOM or a selector.
(function () {
  "use strict";
  var DEFAULT = "how";
  var list = document.querySelector('[role="tablist"]');
  if (!list) return;
  var tabs = Array.prototype.slice.call(list.querySelectorAll('[role="tab"]'));
  var ids = tabs.map(function (tab) { return tab.getAttribute("aria-controls"); });

  function pick(hash) {
    var id = String(hash || "").replace(/^#/, "");
    return ids.indexOf(id) >= 0 ? id : DEFAULT;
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
  window.addEventListener("hashchange", function () { select(pick(location.hash)); });

  select(pick(location.hash));
})();
