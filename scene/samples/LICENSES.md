# Samples: sources and licenses

Every file in this folder comes from libraries released under **CC0 1.0 Universal** (public domain dedication, no attribution required; credited here anyway). Each library's own LICENSE file says so; the inventory links it, pinned to the commit used:

- **VSCO 2 Community Edition**, by Versilian Studios — https://github.com/sgossner/VSCO-2-CE: marimba, flute, clarinet, trumpet with straight mute, harp.
- **Versilian Community Sample Library (VCSL)**, by Versilian Studios — https://github.com/sgossner/VCSL: upright piano (Yamaha), vibraphone (soft mallets), tenor saxophone, kalimba, congas, bongos, güiro, claves, cowbell, claps, shaker, tambourine, cajón.
- **Virtuosity Drums**, by Versilian Studios and Karoryfer Samples — https://github.com/sfzinstruments/virtuosity_drums: the studio kit (`kits/studio/`): kick and snare from their close mics, cross-stick, hi-hat closed, open and pedal, ride, ride bell and crash from the overheads.
- **Swirly Drums**, by Karoryfer Samples — https://github.com/sfzinstruments/karoryfer.swirly-drums: the brushes (`kits/brushes/`): brushed snare and sweeps, hi-hat, foot hi-hat, ride.
- **Sneakybass**, by Karoryfer Samples — https://github.com/sfzinstruments/karoryfer.sneakybass: the upright bass (fingered pizzicato).
- **Swagbass**, by Karoryfer Samples (D. Smolken) — https://github.com/sfzinstruments/karoryfer.swagbass: the electric bass (flatwounds, neck pickup).
- **FreePats Spanish classical guitar**, by Roberto Gordo Saez for the FreePats project — https://github.com/freepats/spanish-classical-guitar: the nylon guitar.
- **FreePats Button Accordion HN**, recorded by Jeff Stauffer and processed by michael02022 for the FreePats project — https://github.com/freepats/button-accordion-HN: the accordion (`accordion/`, retuned to A = 440).
- **FreePats Finger Bass YR**, by Andrea Biasior for the FreePats project — https://github.com/freepats/electric-bass-YR: the fingered electric bass (`finger/`).
- **FreePats Electric Guitar FSBS (clean)**, by the FreePats project — https://github.com/freepats/electric-guitar-FSBS-clean: the clean electric guitar on its bridge pickup (`guitar/`).
- **FreePats Synth Lead Square**, by Roberto Gordo Saez for the FreePats project — https://github.com/freepats/synth-square: the source of the cumbia keyboard (`keyboard/`), processed here with a light chorus, a slow vibrato and a band-limited brassy filter.
- VSCO 2 Community Edition also gives the solo violin (`violin/`).

Three Latin percussion instruments no CC0 library has come from **Freesound** (https://freesound.org), each sound marked CC0 on its page when it was built (the inventory keeps the date it was checked), pinned by its id and the SHA-256 of the HQ preview downloaded:

- **Timbales**, by Sassaby — sounds 533095 (high, macho), 533094 (low, hembra) and 533089 (high rimshot): `hits/timbaleta.ogg`, `hits/timbaletaLow.ogg`, `hits/timbalRim.ogg`.
- **Güira** (a metal güiro), by PhonosUPF — sound 496968: `hits/guiraLong.ogg` and `hits/guiraShort.ogg`, two strokes cut from it.
- **Bombo legüero**, by Patitodilluvio_ — sound 754166: `hits/bomboParche.ogg` (the skin) and `hits/bomboAro.ogg` (the wooden rim), single hits cut from it.

## Barks

Estelita's barks (`barks/`, played by `scene/sfx.js`) are short takes cut from **Freesound** recordings of medium-sized dogs, each sound marked CC0 on its page when it was built and pinned by its id and the SHA-256 of the HQ preview, band-limited (high-pass 250 Hz, low-pass 5 kHz or less) and peak-normalized:

- **Single barks**: sound 535457, "Single bark of a dog", by exe2be (`barks/single1.ogg`); sound 420447, "Barking 4.wav", by Mrthenoronha (`barks/single2.ogg`); sound 630648, "single bark - small to medium dog", by haulaway (`barks/single3.ogg`).
- **Double bark**: sound 155309, "Dog Double Bark", by Jace (`barks/double1.ogg`).
- **Playful yip** (at play): sound 502655, "Single Dog Bark (King Charles Spaniel)", by JovianSounds (`barks/yip1.ogg`).
- **Soft bark** (at night, quieter and darker): sound 699822, "Dog Bark.wav", by 8bitmyketison (`barks/soft1.ogg`).

The kits and the basses keep velocity layers (soft → hard) and round robins: each lane or note is a folder of `<layer>-<round robin>.ogg`, all with one shared gain so the layers keep their real dynamics (scene/multisample.js plays them).

`scripts/build-samples.js` rebuilds this folder: it downloads the chosen WAVs (and the Freesound previews), trims them, converts them to mono OGG Vorbis and writes `samples.js` (the note → file map). The source libraries name notes with middle C = C3; the map uses scientific pitch (middle C = C4), checked with `node scripts/build-samples.js --check`. A file already shipped that still matches its inventory entry is kept as is; `--force` rebuilds everything.

`INVENTORY.json` lists every audio file in this folder with its license (CC0-1.0), author, the exact source file (a GitHub URL pinned to a commit of the library, or the Freesound sound's id and page) and the SHA-256 of both the source WAV and the shipped OGG, plus how it was processed. It is the evidence to answer a false Content ID or copyright claim. `tests/samples.test.js` fails if a file is missing from it, is not CC0 or no longer matches its checksum; `node scripts/build-samples.js --inventory` rewrites it for the files already built.

Nothing here is fetched at runtime: the scene loads these files from the repo.
