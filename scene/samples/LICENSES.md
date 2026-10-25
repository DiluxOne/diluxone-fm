# Samples: sources and licenses

Every file in this folder comes from two libraries by Versilian Studios, both released under **CC0 1.0 Universal** (public domain dedication, no attribution required; credited here anyway):

- **VSCO 2 Community Edition** — https://github.com/sgossner/VSCO-2-CE (CC0 1.0): marimba, flute, clarinet, trumpet with straight mute, solo contrabass pizzicato, harp.
- **Versilian Community Sample Library (VCSL)** — https://github.com/sgossner/VCSL (CC0 1.0): upright piano (Yamaha), vibraphone (soft mallets), tenor saxophone, kalimba, hi-hat, modern snare, suspended cymbals, congas, bongos, güiro, claves, cowbell, claps, shaker, tambourine, cajón.

`scripts/build-samples.js` rebuilds this folder: it downloads the chosen WAVs, trims them, converts them to mono OGG Vorbis and writes `samples.js` (the note → file map). The source libraries name notes with middle C = C3; the map uses scientific pitch (middle C = C4), checked with `node scripts/build-samples.js --check`.

`INVENTORY.json` lists every audio file in this folder with its license (CC0-1.0), author, the exact source file (a GitHub URL pinned to a commit of the library) and the SHA-256 of both the source WAV and the shipped OGG, plus how it was processed. It is the evidence to answer a false Content ID or copyright claim. `tests/samples.test.js` fails if a file is missing from it, is not CC0 or no longer matches its checksum; `node scripts/build-samples.js --inventory` rewrites it for the files already built.

Nothing here is fetched at runtime: the scene loads these files from the repo.
