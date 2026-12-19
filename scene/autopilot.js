// Autopilot schedule (docs/SPEC.md 4.4): the scene runs it by itself when there is no WebSocket
// or when the controller reports that the brain is down.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = isNode ? factory(require("./clock.js"), require("./genres.js")) : factory(root.FM.clock, root.FM.genres);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).autopilot = mod;
})(typeof self !== "undefined" ? self : this, function (clock, genres) {
  // The autopilot's table (#529, settings.json's `autopilot`, Administración > Música > Piloto automático): music
  // slots by Argentina time, where the genre alternates hour by hour inside each slot at its preset's bpm for the vibe
  // (reggae arriba at 78, never at cumbia's 98), and the waves per time of day. A slot whose `to` is earlier than its
  // `from` wraps past midnight; the slots cover the whole day with no overlap. DEFAULT_TABLE is today's schedule.
  const DEFAULT_TABLE = Object.freeze({
    slots: [
      { from: "06:00", to: "12:00", genres: ["bossa", "lofi"], vibe: "chill" },
      { from: "12:00", to: "18:30", genres: ["cumbia", "reggae"], vibe: "upbeat" },
      { from: "18:30", to: "20:30", genres: ["jazz", "bossa"], vibe: "chill" },
      { from: "20:30", to: "06:00", genres: ["lofi", "electronic"], vibe: "night" },
    ],
    waves: { dawn: 0.35, day: 0.55, dusk: 0.45, night: 0.3 },
  });
  const VIBES = ["chill", "upbeat", "night"];
  const PERIODS = ["dawn", "day", "dusk", "night"];
  const SLOTS_MAX = 12;
  const GENRES_MAX = 3;
  const DAY = 1440;
  const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
  const minuteOf = (hhmm) => (hhmm === "24:00" ? DAY : Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

  // Every reason a table is not one (empty when it is): `catalog` is the genre ids it may name (the enabled genres,
  // never a style). Shared with the controller's settings validation (controller/settings.ts).
  function tableErrors(table, catalog) {
    if (!isObject(table)) return ["autopilot: an object with slots and waves"];
    const errors = Object.keys(table).filter((k) => k !== "slots" && k !== "waves").map((k) => `autopilot.${k}: not a setting`);
    const slots = table.slots;
    if (!Array.isArray(slots) || slots.length < 1 || slots.length > SLOTS_MAX) errors.push(`autopilot.slots: 1 to ${SLOTS_MAX} slots`);
    else {
      const cover = new Array(DAY).fill(0);
      let timed = true;
      slots.forEach((slot, i) => {
        const at = `autopilot.slots[${i}]`;
        if (!isObject(slot)) return void (errors.push(`${at}: an object`), (timed = false));
        const extra = Object.keys(slot).filter((k) => !["from", "to", "genres", "vibe"].includes(k));
        if (extra.length) errors.push(`${at}.${extra[0]}: not a setting`);
        const fromOk = typeof slot.from === "string" && TIME.test(slot.from);
        const toOk = typeof slot.to === "string" && (TIME.test(slot.to) || slot.to === "24:00");
        if (!fromOk) errors.push(`${at}.from: HH:MM from 00:00 to 23:59`);
        if (!toOk) errors.push(`${at}.to: HH:MM, or 24:00`);
        if (fromOk && toOk && minuteOf(slot.from) === minuteOf(slot.to)) errors.push(`${at}.to: not the same time as from`);
        const g = slot.genres;
        if (!Array.isArray(g) || g.length < 1 || g.length > GENRES_MAX || new Set(g).size !== g.length || !g.every((id) => typeof id === "string" && catalog.includes(id))) {
          errors.push(`${at}.genres: 1 to ${GENRES_MAX} different genres of the catalog (${catalog.join(", ")})`);
        }
        if (!VIBES.includes(slot.vibe)) errors.push(`${at}.vibe: one of ${VIBES.join(", ")}`);
        if (!fromOk || !toOk || minuteOf(slot.from) === minuteOf(slot.to)) return void (timed = false);
        const from = minuteOf(slot.from);
        const to = minuteOf(slot.to);
        const length = to > from ? to - from : to + DAY - from;
        for (let k = 0; k < length; k++) cover[(from + k) % DAY]++;
      });
      if (timed) {
        const gap = cover.indexOf(0);
        const overlap = cover.findIndex((c) => c > 1);
        if (gap >= 0) errors.push(`autopilot.slots: a gap at ${hhmm(gap)}, the slots must cover the whole day`);
        if (overlap >= 0) errors.push(`autopilot.slots: an overlap at ${hhmm(overlap)}`);
      }
    }
    const waves = table.waves;
    if (!isObject(waves)) errors.push("autopilot.waves: an object with dawn, day, dusk and night");
    else {
      for (const k of Object.keys(waves)) if (!PERIODS.includes(k)) errors.push(`autopilot.waves.${k}: not a setting`);
      for (const k of PERIODS) {
        const v = waves[k];
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) errors.push(`autopilot.waves.${k}: a number from 0 to 1`);
      }
    }
    return errors;
  }
  const validTable = (table, catalog) => tableErrors(table, catalog || genres.ORDER).length === 0;
  // The table to run: the one given when it is valid, else today's.
  const tableOr = (table) => (table && validTable(table) ? table : DEFAULT_TABLE);

  // So the scene never stands still, Estelita changes state every few minutes.
  const ROUTINE = {
    dawn: ["watching_sea", "trotting", "sitting", "watching_sea"],
    day: ["watching_sea", "trotting", "chasing_foam", "sitting", "trotting", "chasing_foam"],
    dusk: ["sitting", "watching_sea", "trotting", "sitting"],
    night: ["sitting", "watching_sea", "sleeping", "sitting"],
  };
  const BLOCK_SECONDS = 150;

  const inSlot = (slot, minute) => {
    const from = minuteOf(slot.from);
    const to = minuteOf(slot.to);
    return from < to ? minute >= from && minute < to : minute >= from || minute < to;
  };

  function musicAt(h, table) {
    const slots = tableOr(table).slots;
    const minute = ((Math.floor(h * 60) % DAY) + DAY) % DAY;
    const slot = slots.find((s) => inSlot(s, minute)) || slots[0];
    const genre = slot.genres[Math.floor(h) % slot.genres.length];
    return { genre, vibe: slot.vibe, bpm: genres.get(genre).vibes[slot.vibe].bpm };
  }

  function estelitaAt(h, block) {
    if (h < 6) return "sleeping"; // after midnight, off to sleep
    const routine = ROUTINE[clock.periodAt(h)];
    return routine[block % routine.length];
  }

  function proposal(h, block, table) {
    return {
      scene: { waves: tableOr(table).waves[clock.periodAt(h)], estelita: estelitaAt(h, block), time_of_day: "auto" },
      music: musicAt(h, table),
    };
  }

  function currentBlock(date) {
    return Math.floor((date || new Date()).getTime() / 1000 / BLOCK_SECONDS);
  }

  return { DEFAULT_TABLE, tableErrors, validTable, musicAt, estelitaAt, proposal, currentBlock };
});
