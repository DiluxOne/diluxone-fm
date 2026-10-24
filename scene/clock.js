// Argentina time (UTC−3, no daylight saving) and time of day.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).clock = mod;
})(typeof self !== "undefined" ? self : this, function () {
  // Decimal hour: 18.5 is 18:30.
  function argentinaHour(date) {
    const d = date || new Date();
    return ((d.getUTCHours() + 21) % 24) + d.getUTCMinutes() / 60;
  }

  function hhmm(date) {
    const d = date || new Date();
    const two = (n) => String(n).padStart(2, "0");
    return `${two((d.getUTCHours() + 21) % 24)}:${two(d.getUTCMinutes())}`;
  }

  // On-air clock: "7:42 PM".
  function hhmm12(date) {
    const d = date || new Date();
    const h = (d.getUTCHours() + 21) % 24;
    return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  }

  // Period of the day; "dawn" only exists here, the contract's "auto" reaches it.
  function periodAt(h) {
    if (h >= 6 && h < 8) return "dawn";
    if (h >= 8 && h < 18.5) return "day";
    if (h >= 18.5 && h < 20.5) return "dusk";
    return "night";
  }

  // Palette to draw: "auto" follows the hour; the rest are fixed.
  function palette(timeOfDay, h) {
    return timeOfDay === "auto" ? periodAt(h) : timeOfDay;
  }

  return { argentinaHour, hhmm, hhmm12, periodAt, palette };
});
