// The on-air type scale for the canvas (#441): the same steps, in px at 1280×720, as the CSS custom properties
// `--type-…` in scene/styles.css (tests/type-scale.test.js keeps them equal). No on-air text is under 18 px.
(function (root) {
  const FM = (root.FM = root.FM || {});
  FM.typeScale = Object.freeze({
    tag: 18,
    small: 18,
    voteHead: 20,
    pill: 22,
    bubble: 22,
    body: 24,
    bandNormal: 24, // #564: the bottom band's steps, by its setting
    band: 28,
    bandXl: 32,
    logo: 50,
  });
})(typeof self !== "undefined" ? self : this);
