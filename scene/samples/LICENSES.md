# Samples: sources and licenses

Every file in this folder comes from two libraries by Versilian Studios, both released under **CC0 1.0 Universal** (public domain dedication, no attribution required; credited here anyway):

- **VSCO 2 Community Edition** — https://github.com/sgossner/VSCO-2-CE (CC0 1.0): marimba, flute, clarinet, trumpet with straight mute, solo contrabass pizzicato, harp.
- **Versilian Community Sample Library (VCSL)** — https://github.com/sgossner/VCSL (CC0 1.0): upright piano (Yamaha), vibraphone (soft mallets), tenor saxophone, kalimba, hi-hat, modern snare, suspended cymbals, congas, bongos, güiro, claves, cowbell, claps, shaker, tambourine, cajón.

`scripts/build-samples.js` rebuilds this folder: it downloads the chosen WAVs, trims them, converts them to mono OGG Vorbis and writes `samples.js` (the note → file map). The source libraries name notes with middle C = C3; the map uses scientific pitch (middle C = C4), checked with `node scripts/build-samples.js --check`.

Nothing here is fetched at runtime: the scene loads these files from the repo.
