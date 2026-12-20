// Dilo Radio's public page: the light/dark switch (#477), like pablodiloreto.com's. Loaded in <head> without defer, so
// a stored choice is on <html> before the first paint. With no choice the page follows the system (the CSS's
// prefers-color-scheme block, no data-theme); the header's button picks a theme and keeps it in
// localStorage["dilofm-theme"]. Only "light" or "dark" is ever read back: anything else is ignored, never written
// into the page, and a storage that throws (private mode) leaves the system's choice.
(function () {
  "use strict";
  var KEY = "dilofm-theme";
  var root = document.documentElement;
  var query = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function valid(v) {
    return v === "light" || v === "dark" ? v : null;
  }
  function stored() {
    try {
      return valid(window.localStorage.getItem(KEY));
    } catch (e) {
      return null;
    }
  }
  function current() {
    return valid(root.getAttribute("data-theme")) || (query && query.matches ? "dark" : "light");
  }

  var choice = stored();
  if (choice) root.setAttribute("data-theme", choice);

  function sync() {
    var button = document.getElementById("theme-toggle");
    if (!button) return;
    var dark = current() === "dark";
    button.setAttribute("aria-pressed", dark ? "true" : "false");
    button.setAttribute("aria-label", dark ? "Modo claro" : "Modo oscuro");
    button.title = dark ? "Modo claro" : "Modo oscuro";
  }

  function pick(theme) {
    root.setAttribute("data-theme", theme);
    try {
      window.localStorage.setItem(KEY, theme);
    } catch (e) {
      // Private mode: the choice lasts this page only.
    }
    sync();
  }

  function wire() {
    var button = document.getElementById("theme-toggle");
    if (!button) return;
    button.addEventListener("click", function () {
      pick(current() === "dark" ? "light" : "dark");
    });
    sync();
  }

  // While nothing is chosen, the button follows a change of the system's setting.
  if (query && typeof query.addEventListener === "function") query.addEventListener("change", sync);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
