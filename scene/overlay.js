// On-air text. Everything that comes from the chat or the brain goes in with textContent, never innerHTML.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const GREETING_SECONDS = 10;

  function create(doc) {
    const $ = (id) => doc.getElementById(id);
    const el = {
      clock: $("clock"), track: $("track"), screen: $("screen"), nextRound: $("next-round"),
      greeting: $("greeting"), greetingText: $("greeting-text"), nap: $("nap"), weather: $("weather"),
    };
    let greetings = [];
    let greetingIndex = 0;
    let greetingShownAt = 0;
    let nextRoundAt = null;

    function setText(node, text) {
      if (node.textContent !== text) node.textContent = text;
    }

    return {
      track(number, title) {
        setText(el.track, `Tema ${number} · ${title}`);
      },
      screen(text) {
        setText(el.screen, text);
      },
      greetings(items) {
        greetings = items;
        greetingIndex = 0;
        greetingShownAt = 0;
      },
      nextRound(at) {
        nextRoundAt = at;
      },
      weather(w) {
        setText(el.weather, `${w.temperature} °C · ${w.description}`);
        el.weather.hidden = false;
      },
      nap(on) {
        el.nap.hidden = !on;
      },
      tick(now) {
        setText(el.clock, FM.clock.hhmm12(new Date(now)));

        if (nextRoundAt) {
          const left = Math.max(0, Math.round((nextRoundAt - now) / 1000));
          setText(el.nextRound, `próxima ronda en ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`);
        }
        el.nextRound.hidden = !nextRoundAt;

        if (greetings.length && now - greetingShownAt > GREETING_SECONDS * 1000) {
          const g = greetings[greetingIndex % greetings.length];
          setText(el.greetingText, `${g.author} · ${g.text}`);
          greetingIndex++;
          greetingShownAt = now;
        }
        el.greeting.hidden = greetings.length === 0;
      },
    };
  }

  FM.overlay = { create };
})(typeof self !== "undefined" ? self : this);
