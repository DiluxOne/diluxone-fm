# Samples: sources and licenses

Every file in this folder comes from libraries released under **CC0 1.0 Universal** (public domain dedication, no attribution required; credited here anyway). Each library's own LICENSE file says so; the inventory links it, pinned to the commit used:

- **VSCO 2 Community Edition**, by Versilian Studios — https://github.com/sgossner/VSCO-2-CE: marimba, flute, clarinet, trumpet with straight mute, harp.
- **Versilian Community Sample Library (VCSL)**, by Versilian Studios — https://github.com/sgossner/VCSL: upright piano (Yamaha), vibraphone (soft mallets), tenor saxophone, kalimba, congas, bongos, güiro, claves, cowbell, claps, shaker, tambourine, cajón.
- **Virtuosity Drums**, by Versilian Studios and Karoryfer Samples — https://github.com/sfzinstruments/virtuosity_drums: the studio kit (`kits/studio/`): kick and snare from their close mics, cross-stick, hi-hat closed, open and pedal, ride, ride bell and crash from the overheads.
- **Swirly Drums**, by Karoryfer Samples — https://github.com/sfzinstruments/karoryfer.swirly-drums: the brushes (`kits/brushes/`): brushed snare and sweeps, hi-hat, foot hi-hat, ride.
- **Sneakybass**, by Karoryfer Samples — https://github.com/sfzinstruments/karoryfer.sneakybass: the upright bass (fingered pizzicato).
- **Swagbass**, by Karoryfer Samples (D. Smolken) — https://github.com/sfzinstruments/karoryfer.swagbass: the electric bass (flatwounds, neck pickup).
- **FreePats Spanish classical guitar**, by Roberto Gordo Saez for the FreePats project — https://github.com/freepats/spanish-classical-guitar: the nylon guitar.

The kits and the basses keep velocity layers (soft → hard) and round robins: each lane or note is a folder of `<layer>-<round robin>.ogg`, all with one shared gain so the layers keep their real dynamics (scene/multisample.js plays them).

`scripts/build-samples.js` rebuilds this folder: it downloads the chosen WAVs, trims them, converts them to mono OGG Vorbis and writes `samples.js` (the note → file map). The source libraries name notes with middle C = C3; the map uses scientific pitch (middle C = C4), checked with `node scripts/build-samples.js --check`.

`INVENTORY.json` lists every audio file in this folder with its license (CC0-1.0), author, the exact source file (a GitHub URL pinned to a commit of the library) and the SHA-256 of both the source WAV and the shipped OGG, plus how it was processed. It is the evidence to answer a false Content ID or copyright claim. `tests/samples.test.js` fails if a file is missing from it, is not CC0 or no longer matches its checksum; `node scripts/build-samples.js --inventory` rewrites it for the files already built.

Nothing here is fetched at runtime: the scene loads these files from the repo.
