// One perspective for everything on the beach: a pinhole camera CAMERA_HEIGHT_M above the sand, looking at
// the horizon. On the flat ground, a point Z meters away shows on row HORIZON + FOCAL·h/Z, and something
// standing there is FOCAL/Z = (y − HORIZON)/h pixels per meter tall: double the distance to the horizon line,
// double the size. Every figure is sized in meters with this, and footprints are compared in meters on the
// ground, so Estelita, people, dogs and birds keep their real proportions and never walk through each other.
(function (root) {
  const FM = (root.FM = root.FM || {});
  const CAMERA_HEIGHT_M = 2.4;
  const HORIZON = 292; // same row as the beach's horizon
  const FOCAL = 960; // px; matches the 0.32 depth foreshortening the figures use around row 600
  const CENTER_X = 640;

  // Pixels per meter for something standing on ground row y.
  function ppm(y) {
    return Math.max(1, y - HORIZON) / CAMERA_HEIGHT_M;
  }

  // Screen point on the ground → ground meters { X across, Z away from the camera }.
  function toGround(x, y) {
    const p = ppm(y);
    return { X: (x - CENTER_X) / p, Z: FOCAL / p };
  }

  // Ground meters → screen point.
  function fromGround(X, Z) {
    const y = HORIZON + (FOCAL * CAMERA_HEIGHT_M) / Z;
    return [CENTER_X + X * ppm(y), y];
  }

  // Real sizes, in meters.
  const SIZE = {
    estelitaWithers: 0.76,
    estelitaEars: 1.06,
    adult: [1.55, 1.9],
    gull: 0.42, // standing, head included
    sanderling: 0.16,
    umbrella: 2.1,
  };

  // Footprints on the ground (radius in meters) for keeping everyone apart.
  const FOOTPRINT = { estelita: 0.42, estelitaLow: 0.22, person: 0.28, personCrouching: 0.4, personSitting: 0.5, umbrellaPole: 0.15, umbrellaShade: 0.8 };

  FM.space = { CAMERA_HEIGHT_M, HORIZON, FOCAL, CENTER_X, ppm, toGround, fromGround, SIZE, FOOTPRINT };
})(typeof self !== "undefined" ? self : this);
