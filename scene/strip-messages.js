// The messages that rotate in the bottom strip (scene/ticker.js): the AI disclosure, the help tips (scene/help.js),
// the nap note and any custom ones the control center adds (the weather is a fixed line under the live pill, #437,
// not a strip message). Since #443 the strip also carries the radio's activity: what is playing and the vote (built
// from live data, never stored), how to take part (editable texts), and three kinds with no text that only switch
// something on or off and say how long it stays: the greeting bubbles, the visit lines and the reply line. Each has its own text(s), on/off, how often it comes
// (everySec) and how long it stays (showSec). The defaults live here so the scene and the controller's settings
// agree; the controller validates and stores the edited list and pushes it to the scene.
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const mod = factory(isNode ? require("./help.js") : root.FM.help, isNode ? require("./catalog.js") : root.FM.catalog, isNode ? require("./genres.js") : root.FM.genres);
  if (isNode) module.exports = mod;
  else (root.FM = root.FM || {}).stripMessages = mod;
})(typeof self !== "undefined" ? self : this, function (help, catalog, genres) {
  const LIMITS = {
    // Characters of one message: what the band (scene/styles.css) shows in two lines of ordinary text at 1280×720 at
    // its largest size, 32px (#318, #373, #515, #564: about 51 characters a line). A saved text over it is shortened on
    // load (controller/settings.ts).
    textMax: 90,
    textsMax: 60, // lines of the tips item
    itemsMax: 37, // the 10 built-in items (#530's invite included) and the 27 custom ones the old limit of 30 left room for (#443)
    everySec: [10, 86_400],
    showSec: [3, 120],
    // A greeting bubble stays at least 8 seconds at any setting (#443 C3).
    showSecOf: { greetings: [8, 120] },
    // The invitations to greet (#530, the invite kind): when the first one comes after the scene starts, and how long
    // the bubbles stay quiet before one shows. Only this kind carries them.
    firstSec: [10, 3600],
    quietSec: [0, 3600],
  };
  const KINDS = ["ai", "tips", "nap", "playing", "vote", "howto", "greetings", "invite", "visits", "reply", "custom"];
  const BUILT_IN = ["ai", "tips", "nap", "playing", "vote", "howto", "greetings", "invite", "visits", "reply"];
  // The kinds whose text the scene builds (playing, vote) or that have no line of their own: none is stored.
  const NO_TEXT = ["playing", "vote", "greetings", "visits", "reply"];
  // The kinds with several texts that rotate.
  const MANY_TEXTS = ["tips", "howto", "invite"];
  // The invitations to greet (#530): a greeting bubble at the bottom right when the greetings have been quiet a while
  // (scene/ticker.js createGreetings), not a strip line.
  const INVITE = ["Mandá tus saludos y salen en pantalla", "Decinos algo lindo en el chat y lo publicamos", "¿Desde dónde nos mirás? Contanos en el chat"];
  const REPLY_TEXT = "La radio le respondió al chat";
  // The closed vote (#486): the music is chosen by number. LEGACY_HOWTO: the first line before it, which a saved list
  // still holding it gets replaced (controller/screen-messages.ts withHowto).
  // What they offer is what the radio grants, in words it reads (#697, tests/suggestions.test.mts): never the speed,
  // the hour or the sky.
  const HOWTO = [
    "Escribí 1, 2 o 3 para elegir la música que sigue",
    "Pedí una onda: tranqui, arriba, de noche",
    'Pedile a Estelita "que juegue con la pelota" o "que corra"',
    'Pedile a Estelita "que juegue con otro perro"',
    "Saludá a Estelita y salís en pantalla",
  ];
  const LEGACY_HOWTO = { "Escribí un género: cumbia, jazz, lofi…": HOWTO[0] };
  const showRange = (kind) => LIMITS.showSecOf[kind] || LIMITS.showSec;
  // The activity kinds that fill the band when nothing else is due, in this order by default (#443), and the order the
  // due ones go first; Administración > Mensajes en pantalla changes it (#515).
  const ORDER = ["playing", "vote", "howto"];
  // The band's text size (#564): normal 24 px, large 28 px (the default) and extra large 32 px at 1280×720, the steps
  // `--type-band-normal`, `--type-band` and `--type-band-xl` of scene/styles.css; Mensajes en pantalla sets it.
  const SIZES = ["normal", "large", "xlarge"];
  const SIZE_DEFAULT = "large";

  // Every distinct tip, in the order the strip used to rotate them.
  function tipTexts() {
    const seen = new Set();
    for (let i = 0; i < 6 * 12 && seen.size < LIMITS.textsMax; i++) seen.add(help.tip(i));
    return [...seen];
  }

  function defaults() {
    return [
      { id: "ai", kind: "ai", enabled: true, texts: ["Esta música es creada con inteligencia artificial en tiempo real"], everySec: 300, showSec: 8 },
      { id: "tips", kind: "tips", enabled: true, texts: tipTexts(), everySec: 200, showSec: 8 },
      { id: "nap", kind: "nap", enabled: true, texts: ["Estelita está de siesta · la radio sigue sola"], everySec: 240, showSec: 10 },
      { id: "playing", kind: "playing", enabled: true, texts: [], everySec: 40, showSec: 8 },
      { id: "vote", kind: "vote", enabled: true, texts: [], everySec: 30, showSec: 8 },
      { id: "howto", kind: "howto", enabled: true, texts: HOWTO.slice(), everySec: 45, showSec: 8 },
      { id: "greetings", kind: "greetings", enabled: true, texts: [], everySec: 60, showSec: 10 },
      { id: "invite", kind: "invite", enabled: true, texts: INVITE.slice(), everySec: 300, showSec: 8, firstSec: 90, quietSec: 150 },
      { id: "visits", kind: "visits", enabled: true, texts: [], everySec: 60, showSec: 8 },
      { id: "reply", kind: "reply", enabled: true, texts: [], everySec: 60, showSec: 8 },
    ];
  }

  // "Suena: cumbia tranqui" from the music on air ({ genre, style, vibe }), the style's name when it has one, and a
  // library track's own name after a middle dot when it has one (#501, "Suena: Pop tranqui · Brisa en la rambla");
  // null without music.
  function playingText(music, name) {
    const label = playingLabel(music);
    if (!label) return null;
    return `Suena: ${label}${typeof name === "string" && name ? ` · ${name}` : ""}`;
  }
  // The music on air in words, "cumbia villera tranqui": the one source of the band's "Suena:" and the vote panel's
  // "ahora:" (#515), so both name what really plays; null without music.
  function playingLabel(music) {
    const preset = music && genres.get(music.genre, music.style);
    const vibe = music && catalog.VIBE_LABELS[music.vibe];
    return preset && vibe ? `${preset.name} ${vibe}` : null;
  }

  const clock = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  // "4 votos", "1 voto": a count apart from the option's number (#515).
  const votesWord = (n) => `${n} ${n === 1 ? "voto" : "votos"}`;
  // The closed vote's options as one line (#486, #515): "[1] Cumbia 4 votos · [2] Rock 2 votos · [3] Pop 0 votos", each
  // number in its badge and its count apart; `short` leaves the "votos" words out. Labels and counts only.
  function optionsText(options, short = false) {
    return options.map((o) => `[${o.n}] ${o.label} ${short ? o.votes : votesWord(o.votes)}`).join(" · ");
  }
  // The first of `texts` that fits the band (LIMITS.textMax), else the last one cut to it.
  const fit = (texts) => texts.find((t) => t.length <= LIMITS.textMax) || texts[texts.length - 1].slice(0, LIMITS.textMax);
  // The top values of a field as "cumbia 4 · reggae 2", as many as fit beside `rest`.
  function topValues(field, head, rest) {
    const values = field.values.slice(0, 3).map((v) => `${v.label} ${v.votes}`);
    while (values.length > 1 && `${head}${values.join(" · ")}${rest}`.length > LIMITS.textMax) values.pop();
    return values.join(" · ");
  }
  // The most voted field of a list, or null when nobody voted.
  function mostVoted(fields) {
    let top = null;
    let most = 0;
    for (const f of fields) {
      const sum = (f.values || []).reduce((n, v) => n + v.votes, 0);
      if (sum > most) [top, most] = [f, sum];
    }
    return top;
  }

  // A closed vote nobody voted (#587): what stays and the one countdown, "Seguimos con Pop · cambia en 3:04", in the band
  // and the vote panel alike; never a line that says nobody is there. `left`: ms until the music's change.
  function keepsText(result, left) {
    return `Seguimos con ${result.label} · cambia en ${clock(left)}`;
  }
  // A closed vote nobody voted whose next block plays other music (#605: the schedule takes over): what comes next and
  // when, "Ahora: Pop tranqui · empieza en 3:04". A result without `kept` (an older controller) reads as kept.
  function changesText(result, left) {
    return `Ahora: ${result.next || result.label} · empieza en ${clock(left)}`;
  }
  // What a closed vote nobody voted says: what stays (keepsText), or what comes next when the music changes.
  function quietText(result, left) {
    return result.kept === false ? changesText(result, left) : keepsText(result, left);
  }

  // The band's vote line from the latest vote message (controller/block.ts), labels and counts only, with the one
  // countdown on air (#515): "Votación: [1] Cumbia 4 votos · [2] Rock 2 votos · [3] Pop 0 votos · cierra en 3:12" in the
  // closed vote (the "votos" words go first when it does not fit), "Votación: cumbia 4 · reggae 2 · cierra en 3:12" in
  // the open one. After the close, the final counts of the result, "cambia en m:ss" and what comes next ("· sigue
  // Pop"); when nobody voted, what stays (#587: keepsText, "Seguimos con Pop · cambia en 3:04"), or what comes next
  // when the music changes all the same (#605: changesText, "Ahora: Pop tranqui · empieza en 3:04"). Null with no
  // votes and no result.
  function voteText(vote, now) {
    if (!vote || !Array.isArray(vote.fields)) return null;
    // One option (#569): nothing to choose, no vote line (the panel stays hidden too, scene/vote-panel.js).
    if (Array.isArray(vote.options) && vote.options.length === 1) return null;
    const result = now >= vote.closesAt && vote.result ? vote.result : null;
    if (result) {
      const tail = ` · cambia en ${clock(vote.endsAt - now)} · sigue ${result.label}`;
      const head = "Votación cerrada: ";
      if (result.options) {
        if (!result.options.some((o) => o.votes > 0)) return fit([quietText(result, vote.endsAt - now)]);
        return fit([`${head}${optionsText(result.options)}${tail}`, `${head}${optionsText(result.options, true)}${tail}`, `Votación cerrada${tail}`]);
      }
      const top = mostVoted(result.fields || []);
      if (!top) return fit([quietText(result, vote.endsAt - now)]);
      return fit([`${head}${topValues(top, head, tail)}${tail}`, `Votación cerrada${tail}`]);
    }
    const left = now < vote.closesAt ? `cierra en ${clock(vote.closesAt - now)}` : `cambia en ${clock(vote.endsAt - now)}`;
    // The closed vote: its options, numbered, with their counts (0 included), from the moment it opens.
    if (Array.isArray(vote.options) && vote.options.length) {
      return fit([`Votación: ${optionsText(vote.options)} · ${left}`, `Votación: ${optionsText(vote.options, true)} · ${left}`]);
    }
    const top = mostVoted(vote.fields);
    if (!top) return null;
    return fit([`Votación: ${topValues(top, "Votación: ", ` · ${left}`)} · ${left}`]);
  }

  // The vote line's forms, longest first (#636): voteText, then shorter ones the band shows when the long one would
  // cover Estelita. The closed vote keeps every option with its number: "[1] Bossa 0 · [2] Reggae 0 · cierra en 20:18",
  // then "Votá: [1] Bossa · [2] Reggae"; the open vote "cumbia 4 · reggae 2 · cierra en 3:12"; a result "Ganó: Pop ·
  // cambia en 3:04". Labels and counts only, from the same templates; an empty list with no vote line.
  function voteForms(vote, now) {
    const full = voteText(vote, now);
    if (!full) return [];
    const forms = [full];
    const result = now >= vote.closesAt && vote.result ? vote.result : null;
    if (result) {
      const voted = result.options ? result.options.some((o) => o.votes > 0) : Boolean(mostVoted(result.fields || []));
      if (voted) forms.push(`Ganó: ${result.label} · cambia en ${clock(vote.endsAt - now)}`);
    } else {
      const left = now < vote.closesAt ? `cierra en ${clock(vote.closesAt - now)}` : `cambia en ${clock(vote.endsAt - now)}`;
      if (Array.isArray(vote.options) && vote.options.length) {
        forms.push(`${optionsText(vote.options, true)} · ${left}`, `Votá: ${vote.options.map((o) => `[${o.n}] ${o.label}`).join(" · ")}`);
      } else {
        const top = mostVoted(vote.fields);
        if (top) forms.push(`${top.values.slice(0, 3).map((v) => `${v.label} ${v.votes}`).join(" · ")} · ${left}`);
      }
    }
    return [...new Set(forms)];
  }

  // What plays, longest first (#636): "Suena: Pop tranqui · Brisa en la rambla", then "Suena: Pop tranqui".
  function playingForms(music, name) {
    const full = playingText(music, name);
    return full ? [...new Set([full, playingText(music)])] : [];
  }

  return { LIMITS, KINDS, BUILT_IN, ORDER, SIZES, SIZE_DEFAULT, NO_TEXT, MANY_TEXTS, REPLY_TEXT, HOWTO, INVITE, LEGACY_HOWTO, showRange, defaults, tipTexts, playingText, playingLabel, votesWord, optionsText, keepsText, changesText, quietText, voteText, voteForms, playingForms };
});
