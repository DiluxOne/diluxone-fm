// Validates the messages that arrive through the WebSocket. Anything invalid is dropped whole: validate() returns null.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./catalog.js") : root.FM.catalog, isNode ? require("./sheet.js") : root.FM.sheet, isNode ? require("./weather-model.js") : root.FM.weatherModel, isNode ? require("./strip-messages.js") : root.FM.stripMessages, isNode ? () => require("./music-timing.js") : () => root.FM.musicTiming, isNode ? () => require("./vote-panel.js") : () => root.FM.votePanel, isNode ? () => require("./autopilot.js") : () => root.FM.autopilot, isNode ? () => require("./holiday-banner.js") : () => root.FM.holidayBanner);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).messages = mod;
})(typeof self !== "undefined" ? self : this, function (catalog, sheets, weatherModel, stripMessages, musicTiming, votePanel, autopilot, holidayBanner) {
  // musicTiming(), votePanel(), autopilot(): scene/music-timing.js, scene/vote-panel.js and scene/autopilot.js, which load after this file in the page,
  // looked up when a message comes. holidayBanner(): scene/holiday-banner.js, looked up too, as not every page that
  // loads this file has it.
  const GREETINGS_MAX = 20;
  const AUTHOR_MAX = 60;
  const TEXT_MAX = 200;
  const NAME_MAX = 20;
  const INTERACTIONS = ["greet", "play", "treat", "pet"];
  const GROUP_MAX = 4;
  const CROWD_NAMES = 3;
  const VOTE_FIELDS = ["music.genre", "music.vibe", "music.bpm", "scene.waves"]; // Estelita is not voted (#619)
  const VOTE_VALUES_MAX = 5;
  const OUTDOOR = ["trotting", "chasing_foam", "watching_sea", "playing_with_friend"]; // controller/decide.ts
  const VOTE_LABEL_MAX = 40;
  const FRIEND_BREEDS = ["lab", "chocolate", "golden", "shepherd", "street", "white", "terrier", "dachshund"];
  const FRIEND_COLORS = ["black", "brown", "chocolate", "golden", "cream", "white", "grey"];
  const COLORS = ["red", "orange", "yellow", "green", "blue", "light_blue", "purple", "pink", "white", "black", "grey", "brown"];
  const LOOK = {
    hair: ["black", "brown", "blond", "red", "grey", "white", "bald"],
    hair_length: ["short", "long"],
    hat: ["none", "cap", "straw", "beanie"],
    top_color: COLORS,
    bottom_color: COLORS,
    build: ["slim", "average", "wide"],
    age: ["young", "adult", "older"],
  };

  const cleanName = (v) => (typeof v === "string" ? v.replace(/[^\p{L}\s]/gu, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim() : "");

  // Only the known words of a look survive; null when nothing does.
  function look(l) {
    if (!isObject(l)) return null;
    const out = {};
    for (const [key, values] of Object.entries(LOOK)) if (values.includes(l[key])) out[key] = l[key];
    for (const key of ["glasses", "beard"]) if (typeof l[key] === "boolean") out[key] = l[key];
    return Object.keys(out).length ? out : null;
  }
  const person = (p) => {
    const name = cleanName(p && p.name);
    const l = name && look(p.look);
    return name ? (l ? { name, look: l } : { name }) : null;
  };

  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const isText = (v, max) => typeof v === "string" && v.length <= max;
  const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

  function scene(s) {
    if (!isObject(s)) return null;
    if (typeof s.waves !== "number" || !(s.waves >= 0 && s.waves <= 1)) return null;
    if (!catalog.ESTELITA.includes(s.estelita)) return null;
    if (!catalog.TIMES_OF_DAY.includes(s.time_of_day)) return null;
    return { waves: s.waves, estelita: s.estelita, time_of_day: s.time_of_day };
  }

  function music(m) {
    if (!isObject(m)) return null;
    if (!catalog.GENRES.includes(m.genre) || !catalog.VIBES.includes(m.vibe)) return null;
    if (!isInt(m.bpm, catalog.BPM_MIN, catalog.BPM_MAX)) return null;
    const style = typeof m.style === "string" && (catalog.STYLES[m.genre] || []).includes(m.style) ? m.style : null; // a style of another genre is none
    return { genre: m.genre, ...(style && { style }), vibe: m.vibe, bpm: m.bpm };
  }

  // The vote's pieces (controller/block.ts), labels and counts only: null (or false for the options) when one is bad.
  const voteLabel = (v) => typeof v === "string" && v.length > 0 && v.length <= VOTE_LABEL_MAX;
  function voteFields(list) {
    if (!Array.isArray(list) || list.length > VOTE_FIELDS.length) return null;
    const fields = [];
    for (const f of list) {
      if (!isObject(f) || !VOTE_FIELDS.includes(f.field) || !isObject(f.onAir) || !voteLabel(f.onAir.label) || !Array.isArray(f.values) || f.values.length > VOTE_VALUES_MAX) return null;
      const values = [];
      for (const v of f.values) {
        if (!isObject(v) || !voteLabel(v.label) || !isInt(v.votes, 1, 1_000_000) || !(typeof v.share === "number" && v.share >= 0 && v.share <= 1)) return null;
        values.push({ value: String(v.value), label: v.label, votes: v.votes, share: v.share });
      }
      fields.push({ field: f.field, onAir: { value: String(f.onAir.value), label: f.onAir.label }, values });
    }
    return fields;
  }
  function voteOptions(list) {
    if (!Array.isArray(list) || list.length < 1 || list.length > 3) return false;
    const options = [];
    for (const [i, o] of list.entries()) {
      if (!isObject(o) || o.n !== i + 1 || typeof o.value !== "string" || !voteLabel(o.label) || !isInt(o.votes, 0, 1_000_000)) return false;
      options.push({ n: o.n, value: o.value, label: o.label, votes: o.votes });
    }
    return options;
  }

  const validators = {
    // The autopilot's music for the hour as the controller decided it (#561): the genre the library really plays.
    schedule(m) {
      const mu = music(m.music);
      return mu ? { type: "schedule", music: mu } : null;
    },
    round(m) {
      if (!isInt(m.round, 1, Number.MAX_SAFE_INTEGER)) return null;
      const s = scene(m.scene);
      const mu = music(m.music);
      if (!s || !mu || !isText(m.screen, catalog.SCREEN_MAX)) return null;
      return { type: "round", round: m.round, scene: s, music: mu, screen: m.screen };
    },
    greetings(m) {
      if (!Array.isArray(m.items)) return null;
      const items = m.items
        .filter((g) => isObject(g) && isText(g.author, AUTHOR_MAX) && typeof g.text === "string")
        .slice(0, GREETINGS_MAX)
        .map((g) => ({ author: g.author, text: g.text.slice(0, TEXT_MAX), ...(g.toEstelita === true && { toEstelita: true }) }));
      return { type: "greetings", items };
    },
    // The strip's rotating messages (controller/screen-messages.ts has the full validation; the scene keeps the limits).
    messages(m) {
      const L = stripMessages.LIMITS;
      if (!Array.isArray(m.items) || m.items.length > L.itemsMax) return null;
      const items = [];
      for (const i of m.items) {
        // The playing and vote items store no text: the scene builds it (#443); greetings, visits and reply have no
        // line to edit.
        if (!isObject(i) || !stripMessages.KINDS.includes(i.kind) || !isText(i.id, 40) || typeof i.enabled !== "boolean") return null;
        const max = stripMessages.MANY_TEXTS.includes(i.kind) ? L.textsMax : stripMessages.NO_TEXT.includes(i.kind) ? 0 : 1;
        const show = stripMessages.showRange(i.kind);
        if (!isInt(i.everySec, L.everySec[0], L.everySec[1]) || !isInt(i.showSec, show[0], show[1])) return null;
        if (!Array.isArray(i.texts) || i.texts.length > max || !i.texts.every((t) => isText(t, L.textMax) && t.length)) return null;
        // The invitations to greet carry their own timing (#530).
        if (i.kind === "invite" && (!isInt(i.firstSec, L.firstSec[0], L.firstSec[1]) || !isInt(i.quietSec, L.quietSec[0], L.quietSec[1]))) return null;
        items.push({ id: i.id, kind: i.kind, enabled: i.enabled, texts: i.texts.slice(), everySec: i.everySec, showSec: i.showSec, ...(i.kind === "invite" && { firstSec: i.firstSec, quietSec: i.quietSec }) });
      }
      // The vote panel's moments and the band's order (#515): whole and valid, or the message is dropped; absent from
      // an older controller, the scene keeps its defaults.
      const out = { type: "messages", items };
      if (m.panel !== undefined) {
        const vp = votePanel();
        if (!isObject(m.panel) || Object.keys(m.panel).length !== vp.MOMENTS.length) return null;
        const panel = {};
        for (const k of vp.MOMENTS) {
          const p = m.panel[k];
          const [s0, s1] = vp.secRange(k);
          if (!isObject(p) || typeof p.enabled !== "boolean" || !isInt(p.sec, s0, s1)) return null;
          panel[k] = { enabled: p.enabled, sec: p.sec };
        }
        out.panel = panel;
      }
      if (m.order !== undefined) {
        const kinds = stripMessages.ORDER;
        if (!Array.isArray(m.order) || m.order.length !== kinds.length || !kinds.every((k) => m.order.includes(k))) return null;
        out.order = m.order.slice();
      }
      // The band's size (#564): one of the known values, anything else ignored (the band keeps its own).
      if (stripMessages.SIZES.includes(m.size)) out.size = m.size;
      return out;
    },
    track(m) {
      if (!isText(m.title, catalog.TRACK_TITLE_MAX) || !isInt(m.number, 1, Number.MAX_SAFE_INTEGER)) return null;
      return { type: "track", title: m.title, number: m.number };
    },
    // The controller's mode (FM_MODE): only "development" turns the scene's dev features on.
    hello(m) {
      if (m.mode !== "development" && m.mode !== "production") return null;
      return { type: "hello", mode: m.mode };
    },
    status(m) {
      if (m.mode !== "normal" && m.mode !== "autopilot" && m.mode !== "off") return null;
      return { type: "status", mode: m.mode };
    },
    // The full reading (clouds, rain, wind, fog, sunrise/sunset, moon) is validated by the weather model.
    weather(m) {
      return weatherModel.validate(m);
    },
    // A recorded track of the library (#485): asked of the controller by its manifest id alone, titled from the
    // catalog's labels and its own name when it has one (#501, "Pop tranqui · Brisa en la rambla"), at its gain
    // (−16 LUFS) and with its crossfade.
    library_track(m) {
      if (!isInt(m.number, 1, Number.MAX_SAFE_INTEGER) || typeof m.id !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.id) || m.id.length > 80) return null;
      if (!isText(m.title, catalog.TRACK_TITLE_MAX) || !m.title) return null;
      if (m.name !== undefined && (!isText(m.name, catalog.TRACK_NAME_MAX) || !m.name)) return null;
      if (typeof m.gainDb !== "number" || !Number.isFinite(m.gainDb) || Math.abs(m.gainDb) > 40) return null;
      if (!isInt(m.crossfadeSeconds, 0, 15)) return null;
      return { type: "library_track", number: m.number, id: m.id, title: m.title, ...(m.name !== undefined && { name: m.name }), gainDb: m.gainDb, crossfadeSeconds: m.crossfadeSeconds };
    },
    track_sheet(m) {
      if (!isInt(m.number, 1, Number.MAX_SAFE_INTEGER)) return null;
      const sheet = sheets.validate(m.sheet);
      return sheet ? { type: "track_sheet", number: m.number, sheet } : null;
    },
    // Viewers come to the beach: one to greet, play with, feed or pet Estelita (name on a small tag, look as
    // they said), a group of up to four, or a greeting to the whole audience (a few names and a count).
    interaction(m) {
      if (INTERACTIONS.includes(m.kind)) {
        const p = person(m);
        return p ? { type: "interaction", kind: m.kind, ...p } : null;
      }
      // Someone brings their dog to play with her; the friend's name, breed and coat only from fixed lists.
      if (m.kind === "play_friend") {
        const name = cleanName(m.name);
        const f = isObject(m.friend) ? m.friend : {};
        const friend = {};
        if (cleanName(f.name)) friend.name = cleanName(f.name);
        if (FRIEND_BREEDS.includes(f.breed)) friend.breed = f.breed;
        if (FRIEND_COLORS.includes(f.color)) friend.color = f.color;
        return { type: "interaction", kind: m.kind, name, ...(Object.keys(friend).length && { friend }) };
      }
      if (m.kind === "greet_group" && Array.isArray(m.people)) {
        const people = m.people.slice(0, GROUP_MAX).map(person).filter(Boolean);
        return people.length ? { type: "interaction", kind: m.kind, people } : null;
      }
      if (m.kind === "crowd_greet" && Array.isArray(m.names) && isInt(m.count, 0, 1_000_000)) {
        const names = m.names.slice(0, CROWD_NAMES).map(cleanName).filter(Boolean);
        return { type: "interaction", kind: m.kind, names, count: m.count };
      }
      return null;
    },
    // The chat's live count (controller/block.ts): counts and labels only. After the close it also carries the
    // result (#515): the decided genre and the final counts, kept until the next block, and when it was decided; and
    // (#605) whether the music stays and what comes next, a catalog label.
    vote(m) {
      if (!Number.isFinite(m.endsAt) || !Number.isFinite(m.closesAt)) return null;
      const fields = voteFields(m.fields);
      if (!fields) return null;
      // The closed vote's options (#486): one to three (#569: as many as the library's playable genres), numbered from 1,
      // a label and a count each; null: the open vote.
      const options = m.options === undefined || m.options === null ? null : voteOptions(m.options);
      if (options === false) return null;
      let result = null;
      if (m.result !== undefined && m.result !== null) {
        const r = m.result;
        if (!isObject(r) || !voteLabel(r.value) || !voteLabel(r.label) || !(r.n === null || isInt(r.n, 1, 3))) return null;
        const rFields = voteFields(r.fields);
        const rOptions = r.options === null ? null : voteOptions(r.options);
        if (!rFields || rOptions === false) return null;
        // #605: whether the music stays at the next block (`kept`) and the music that comes next in words (`next`).
        if (r.kept !== undefined && typeof r.kept !== "boolean") return null;
        if (r.next !== undefined && !voteLabel(r.next)) return null;
        result = { value: r.value, label: r.label, n: r.n, options: rOptions, fields: rFields, ...(r.kept !== undefined && { kept: r.kept }), ...(r.next !== undefined && { next: r.next }) };
      }
      let decidedAt = null;
      if (m.decidedAt !== undefined && m.decidedAt !== null) {
        if (!Number.isFinite(m.decidedAt)) return null;
        decidedAt = m.decidedAt;
      }
      return { type: "vote", fields, endsAt: m.endsAt, closesAt: m.closesAt, options, result, decidedAt };
    },
    // When Claude speaks next (a pass), and when the block's music changes.
    next_pass(m) {
      if (!isInt(m.seconds, 1, 3600)) return null;
      return { type: "next_pass", seconds: m.seconds };
    },
    block(m) {
      if (!Number.isFinite(m.endsAt) || !Number.isFinite(m.closesAt) || m.closesAt > m.endsAt) return null;
      return { type: "block", endsAt: m.endsAt, closesAt: m.closesAt };
    },
    // The bot replied in the chat after a pass (#443): no fields, so a forged frame has nothing to carry.
    chat_replied() {
      return { type: "chat_replied" };
    },
    // The chat took her out in the rain (#618): only a state that takes her out from under the umbrella.
    estelita_outing(m) {
      if (!OUTDOOR.includes(m.state)) return null;
      return { type: "estelita_outing", state: m.state };
    },
    // A state Estelita's line started (#619): a catalog state alone, never a round.
    estelita(m) {
      if (!catalog.ESTELITA.includes(m.state)) return null;
      return { type: "estelita", state: m.state };
    },
    // The controller's music watchdog asks the kiosk to rebuild its music on a new audio context (#428): no field.
    music_rebuild() {
      return { type: "music_rebuild" };
    },
    // "Estelita y la playa" (#530, controller/settings.ts BEACH_RANGES): every value in its range, or nothing.
    beach(m) {
      const d = m.lifeDensity;
      if (!isInt(m.estelitaEverySec, 60, 900) || !isInt(m.peopleMax, 1, 4) || !isInt(m.friendPauseMin, 3, 60) || typeof m.friends !== "boolean") return null;
      if (typeof d !== "number" || !Number.isFinite(d) || d < 0 || d > 2) return null;
      return { type: "beach", estelitaEverySec: m.estelitaEverySec, lifeDensity: d, peopleMax: m.peopleMax, friends: m.friends, friendPauseMin: m.friendPauseMin };
    },
    // The Audio quality setting (#428, scene/music-timing.js): a whole valid quality, or nothing.
    audio(m) {
      const timing = musicTiming();
      if (!timing || timing.qualityErrors(m.quality).length) return null;
      return { type: "audio", quality: timing.quality(m.quality) };
    },
    // How lively Estelita is on her own (#556, scene/whims.js): one of the three levels, or nothing.
    liveliness(m) {
      return LIVELINESS.includes(m.level) ? { type: "liveliness", level: m.level } : null;
    },
    // The volumes (#529, settings.json's `mix`): two dB numbers from −24 to +6, or nothing.
    mix(m) {
      const ok = (v) => typeof v === "number" && Number.isFinite(v) && v >= -24 && v <= 6;
      if (!ok(m.musicDb) || !ok(m.effectsDb)) return null;
      return { type: "mix", musicDb: m.musicDb, effectsDb: m.effectsDb };
    },
    // The Piloto automático table (#529, scene/autopilot.js): a whole valid table of the catalog's genres, or nothing.
    autopilot(m) {
      const pilot = autopilot();
      if (!pilot || !pilot.validTable(m.table)) return null;
      return { type: "autopilot", table: JSON.parse(JSON.stringify(m.table)) };
    },
    // The holiday banner (#690, scene/holiday-banner.js): the whole config, its exact keys and valid, or nothing.
    banner(m) {
      const rules = holidayBanner();
      const { type, ...config } = m;
      if (!rules || !rules.check(config)) return null;
      return { type, ...config, texts: [...config.texts] };
    },
  };

  const LIVELINESS = ["calm", "normal", "lively"];

  function validate(m) {
    if (!isObject(m) || !Object.hasOwn(validators, m.type)) return null;
    return validators[m.type](m);
  }

  return { validate, GREETINGS_MAX, INTERACTIONS };
});
