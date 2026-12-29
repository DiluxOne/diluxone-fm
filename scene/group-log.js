// The beach log's grouping (#332), shared by the scene (scene/activity.js: its burst summaries), the control
// center's Actividad feed (controller/control-server.ts) and the public site (site/public/group-log.js, a copy kept
// byte for byte equal by tests/beach-log.test.mts), so all of them tell the same story. Pure, with no dependency.
// groupLog(lines): lines oldest first ({at, kind, text}); keeps the last MAX_LINES and folds consecutive lines of one
// kind into one group, newest first ({at, kind, text, count}, with the newest line's other fields). A kind with a
// summary folds whatever its lines say (the group says the summary when they differ); any other kind, and any kind in
// `options.exact` (the control center's visit, whose dev lines are a visitor's distinct steps), folds only the same
// line repeated.
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else (root.FM = root.FM || {}).groupLog = mod;
})(typeof self !== "undefined" ? self : this, function () {
  const MAX_LINES = 300;
  const SUMMARIES = {
    person: "Pasaron varias personas",
    dog: "Pasaron varios perros",
    birds: "Llegaron varios pájaros",
    greet: "Varias personas saludaron a Estelita",
    fisherman: "Llegaron varios pescadores",
    catch: "Hubo varios piques en el muelle",
    bark: "Estelita ladró varias veces",
    estelita_action: "Estelita anduvo de acá para allá",
    estelita_whim: "Estelita hizo varias cosas por su cuenta",
    wake: "Estelita se levantó varias veces",
    track_started: "Empezaron varios temas",
    visit: "Varios del chat saludaron a Estelita",
    family: "Hay varias familias en la playa",
  };
  const has = (o, k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);

  function groupLog(lines, max, options) {
    const list = Array.isArray(lines) ? lines.slice(-(max || MAX_LINES)) : [];
    const exact = (options && options.exact) || [];
    const summarized = (kind) => has(SUMMARIES, kind) && exact.indexOf(kind) < 0;
    const groups = [];
    for (const line of list) {
      const last = groups[groups.length - 1];
      if (last && last.kind === line.kind && (last.text === line.text || summarized(line.kind))) {
        // The group takes the newest line's fields (its time, and a dev line's details), and says what it holds.
        const text = last.text === line.text ? line.text : SUMMARIES[line.kind];
        Object.assign(last, line, { text, count: last.count + 1 });
      } else groups.push(Object.assign({}, line, { count: 1 }));
    }
    return groups.reverse();
  }

  // A group as the log shows it: its line, and "×N" when it holds several.
  const format = (group) => (group.count > 1 ? `${group.text} ×${group.count}` : group.text);

  return { MAX_LINES, SUMMARIES, groupLog, format };
});
