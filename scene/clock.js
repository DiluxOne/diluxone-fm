// Argentina time (UTC−3, no daylight saving) and time of day.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).clock = mod;
})(typeof self !== "undefined" ? self : this, function () {
  // A fake clock for the dev center: jump to an hour and/or run faster. On air it is never set.
  let fake = null; // { base: real ms when set, start: simulated ms at that moment, speed }

  function now(at) {
    const real = at === undefined ? Date.now() : at;
    return new Date(fake ? fake.start + (real - fake.base) * fake.speed : real);
  }

  // setFake({ hour, speed }): hour is an Argentina decimal hour, or null to keep the current time and only
  // change the speed. setFake(null) goes back to the real clock.
  function setFake(options, at) {
    if (!options) {
      fake = null;
      return;
    }
    const real = at === undefined ? Date.now() : at;
    let start = now(real).getTime();
    if (typeof options.hour === "number") {
      const d = new Date(start);
      const utcHour = (options.hour + 3) % 24;
      d.setUTCHours(Math.floor(utcHour), Math.round((utcHour % 1) * 60), 0, 0);
      start = d.getTime();
    }
    fake = { base: real, start, speed: options.speed || 1 };
  }

  // Decimal hour: 18.5 is 18:30.
  function argentinaHour(date) {
    const d = date || now();
    return ((d.getUTCHours() + 21) % 24) + d.getUTCMinutes() / 60;
  }

  function hhmm(date) {
    const d = date || now();
    const two = (n) => String(n).padStart(2, "0");
    return `${two((d.getUTCHours() + 21) % 24)}:${two(d.getUTCMinutes())}`;
  }

  // On-air clock: "7:42 PM".
  function hhmm12(date) {
    const d = date || now();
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

  return { now, setFake, argentinaHour, hhmm, hhmm12, periodAt, palette };
});
