// #555: the ball a person throws for Estelita and a dog friend goes to one of them, about evenly, and never to the
// same one more than 2 throws in a row. Each throw has a favourite drawn from the session's own random stream, and
// the favourite wins by how they run (it runs, the other trots and waits short of the ball), never by a jump.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, seeded, fakeContext } = require("./helpers/scene-sandbox.js");

const TEMPERS = ["playful", "shy", "hyper", "puppy"];

const longestRun = (wins) => {
  let best = 0;
  let run = 0;
  wins.forEach((w, i) => {
    run = i && w === wins[i - 1] ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return best;
};

// Runs the beach with a friend playing ball; returns the throws' favourites, the fetched winners and what onFrame
// gathered. force: "her" or "friend", every throw's favourite (set on the session as each throw is drawn).
// The owner's look (scene/human.js) draws from Math.random: seeded here too, so a run repeats exactly.
// fps: frames a second of the scene's clock; each moves at most 0.1 s, as scene/main.js steps them, so below 10 fps
// (a loaded machine) the dogs move slower than the clock runs.
function playBall({ temperament, seed, seconds = 150, force = null, onFrame = null, onFetched = null, fps = 30 }) {
  const random = Math.random;
  Math.random = seeded(seed * 7 + 1);
  try {
    return playBallSeeded({ temperament, seed, seconds, force, onFrame, onFetched, fps });
  } finally {
    Math.random = random;
  }
}

function playBallSeeded({ temperament, seed, seconds, force, onFrame, onFetched, fps }) {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const out = { favs: [], wins: [], FM };
  let life = null;
  let dog = null;
  const session = () => {
    const e = life && life.entities.find((x) => x.kind === "dog" && x.friendSession);
    return e ? e.friendSession : null;
  };
  FM.activity = {
    emit: (e) => {
      if (e.kind !== "friend") return;
      const s = session();
      if (e.phase === "throw" && s) {
        if (force) s.fav = force;
        out.favs.push(s.fav);
      }
      if (e.phase === "fetched") {
        out.wins.push(e.by);
        if (onFetched) onFetched({ FM, by: e.by, her: dog.info(), friend: life.entities.find((x) => x.kind === "dog" && x.friendSession && !x.leashed) });
      }
    },
  };
  life = FM.life.create({ random: seeded(seed) });
  dog = FM.estelita.create({ random: seeded(seed + 1) });
  FM.life.setDensity(0);
  const env = { estelita: "watching_sea", waves: 0.5, bpm: 90, light: 1, period: "day", life };
  const ctx = fakeContext();
  const dt = Math.min(0.1, 1 / fps);
  for (let i = 0; i < fps * seconds; i++) {
    const t = (i * 1000) / fps;
    if (i === fps) FM.life.trigger("friend", { friend: { temperament, plan: ["ball"] } });
    dog.update(dt, t, env);
    life.update(dt, t, env, dog.info());
    if (i % 2 === 0) {
      life.draw(ctx, t, env, "back", dog.info().y);
      dog.draw(ctx, t, env);
      life.draw(ctx, t, env, "front", dog.info().y);
    }
    const f = life.friend;
    if (onFrame) onFrame({ FM, life, t, her: dog.info(), friend: life.entities.find((e) => e.kind === "dog" && e.friendSession && !e.leashed), routine: f && f.phase === "play" ? f.routine : null, ball: f && f.ball });
  }
  return out;
}

test("C1: 200 throws per temper: Estelita wins 35% to 65%, never 3 in a row", () => {
  const FM = load(["estelita.js", "human.js", "life.js"]);
  const { drawFavourite } = FM.friends;
  assert.equal(typeof drawFavourite, "function", "drawFavourite is exported on FM.friends");
  for (const temper of TEMPERS) {
    for (const seed of [1, 2, 3]) {
      const rnd = seeded(seed * 97 + temper.length);
      const wins = [];
      for (let i = 0; i < 200; i++) wins.push(drawFavourite(rnd, wins, temper));
      assert.ok(wins.every((w) => w === "her" || w === "friend"), wins.join(","));
      const share = wins.filter((w) => w === "her").length / wins.length;
      assert.ok(share >= 0.35 && share <= 0.65, `${temper} seed ${seed}: Estelita wins ${(share * 100).toFixed(0)}%`);
      assert.ok(longestRun(wins) <= 2, `${temper} seed ${seed}: ${longestRun(wins)} in a row`);
    }
  }
  // The temper tilts it a little: a puppy gets there later, a hyper dog earlier.
  const shareOf = (temper) => {
    const rnd = seeded(7);
    const wins = [];
    for (let i = 0; i < 4000; i++) wins.push(drawFavourite(rnd, wins, temper));
    return wins.filter((w) => w === "her").length / wins.length;
  };
  assert.ok(shareOf("puppy") > shareOf("playful") && shareOf("playful") > shareOf("hyper"), `puppy ${shareOf("puppy")}, playful ${shareOf("playful")}, hyper ${shareOf("hyper")}`);
});

test("C1: on the beach the drawn favourite brings the ball back, and nobody wins 3 in a row", () => {
  let her = 0;
  let friend = 0;
  for (const temperament of TEMPERS) {
    for (const seed of [3, 8]) {
      const out = playBall({ temperament, seed });
      assert.ok(out.wins.length >= 2, `${temperament} seed ${seed}: ${out.wins.length} fetches`);
      assert.deepEqual(out.wins, out.favs.slice(0, out.wins.length), `${temperament} seed ${seed}: the winners are the favourites`);
      assert.ok(longestRun(out.wins) <= 2, `${temperament} seed ${seed}: ${out.wins.join(",")}`);
      her += out.wins.filter((w) => w === "her").length;
      friend += out.wins.filter((w) => w === "friend").length;
    }
  }
  assert.ok(her > 0 && friend > 0, `Estelita ${her}, the friend ${friend}`);
});

test("C2: whoever is the favourite, neither dog jumps, and the carrier's mouth is on the ball when it takes it", () => {
  for (const force of ["her", "friend"]) {
    for (const temperament of ["playful", "puppy"]) {
      let last = null;
      const worst = { her: 0, friend: 0 };
      let ballAt = null; // the ball on the sand, as it was drawn last frame
      const touches = [];
      const out = playBall({
        temperament,
        seed: 5,
        seconds: 120,
        force,
        onFrame: ({ FM, her, friend, routine, ball }) => {
          ballAt = ball && ball.state === "ground" ? { x: ball.x, y: ball.y } : ballAt;
          if (routine !== "ball" || !friend) {
            last = null;
            return;
          }
          const now = { her: [her.x, her.y], friend: [friend.x, friend.y] };
          if (last) {
            // The most a frame allows: her run (scene/estelita.js) or the friend's, for its temper, at that row, with
            // room for the last steps of a pickup and a step back from her.
            const top = { her: 400 * FM.estelita.UNIT_M, friend: FM.friends.GAIT_MS.run * FM.friends.TEMPERAMENTS[temperament].speed };
            for (const who of ["her", "friend"]) {
              const step = Math.hypot(now[who][0] - last[who][0], (now[who][1] - last[who][1]) / FM.estelita.K) / FM.space.ppm(now[who][1]);
              worst[who] = Math.max(worst[who], step / ((top[who] + 1.2) / 30));
            }
          }
          last = now;
        },
        onFetched: ({ FM, by, her, friend }) => {
          const mouth = FM.ball.mouthAnchor(by === "her" ? her : friend);
          touches.push(ballAt ? Math.hypot(mouth.x - ballAt.x, mouth.y - ballAt.y) : null);
        },
      });
      const tag = `${force} favourite, ${temperament}`;
      assert.ok(out.wins.length >= 2, `${tag}: ${out.wins.length} fetches`);
      assert.ok(out.wins.every((w) => w === force), `${tag}: ${out.wins.join(",")}`);
      for (const who of ["her", "friend"]) assert.ok(worst[who] <= 1, `${tag}: ${who} moved ${worst[who].toFixed(2)} times its top speed in a frame`);
      for (const d of touches) assert.ok(d !== null && d <= out.FM.ball.TOUCH_PX, `${tag}: the mouth ${d && d.toFixed(1)} px from the ball when it took it`);
    }
  }
});

// The full suite on a loaded runner drew the scene at a few frames a second: the dogs moved 0.1 s a frame while the
// ball's turns counted the clock, so her favourite turn ran out before her head got down to it, and the friend took
// three in a row. The turns count the dogs' own time: at 3 frames a second the favourite still brings it back.
test("C1: at 3 frames a second the drawn favourite still brings the ball back, and nobody wins 3 in a row", () => {
  for (const temperament of ["playful", "puppy"]) {
    for (const force of ["her", null]) {
      const out = playBall({ temperament, seed: 4, seconds: 420, fps: 3, force });
      const tag = `${temperament}, ${force || "drawn"} favourite`;
      assert.ok(out.wins.length >= 2, `${tag}: ${out.wins.length} fetches`);
      assert.deepEqual(out.wins, out.favs.slice(0, out.wins.length), `${tag}: the winners are the favourites`);
      assert.ok(longestRun(out.wins) <= 2 || force, `${tag}: ${out.wins.join(",")}`);
    }
  }
});

// A friend's game froze on the live beach (tests/stuck-live-day-7): the owner threw the ball onto the feet of someone
// sitting in a beach chair, where neither dog's mouth could get to it, and both stood still by it for 20 s. Someone
// who stays put on the sand is no place for the thrown ball: here a chair sitter is held right where each throw is
// aimed (the middle of its 4 to 7 m toward the dogs), and every ball lands clear of their body.
test("a thrown ball never lands on someone sitting on the sand", () => {
  for (const seed of [3, 8]) {
    let sitter = null;
    const misses = [];
    let throws = 0;
    playBall({
      temperament: "playful",
      seed,
      seconds: 120,
      onFrame: ({ FM, life, t, her, friend }) => {
        const f = friend && friend.friendSession;
        if (!f || !f.owner) return;
        const G = FM.space.toGround;
        if (!sitter) {
          FM.life.trigger("chair");
          sitter = { person: null };
        }
        if (!sitter.person) sitter.person = life.entities.find((e) => e.kind === "person" && e.style === "chair" && !e.friendSession) || null;
        if (!sitter.person) return;
        const ow = G(f.owner.x, f.owner.y);
        const a = G(her.x, her.y);
        const b = G(friend.x, friend.y);
        const mid = { X: (a.X + b.X) / 2, Z: (a.Z + b.Z) / 2 };
        const l = Math.hypot(mid.X - ow.X, mid.Z - ow.Z) || 1;
        if (f.held) {
          const at = { X: ow.X + ((mid.X - ow.X) / l) * 5.5, Z: ow.Z + ((mid.Z - ow.Z) / l) * 5.5 };
          sitter.at = FM.space.fromGround(at.X, at.Z);
        }
        // Held there, seated, whatever the beach's own update made of them.
        if (sitter.at) Object.assign(sitter.person, { x: sitter.at[0], y: sitter.at[1], sitAt: sitter.at[0], sit: 1, sitUntil: t + 1e9, want: 0, vx: 0 });
        const ball = f.ball; // the session's own ball: where it lands (X, Z) and when it left the hand
        if (ball && ball.state === "flying" && ball.since !== sitter.lastThrow) {
          sitter.lastThrow = ball.since;
          throws++;
          const s = G(sitter.person.x, sitter.person.y);
          const d = Math.hypot(ball.X - s.X, ball.Z - s.Z);
          if (d < FM.space.FOOTPRINT.personSitting + 0.5) misses.push(d.toFixed(2));
        }
      },
    });
    assert.ok(throws >= 2, `seed ${seed}: ${throws} throws`);
    assert.deepEqual(misses, [], `seed ${seed}: balls landed this close to the sitter (m)`);
  }
});
