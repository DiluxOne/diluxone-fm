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

  // So the scene never stands still, Estelita changes state every few minutes: every BLOCK_SECONDS unless
  // "Estelita y la playa" (#530) saves another step (estelitaEverySec, passed to currentBlock).
  // Looking at the sea stays her favourite: every period is at least 60% calm (watching_sea, sitting), and her
  // whims alone (scene/whims.js) fill her quiet moments (#556).
  const ROUTINE = {
    dawn: ["watching_sea", "trotting", "sitting", "watching_sea"],
    day: ["watching_sea", "trotting", "sitting", "watching_sea", "chasing_foam", "sitting"],
    dusk: ["sitting", "watching_sea", "trotting", "watching_sea", "sitting"],
    night: ["sitting", "watching_sea", "sleeping", "sitting"],
  };
  const BLOCK_SECONDS = 150;

  const inSlot = (slot, minute) => {
    const from = minuteOf(slot.from);
    const to = minuteOf(slot.to);
    return from < to ? minute >= from && minute < to : minute >= from || minute < to;
  };

  // With no vote, the schedule plays what the library has (#561): `playable` is the controller's map of the genre
  // values the library plays per vibe (controller/library.ts libraryPlayable). Without it, or with every list empty,
  // the table's own genre is composed. The slot's vibe when it has a playable genre, else the closest that has one
  // ("de noche" goes to "tranqui", the order controller/library.ts fitToLibrary reads, #569); the scheduled genre when the library has it, else a substitute that rotates by
  // the hour among the playable genres the slot does not already play, so the same genre never plays all day.
  const CLOSEST_VIBES = { night: ["night", "chill", "upbeat"], chill: ["chill", "night", "upbeat"], upbeat: ["upbeat", "chill", "night"] };
  const genreOf = (value) => value.split("/")[0];

  function musicOf(genre, style, vibe) {
    const music = { genre, vibe, bpm: genres.get(genre, style).vibes[vibe].bpm };
    if (style) music.style = style;
    return music;
  }

  // A music's value as the library's lists name it: the genre alone for its first style, "genre/style" otherwise.
  function valueOf(music) {
    const style = genres.styleOf(music.genre, music.style);
    return style && style !== (genres.STYLES[music.genre] || [])[0] ? `${music.genre}/${style}` : music.genre;
  }

  // The value the slot plays in one vibe's list: the scheduled genre when the list has it, else the rotating stand-in.
  function pick(h, slot, genre, values) {
    const scheduled = values.find((v) => genreOf(v) === genre);
    if (scheduled) return scheduled;
    const own = values.filter((v) => slot.genres.includes(genreOf(v)));
    const pool = values.length > own.length ? values.filter((v) => !own.includes(v)) : values;
    return pool[Math.floor(h) % pool.length];
  }

  // `avoid` (#605): the music on air at a block's close with no votes. When the value the hour picks is that bucket,
  // the next value in the vibe's list (catalog order, wrapping) plays instead; with that value alone in the list, the
  // next closest vibe that has another one; the bucket on air again only when the library has no other.
  // `table`: the Piloto automático table (#529), today's when it is missing or invalid.
  function musicAt(h, playable, avoid, table) {
    const slots = tableOr(table).slots;
    const minute = ((Math.floor(h * 60) % DAY) + DAY) % DAY;
    const slot = slots.find((s) => inSlot(s, minute)) || slots[0];
    const genre = slot.genres[Math.floor(h) % slot.genres.length];
    const lists = playable && typeof playable === "object" ? playable : {};
    const order = CLOSEST_VIBES[slot.vibe] || [slot.vibe];
    const vibes = order.filter((v) => Array.isArray(lists[v]) && lists[v].length);
    if (!vibes.length) return musicOf(genre, null, slot.vibe);
    const toMusic = (value, vibe) => {
      const [g, style] = value.split("/");
      return musicOf(g, style || null, vibe);
    };
    const first = pick(h, slot, genre, lists[vibes[0]]);
    if (!avoid) return toMusic(first, vibes[0]);
    const avoided = (value, vibe) => vibe === avoid.vibe && value === valueOf(avoid);
    for (const vibe of vibes) {
      const values = lists[vibe];
      const value = pick(h, slot, genre, values);
      if (!avoided(value, vibe)) return toMusic(value, vibe);
      if (values.length > 1) return toMusic(values[(values.indexOf(value) + 1) % values.length], vibe);
    }
    return toMusic(first, vibes[0]);
  }

  function estelitaAt(h, block) {
    if (h < 6) return "sleeping"; // after midnight, off to sleep
    const routine = ROUTINE[clock.periodAt(h)];
    return routine[block % routine.length];
  }

  function proposal(h, block, playable, avoid, table) {
    return {
      scene: { waves: tableOr(table).waves[clock.periodAt(h)], estelita: estelitaAt(h, block), time_of_day: "auto" },
      music: musicAt(h, playable, avoid, table),
    };
  }

  function currentBlock(date, seconds) {
    const step = Number.isFinite(seconds) && seconds > 0 ? seconds : BLOCK_SECONDS;
    return Math.floor((date || new Date()).getTime() / 1000 / step);
  }

  return { DEFAULT_TABLE, tableErrors, validTable, musicAt, estelitaAt, proposal, currentBlock, BLOCK_SECONDS, CLOSEST_VIBES, ROUTINE };
});
