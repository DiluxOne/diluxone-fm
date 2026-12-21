// A preload (`node --import ./tests/helpers/shift-clock.mjs`) that moves the process's clock to today at the
// Argentina hour in FM_TEST_CLOCK_AT ("HH:MM", #566): Date.now() and new Date() with no argument run from there,
// keeping their pace. Timers and performance are not touched. With no hour set it changes nothing.
const at = process.env.FM_TEST_CLOCK_AT;
if (at) {
  const m = /^(\d{2}):(\d{2})$/.exec(at);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`FM_TEST_CLOCK_AT must be HH:MM, got ${JSON.stringify(at)}`);
  const ART = -3 * 3_600_000; // Argentina time, UTC-3 all year
  const RealDate = Date;
  const realNow = RealDate.now();
  const day = Math.floor((realNow + ART) / 86_400_000) * 86_400_000; // today's midnight in Argentina, as if UTC
  const target = day - ART + (Number(m[1]) * 60 + Number(m[2])) * 60_000;
  const offset = target - realNow;
  // A Proxy keeps everything else of Date (parse, UTC, instanceof, the prototype) as it is.
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length === 0 ? [RealDate.now() + offset] : args, newTarget),
    apply: () => new RealDate(RealDate.now() + offset).toString(),
    get: (target, key) => (key === "now" ? () => RealDate.now() + offset : Reflect.get(target, key)),
  });
}
