# Music research (genre bible)

Copied verbatim on 2026-10-25 from the DiluxOne FM music research (`diluxone-fm-research`). It is the source the genre presets in `presets/genres/` are ported from. Each preset names the bible preset it comes from in its `research` field.

- `genres.json`: 55 genre presets, validated by `genre-preset.schema.json`.
- `genres.md`: the same genres for people, with grids, composer rules, engine requirements, the synth recipes and the review of the engine's first 6 genres.
- `SOURCES.md`: the sources behind each preset. The keys are used in every preset's `sources`.
- `legal-musica.md`: licensing and platform policies for the stream's music. It is not legal advice. Conclusion: the radio plays its own generative music, never other people's songs, and never names artists on air.

Do not edit these files to change how a genre plays: change the preset in `presets/genres/` and run `node scripts/build-genres.js`.
