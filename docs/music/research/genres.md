# DiluxOne FM · Biblia de géneros

Presets de géneros argentinos y latinoamericanos (y la familia reggae, más los 6 géneros que ya tiene el motor) para el motor generativo de DiluxOne FM (Tone.js, grillas de pasos). Cada género tiene una sección para leer y su objeto en `genres.json`, validado contra `genre-preset.schema.json`. Las fuentes de cada género están al pie de su sección y todas juntas en `SOURCES.md`.

Generado el 2026-10-25 · 63 presets · versión 1.0.0.

## Índice

| # | Preset | id | Región | Compás | BPM motor (punto dulce) | Playa (0-5) | Confianza | 1er set |
|---|---|---|---|---|---|---|---|---|
| 1 | [Cumbia argentina](#cumbia-argentina) | `cumbia_argentina` | Argentina (AMBA, Litoral, NOA) | 2/4 (escrito también en 4/4) | 95-115 (104) | 4 | alta | sí |
| 2 | [Cumbia santafesina](#cumbia-santafesina) | `cumbia_santafesina` | Santa Fe, Argentina | 2/4 (escrito también en 4/4) | 96-110 (102) | 4 | media |  |
| 3 | [Cumbia villera](#cumbia-villera) | `cumbia_villera` | Conurbano bonaerense, Argentina | 2/4 (escrito también en 4/4) | 92-104 (96) | 2 | media |  |
| 4 | [Cumbia pop](#cumbia-pop) | `cumbia_pop` | Argentina y Uruguay (2010s-2020s) | 2/4 (escrito también en 4/4) | 92-106 (98) | 3 | media |  |
| 5 | [Cuarteto cordobés](#cuarteto) | `cuarteto` | Córdoba, Argentina | 2/4 | 105-130 (116) | 2 | media |  |
| 6 | [Chacarera](#chacarera) | `chacarera` | Santiago del Estero y NOA, Argentina | 6/8 + 3/4 (sesquiáltera) | 92-110 (100) | 3 | media | sí |
| 7 | [Zamba](#zamba) | `zamba` | NOA (Salta, Tucumán), Argentina | 6/8 + 3/4 (sesquiáltera) | 60-76 (64) | 5 | media | sí |
| 8 | [Chamamé](#chamame) | `chamame` | Corrientes y Litoral, Argentina (y Paraguay/sur de Brasil) | 6/8 con 3/4 (birritmia) | 76-100 (84) | 4 | media | sí |
| 9 | [Tango](#tango) | `tango` | Buenos Aires y Montevideo (Río de la Plata) | 4/4 (antes 2/4) | 60-68 (63) | 3 | alta |  |
| 10 | [Milonga](#milonga) | `milonga` | Río de la Plata (campera: pampa/Uruguay; ciudadana: Buenos Aires) | 2/4 (campera a veces 2/2) | 64-104 (76) | 4 | alta |  |
| 11 | [Candombe](#candombe) | `candombe` | Montevideo (Uruguay) y Buenos Aires | 4/4 | 100-110 (104) | 4 | media | sí |
| 12 | [Rock nacional (feel)](#rock-nacional) | `rock_nacional` | Argentina | 4/4 | 76-110 (92) | 3 | media |  |
| 13 | [Folklore fusión](#folklore-fusion) | `folklore_fusion` | Argentina | 6/8 + 3/4 (sesquiáltera) | 80-104 (88) | 5 | media |  |
| 14 | [RKT (referencia, versión limpia)](#rkt) | `rkt` | Conurbano / San Martín, Argentina | 4/4 | 94-104 (98) | 1 | media |  |
| 15 | [Electrotango](#electrotango) | `electrotango` | Buenos Aires / París (2000s) | 4/4 | 84-104 (92) | 5 | media | sí |
| 16 | [Bossa nova](#bossa-nova) | `bossa_nova` | Río de Janeiro, Brasil | 2/2 (o 2/4) | 60-76 (66) | 5 | alta | sí |
| 17 | [Samba](#samba) | `samba` | Río de Janeiro, Brasil | 2/4 | 88-110 (98) | 3 | media |  |
| 18 | [MPB](#mpb) | `mpb` | Brasil | 4/4 o 2/4 | 72-104 (86) | 5 | media |  |
| 19 | [Baião](#baiao) | `baiao` | Nordeste de Brasil | 2/4 | 92-110 (102) | 3 | media |  |
| 20 | [Forró (xote)](#forro) | `forro` | Nordeste de Brasil | 2/4 | 80-108 (88) | 4 | media |  |
| 21 | [Salsa](#salsa) | `salsa` | Nueva York / Caribe (raíz cubana) | 4/4 (cortado 2/2) | 82-104 (90) | 3 | alta |  |
| 22 | [Son cubano](#son-cubano) | `son_cubano` | Oriente y La Habana, Cuba | 4/4 (cortado 2/2) | 74-96 (82) | 4 | media |  |
| 23 | [Bolero](#bolero) | `bolero` | Cuba / México / Caribe | 4/4 | 64-88 (72) | 5 | media | sí |
| 24 | [Cha-cha-chá](#cha-cha-cha) | `cha_cha_cha` | La Habana, Cuba | 4/4 | 100-110 (106) | 4 | media |  |
| 25 | [Merengue](#merengue) | `merengue` | República Dominicana | 2/4 | 100-110 (106) | 2 | media |  |
| 26 | [Bachata](#bachata) | `bachata` | República Dominicana | 4/4 | 100-110 (104) | 4 | media | sí |
| 27 | [Reggaetón / dembow (versión limpia)](#reggaeton) | `reggaeton` | Puerto Rico / Panamá / Rep. Dominicana | 4/4 | 86-100 (92) | 2 | alta |  |
| 28 | [Cumbia colombiana](#cumbia-colombiana) | `cumbia_colombiana` | Costa Caribe de Colombia | 2/4 (cortado) | 80-100 (88) | 4 | media |  |
| 29 | [Vallenato](#vallenato) | `vallenato` | Valledupar y Caribe colombiano | 2/4 (paseo/son); 6/8 (merengue/puya) | 86-110 (96) | 3 | media |  |
| 30 | [Champeta](#champeta) | `champeta` | Cartagena y Palenque, Colombia | 4/4 | 96-110 (104) | 3 | media |  |
| 31 | [Huayno](#huayno) | `huayno` | Andes de Perú, Bolivia y NOA argentino | 2/4 | 90-110 (100) | 3 | baja |  |
| 32 | [Chicha / cumbia peruana](#chicha) | `chicha` | Amazonía y Lima, Perú | 2/4 (escrito también en 4/4) | 86-104 (92) | 4 | alta | sí |
| 33 | [Festejo](#festejo) | `festejo` | Costa de Perú (afroperuano) | 12/8 (o 6/8) | 96-110 (104) | 3 | baja |  |
| 34 | [Landó](#lando) | `lando` | Costa de Perú (afroperuano) | 6/4 o 12/8 | 60-74 (64) | 5 | media |  |
| 35 | [Joropo llanero](#joropo) | `joropo` | Llanos de Venezuela y Colombia | 3/4 + 6/8 | 84-104 (92) | 3 | media |  |
| 36 | [Son jarocho](#son-jarocho) | `son_jarocho` | Veracruz, México | 6/8 + 3/4 | 76-100 (86) | 3 | media |  |
| 37 | [Cumbia sonidera / rebajada](#cumbia-sonidera) | `cumbia_sonidera` | CDMX, Puebla y Monterrey, México | 2/4 (escrito también en 4/4) | 74-96 (84) | 5 | media |  |
| 38 | [Ranchera / bolero ranchero](#ranchera) | `ranchera` | México | 4/4 (bolero ranchero); 3/4 valseada; 2/4 polka | 72-100 (82) | 3 | media |  |
| 39 | [Tamborito](#tamborito) | `tamborito` | Panamá | 2/4 | 96-110 (104) | 2 | baja |  |
| 40 | [Reggae roots (one drop)](#roots-reggae) | `roots_reggae` | Jamaica | 4/4 (sentido en half time) | 64-80 (72) | 5 | alta |  |
| 41 | [Reggae rockers](#reggae-rockers) | `reggae_rockers` | Jamaica (Sly & Robbie, fines de los 70) | 4/4 (sentido en half time) | 70-84 (76) | 4 | media |  |
| 42 | [Reggae steppers](#reggae-steppers) | `reggae_steppers` | Jamaica / UK (fines de los 70) | 4/4 (sentido en half time) | 70-84 (76) | 3 | media |  |
| 43 | [Dub](#dub) | `dub` | Kingston, Jamaica (King Tubby, Lee Perry) | 4/4 (sentido en half time) | 64-78 (70) | 5 | alta |  |
| 44 | [Lovers rock](#lovers-rock) | `lovers_rock` | Londres (fines de los 70) | 4/4 (sentido en half time) | 66-80 (72) | 5 | media |  |
| 45 | [Reggae argentino / en español](#reggae-argentino) | `reggae_argentino` | Argentina, Uruguay, Chile, Puerto Rico | 4/4 (sentido en half time) | 70-92 (78) | 5 | media | sí |
| 46 | [Ska](#ska) | `ska` | Jamaica (inicios de los 60) / 2-tone UK | 4/4 | 100-110 (106) | 2 | media |  |
| 47 | [Rocksteady](#rocksteady) | `rocksteady` | Jamaica (1966-1968) | 4/4 (sentido en half time) | 76-92 (84) | 4 | media |  |
| 48 | [Lofi](#lofi-hiphop) | `lofi_hiphop` | Global (internet, 2010s-) | 4/4 | 68-90 (78) | 5 | alta |  |
| 49 | [Electrónica chill (deep/chill house)](#chill-house) | `chill_house` | Global | 4/4 | 100-110 (106) | 4 | alta |  |
| 50 | [Jazz (swing/cool/lounge)](#jazz-lounge) | `jazz_lounge` | EE.UU. / global | 4/4 | 72-110 (90) | 4 | alta | sí |
| 51 | [Latin lofi](#latin-lofi) | `latin_lofi` | Global / Latinoamérica | 4/4 | 70-90 (80) | 5 | media | sí |
| 52 | [Cumbia chill](#chill-cumbia) | `chill_cumbia` | Argentina / Latinoamérica | 2/4 (escrito también en 4/4) | 80-92 (86) | 5 | media | sí |
| 53 | [Cumbia digital / nu-cumbia](#nu-cumbia) | `nu_cumbia` | Buenos Aires (ZZK, Zizek) y región andina | 2/4 (escrito también en 4/4) | 86-104 (94) | 5 | media | sí |
| 54 | [Tropical house](#tropical-house) | `tropical_house` | Global (2013-) | 4/4 | 100-110 (104) | 5 | alta | sí |
| 55 | [Bossa lofi](#bossa-lofi) | `bossa_lofi` | Global | 4/4 (bossa en half time) | 74-88 (80) | 5 | media |  |
| 56 | [Pop electrónico](#pop-electro) | `pop_electro` | Argentina (2000s-2010s) / global | 4/4 | 96-110 (106) | 2 | media |  |
| 57 | [Pop latino](#latin-pop) | `latin_pop` | Latinoamérica (2010s-2020s) | 4/4 | 86-106 (94) | 3 | media |  |
| 58 | [Trap argentino](#trap-argentino) | `trap_argentino` | Argentina (2017-) | 4/4 (half time) | 64-80 (70) | 2 | media |  |
| 59 | [Hip hop argentino (boom bap / freestyle)](#hip-hop-argentino) | `hip_hop_argentino` | Argentina (escena de batallas, 2010s-) | 4/4 | 82-98 (90) | 3 | media |  |
| 60 | [Rock barrial (rock chabón)](#rock-barrial) | `rock_barrial` | Conurbano bonaerense, Argentina (90s-) | 4/4 | 60-76 (66) | 1 | media |  |
| 61 | [Pop-rock latino](#pop-rock-latino) | `pop_rock_latino` | Latinoamérica (80s-2000s) | 4/4 | 76-106 (92) | 3 | media |  |
| 62 | [Murga uruguaya](#murga-uruguaya) | `murga_uruguaya` | Montevideo, Uruguay (Carnaval) | 2/4 | 90-110 (100) | 2 | baja |  |
| 63 | [Flamenco pop / rumba](#flamenco-pop) | `flamenco_pop` | España (con mucha llegada en Argentina) | 4/4 | 90-110 (100) | 3 | media |  |

## Convenciones

**Grillas.** Misma notación que `scene/music.js`, con algunos tokens nuevos marcados:

- Percusión: `x` acento · `o` golpe normal / tono abierto · `.` ghost (talón-punta, golpe suave) · `-` silencio.
- Bajo: `R` raíz · `2`-`8` grados del acorde (`3` y `7` según la calidad del acorde) · `a` aproximación cromática a la próxima raíz · `~` sostener · `-` silencio. **Nuevos:** `N` = raíz del PRÓXIMO acorde anticipada (tumbao), `d` = aproximación diatónica.
- Comping: `X` acorde largo · `x` acorde corto · `~` sostener · `-` silencio. **Nuevos:** `b` = nota grave sola (pulgar de guitarra, mano izquierda del piano, bordona) · `m` = chasquido / chop apagado.
- Células melódicas: `x` ataque · `~` sostener · `-` silencio.
- En este documento las grillas se muestran agrupadas por *engine beat* (espacios) y por compás del motor (`|`). En el JSON van como string continuo.

**Tempo y compás.** El motor hoy cuenta siempre 4 beats por compás y acepta bpm 60-110. Para que géneros rápidos o ternarios entren sin forzarlos, cada preset declara:

- `meter.stepsPerBar`: 16 (binarios), 12 o 24 (ternarios / sesquiáltera).
- `meter.engineBeat`: qué figura real cuenta el bpm del motor. `quarter` (lo de hoy), `half` (salsa, son, bossa, tango: el bpm es la blanca y cada paso es una corchea; 16 pasos = un ciclo de clave de 2 compases), `dotted_quarter` (6/8, 12/8), `dotted_half` (joropo y son jarocho: el bpm cuenta compases).
- `stepSeconds = 60 / bpm × 4 / stepsPerBar` vale para todos.
- `tempo.range` y `tempo.sweet` ya están en unidades del motor (60-110); `tempo.real` dice el tempo real del género.

**Lo que el motor tiene que sumar para cargar todo** (en `engine.needs` de cada preset): grillas de 12/24 pasos y `engineBeat`; los lanes nuevos de `lanes` (marcados `new`) con su receta; instrumentos nuevos (`bandoneon`, `charango`, `tres`, `cuatro`, `jarana`, `requinto`, `hammond`, `surfGuitar`, `farfisa`, `strings`, `brass`, `violin`, `vihuela`, `guitarron`, `keytar`, `sub808`, `dubBass`, `electricGuitar`); percusión por sección (`sectionPercussion`); y FX de género (`fx`, sobre todo dub).

## Primer set recomendado para Mar de Ajó (16)

Criterio: playa 24/7, mayoría tranqui, balance argentino/latino, cubrir los 6 géneros que el chat ya puede pedir (lofi, bossa, cumbia, reggae, electrónica, jazz) y que cada uno tenga variantes `tranqui / arriba / de noche` que suenen distintas.

| # | Preset | Por qué | Slot actual del motor |
|---|---|---|---|
| 1 | Cumbia chill (`chill_cumbia`) | La cumbia de la arena: el default de la tarde. | cumbia |
| 2 | Cumbia argentina (`cumbia_argentina`) | La cumbia de bailanta para cuando piden 'arriba'. | cumbia |
| 3 | Cumbia digital / nu-cumbia (`nu_cumbia`) | Cumbia digital (ZZK): argentina, moderna, ideal de noche. | cumbia |
| 4 | Chacarera (`chacarera`) | Folklore vivo con bombo; el 'arriba' del folklore. | — |
| 5 | Zamba (`zamba`) | El folklore más chill que existe. | — |
| 6 | Chamamé (`chamame`) | Litoral, acordeón: muy de verano en la costa. | — |
| 7 | Candombe (`candombe`) | Tambores rioplatenses, puente con Uruguay. | — |
| 8 | Electrotango (`electrotango`) | Tango que funciona 24/7 (lounge). | electronic |
| 9 | Reggae argentino / en español (`reggae_argentino`) | El reggae de la costa argentina (hereda el one drop de roots_reggae). | reggae |
| 10 | Bossa nova (`bossa_nova`) | Bossa real (con engineBeat half), la mañana. | bossa |
| 11 | Bolero (`bolero`) | Romántico y lento, para el atardecer. | jazz |
| 12 | Bachata (`bachata`) | Caribe tranqui y bailable. | cumbia |
| 13 | Chicha / cumbia peruana (`chicha`) | Cumbia peruana psicodélica: color distinto y muy playero. | cumbia |
| 14 | Latin lofi (`latin_lofi`) | El lofi de la casa, con nylon y percusión latina. | lofi |
| 15 | Tropical house (`tropical_house`) | La electrónica de playa. | electronic |
| 16 | Jazz (swing/cool/lounge) (`jazz_lounge`) | Jazz cool para la noche. | jazz |

Segunda tanda sugerida: `roots_reggae` y `dub` (ya están como base de reggae_argentino), `salsa`, `milonga`, `mpb`, `forro`, `cumbia_sonidera` (rebajada), `bossa_lofi`, `lando`, `folklore_fusion`.

## Cómo usa los presets el compositor IA

**Preset = restricciones; IA = variación dentro de ellas.** El preset no es una canción: es el 'reglamento' del género. El compositor (`prompts/track.md`) escribe la hoja del tema y el motor la toca.

1. **Elegir preset.** El chat pide género + vibe (`controller/audience.ts` normaliza). Se busca el pedido en `keywords` (es/en/pt/artistas); si no hay match exacto se usa `fallback`, y si el preset no está cargado, `engine.mapsTo`. Los nombres de artistas sólo sirven para reconocer el pedido: nunca se tocan sus canciones.
2. **Pasarle al compositor un recorte del preset**, no el JSON entero: `tempo` (rango y sweet), `meter`, `swing`, los lanes `defining`, los nombres de los patrones de bajo/comping, `harmony` (modos, progresiones, extensiones), `melody` (rango, células, adornos), `instruments` (como paleta), `arrangement` (plantilla) y el `vibes[vibe]` pedido.
3. **Lo que la IA NO puede tocar** (lo valida `scene/sheet.js validate`): bpm fuera de `tempo.range`; quitar o cambiar más de 1 golpe de un lane `defining`; instrumentos fuera de `instruments`; modos fuera de `harmony.modes` salvo con `creativity` > 0.7; meter/feel.
4. **Lo que la IA SÍ varía:** progresión (elige una o la reharmoniza dentro de los modos y extensiones; con `complexity` alta usa extensiones y sustitutos); el motivo (usando las `cells` como base rítmica); qué patrón de bajo y de comping usa en cada sección; densidad de percusión no definitoria (puede apagar lanes no `defining` y usar `fills`); la forma (escala `arrangement` a `target_bars` ±10%); las sorpresas; y el título.
5. **Vibes.** `vibes.chill|upbeat|night` traen bpm sugerido, lanes a apagar/agregar y una frase de qué cambia. El motor aplica además su brillo/reverb por vibe (`VIBES` en `scene/music.js`).
6. **Fallback procedural.** Si la IA falla, `scene/sheet.js` genera desde el mismo preset: progresión al azar de `harmony.progressions`, primer patrón de bajo/comping, células de `melody.cells`, arreglo de la plantilla. El preset garantiza que hasta el fallback suene idiomático.
7. **Licencias.** Ritmos y géneros no son protegibles en general; melodías y letras sí. El compositor nunca reproduce melodías, letras, riffs o hooks conocidos, ni loops/samples de discos (el dembow tiene un litigio abierto en EE.UU.: patrón genérico sí, el loop 'Fish Market'/'Dem Bow' no).

## Progresiones y forma actuales (pop, rock y cumbia, #442)

Lo que hace que un tema suene "de hoy" y no "de computadora" está menos en los acordes raros que en la forma: una progresión de cuatro que resuelve y se repite, un estribillo que vuelve con el mismo gancho y un groove limpio. El generador (`scene/sheet.js`) y el compositor (`prompts/track.md`) lo toman de los presets así:

- **Progresiones.** Una por sección, tocada tal cual, diatónica (en menor, la V mayor de la menor armónica, que es cadencial). Pop y rock: I–V–vi–IV, vi–IV–I–V, I–vi–IV–V, IV–I–V–vi en mayor; i–VI–III–VII, i–iv–VII–III, VI–VII–i, i–VII–VI–VII en menor; rock suma I–IV–V–IV y el mixolidio I–bVII–IV–I. Cumbia: I–IV–V–I e i–iv–V–i, i–VII–VI–V (la cadencia andaluza del estribillo), i–VII–III–V; la cumbia pop usa los loops del pop. Cada progresión del banco (`harmony.generator`) lleva los modos en que suena bien: i–VII–VI–V no se toca en mayor, donde el VII es disminuido.
- **Sin cromatismo al azar.** Pop, rock y cumbia dejan `harmony.color.chromatic` en falso: nada de dominantes secundarias, sustitutos tritonales, iv prestado, bVII ni dim7 de paso al azar. Jazz, bossa y lofi (y reggae, electrónica, cuarteto y el folklore, que no cambian en #442) lo conservan. El puente toma otra progresión del banco en la tonalidad, no la misma una cuarta arriba.
- **Voicings.** Tríadas, maj7 y m7 a lo sumo (`maxLevel` 1, `minLevel` 0); la V como tríada en el pop, V7 en la cumbia (`plainDominant`).
- **Forma.** Verso–estribillo: intro, A (verso), B (estribillo), A, B, C (puente) o break o solo, B, outro (`forms` del preset; los estilos de la cumbia heredan los de la cumbia). El estribillo vuelve al menos dos veces con los mismos acordes y el gancho (el motivo, `melody: "motif"`); los versos responden (`answer`, `vary`). Para alargar se suma un verso y un estribillo; para acortar se quitan versos, puente e intro antes que un estribillo.
- **Producción.** Los grooves y los instrumentos son los de los presets, sin instrumentos ni voces nuevas (el costo de #433 se mantiene): el bajo sigue la fundamental de cada acorde y la batería marca el backbeat.

Fuentes en `SOURCES.md` (sección de #442). Todo es armonía y forma genéricas: el compositor nunca cita una melodía, riff, gancho o letra.

## Revisión de los 6 géneros actuales del motor (`scene/music.js`)

Chequeo de idiomaticidad de lo que ya suena hoy. Resumen: **lofi, cumbia, electrónica y jazz están bien**; **bossa tiene grillas mezcladas** (dos resoluciones distintas y una clave no estándar); **a reggae le falta el bubble de órgano y el swing está en el lugar equivocado**.

| Género | Veredicto | Qué corregir |
|---|---|---|
| lofi | Idiomático | Kick/snare/hats y swing de 16avos (0.26 ≈ 56-62% MPC) correctos. Opcional: groove con bombo en tresillo para `latin_lofi`. |
| bossa | **Mezclado** | Groove 0 usa semicorcheas a ♩=84 (bossa a medio tiempo), groove 1 usa el bombo de surdo en corcheas (`x--ox--o…`, que a ♩=84 suena al doble). El rim de 32 pasos del groove 0 (`x--x--x-----x-----x---x---x-----`) no es la clave bossa en ninguna de las dos lecturas. Elegir una: (a) medio tiempo (= preset `bossa_lofi`): rim `x-----x-----x-------x-----x-----`, bombo `x-----x-x-----x-`, bajo `R~~~~~5~5~~~~~R~`; o (b) bossa real con `engineBeat: half` a 60-76 (= preset `bossa_nova`): rim `x--x--x---x--x--`, bombo `x--xx--xx--xx--x`, batida `X--xb-x-b-x-bx--`. Con (b) el bpm por defecto de bossa (84) baja a ~66. |
| cumbia | Idiomático | Güiro largo + dos cortos ('ch-chiki'), bombo en 1 y 3, tumbas en '&-a', comp en contratiempo: todo bien. Sugerencia: sumar `timbaleHigh` en fills y el patrón de bajo `R~~~--5-R~~~--5-` como opción. |
| reggae | **Le falta el bubble** | One drop (groove 0), steppers (1) y rockers (2) bien. (1) Agregar un segundo comp `organ` con el bubble `-x-xx-x--x-xx-x-` (mano izquierda en 'e'/'a', derecha con el skank). (2) El swing hoy atrasa sólo el '&' (`s % 4 === 2`); en reggae se swinguean las semicorcheas (`s % 2 ? 0.18 : 0`) y el skank queda recto. (3) Groove 2: hats `.oo..oo..` raros → `o.o.o.o.`. (4) El autopilot pone reggae a 94 en 'arriba': es el tope; el one drop vive en 64-80, usar `tempo.range` del preset al cambiar de género. (5) Bajo `round` OK; mejor `dubBass` (sine + triángulo, lowpass 320 Hz). |
| electronic | Idiomático | House: kick en negras, hat abierto en '&', bajo en contratiempo. El techo de 110 lo deja en chill/tropical house, que es lo que queremos. |
| jazz | Idiomático, con 1 detalle | Ride 'ding ding-a', hi-hat en 2 y 4, walking, swing 2/3: bien. El groove 2 (ride en corcheas rectas + rim en tresillo) es latin-jazz y el swing global de 2/3 lo deforma: darle swing propio (0) por groove. |

## Paleta: qué se samplea y qué se sintetiza

**Samples CC0 disponibles:** piano vertical, vibráfono, marimba, flauta, clarinete, trompeta con sordina, saxo tenor, contrabajo pizzicato, arpa, kalimba, 28 golpes de percusión. **El resto se sintetiza** con estas recetas (todas respetan el high-shelf −6 dB a 4.5 kHz y el low-pass de 10 kHz del bus):

- **`accordion`** — `PolySynth(Synth,{oscillator:{type:'fatsawtooth',count:2,spread:14},envelope:{attack:0.03,decay:0.2,sustain:0.85,release:0.15}}) + 2º oscilador square una octava abajo a -14 dB` -> Filter peaking 850 Hz +5 dB Q1.2 -> Filter peaking 2.6 kHz +3 dB Q2 (formantes) -> Filter lowpass 3.2 kHz -> Tremolo 5.5 Hz depth 0.18 (fuelle) -> Chorus 0.6 Hz depth 0.2. Musette (cumbia, chamamé, vallenato): spread 18-24 cents. Seco (cuarteto, forró): spread 8. Acordes de mano izquierda: 'stabs' cortos en la octava 3.
- **`bandoneon`** — `PolySynth(Synth,{oscillator:{type:'pulse',width:0.32},envelope:{attack:0.06,decay:0.15,sustain:0.9,release:0.12}}) + saw a -10 dB, detune 3 cents (casi sin musette)` -> Filter peaking 1.2 kHz +4 dB Q1 -> Filter lowpass 2.2 kHz -> sin tremolo; para 'marcato' usar envelope decay 0.09 sustain 0 y acentos fuertes. Doblar en octavas (mano derecha). El 'arrastre' = glissando/crescendo corto hacia el tiempo: rampVolume +6 dB en los 80 ms previos.
- **`charango`** — `2 PluckSynth por nota (detune +4 cents la segunda), attackNoise 1.2, dampening 6000, resonance 0.9; tercera orden con octava (agregar nota +12 a -8 dB)` -> Filter highpass 220 Hz -> peaking 3 kHz +3 dB -> Reverb 0.6 s. Rasgueo: escalonar las 5 órdenes 6-9 ms (abajo agudo->grave invertido en arriba). Registro C4-E6. Trémolo (repetición rápida) en 32avos para el huayno.
- **`tres`** — `2 PluckSynth por nota (unísono/octava) attackNoise 1, dampening 4200, resonance 0.94` -> peaking 1.8 kHz +3 dB -> lowpass 5 kHz. Guajeo de corcheas en registro C4-C6, terceras y sextas.
- **`cuatro`** — `PluckSynth x4 attackNoise 1.4, dampening 3500, resonance 0.88 (cuerdas de nylon cortas)` -> highpass 180 Hz -> peaking 2 kHz +2 dB. Rasgueo con 'apagado' (chop): nota 'm' en la grilla = misma rasgueada con release 0.02 y ruido de palma.
- **`jarana`** — `= charango con dampening 5000 y registro C3-C5` -> highpass 150 Hz. Rasgueo continuo en 6/8 con apanicos; acentos en sesquiáltera.
- **`requinto`** — `PluckSynth attackNoise 0.9, dampening 7000, resonance 0.96` -> Chorus 1.5 Hz depth 0.35 -> peaking 2.8 kHz +3 dB -> Reverb 1.1 s. Guitarra punteada de bachata/bolero: arpegios en semicorcheas, terceras paralelas.
- **`surfGuitar`** — `Synth({oscillator:{type:'fatsawtooth',count:2,spread:6},envelope:{attack:0.003,decay:0.25,sustain:0.3,release:0.2}})` -> Distortion 0.08 -> lowpass 3.2 kHz -> Tremolo 7 Hz depth 0.25 -> Reverb (resorte) 1.8 s wet 0.35. Chicha: melodías pentatónicas en terceras paralelas con vibrato de palanca (Vibrato 5 Hz depth 0.08).
- **`farfisa`** — `PolySynth(Synth,{oscillator:{type:'custom',partials:[1,0.5,0.33,0.25,0.2]},envelope:{attack:0.005,decay:0.05,sustain:0.9,release:0.05}})` -> Vibrato 6 Hz depth 0.12 -> highpass 250 Hz -> lowpass 4 kHz. Más chillón que el hammond; ideal para chicha y cumbia villera (con 'keytar').
- **`hammond`** — `PolySynth(Synth,{oscillator:{type:'custom',partials:[1,1,1,0.5,0,0.4]},envelope:{attack:0.004,decay:0.01,sustain:1,release:0.03}}) (drawbars 888 + algo de 4' y 2 2/3'), tocar una octava arriba de lo escrito` -> key click: NoiseSynth 3 ms a -30 dB en cada ataque -> Vibrato 6.8 Hz depth 0.06 (scanner C3) -> Tremolo 0.8 Hz depth 0.1 (Leslie lento) / 6.7 Hz (rápido) -> lowpass 3 kHz. Bubble de reggae: notas de 16avo con release 0.03, mano izquierda en la 'e' y la 'a', derecha en el contratiempo.
- **`strings`** — `PolySynth(Synth,{oscillator:{type:'fatsawtooth',count:3,spread:22},envelope:{attack:0.18,decay:0.3,sustain:0.8,release:0.9}})` -> lowpass 2.6 kHz -> Vibrato 5.2 Hz depth 0.05 -> Chorus -> Reverb 2.2 s. Colchón de bolero, MPB, ranchera.
- **`brass`** — `PolySynth(MonoSynth,{oscillator:{type:'sawtooth'},filterEnvelope:{attack:0.02,decay:0.18,sustain:0.5,baseFrequency:500,octaves:2.5},envelope:{attack:0.025,decay:0.1,sustain:0.8,release:0.12}})` -> peaking 1.4 kHz +3 dB -> lowpass 4 kHz. Mambos y stabs de salsa/cuarteto/merengue. Mezclar con el sample de trompeta con sordina para cuerpo.
- **`violin`** — `Synth({oscillator:{type:'sawtooth'},envelope:{attack:0.07,decay:0.2,sustain:0.85,release:0.3}})` -> Vibrato 5.6 Hz depth 0.12 (con delay de vibrato: rampar depth en 0.3 s) -> peaking 3 kHz +2 dB -> lowpass 5 kHz. Mariachi/ranchera, chacarera santiagueña, joropo (a veces).
- **`vihuela`** — `PluckSynth x5 attackNoise 1.5, dampening 5500, resonance 0.85 (cuerpo chico, cuerdas cortas)` -> highpass 200 Hz. Rasgueo 'mánico' de mariachi.
- **`guitarron`** — `MonoSynth triangle, filterEnvelope baseFrequency 140 octaves 2.5 decay 0.25; o sample de contrabajo pizz una octava abajo con más ataque` -> peaking 180 Hz +3 dB. Bajo de mariachi en octavas.
- **`steelGuitar`** — `Synth sine+triangle con portamento 0.08` -> Vibrato 5 Hz depth 0.06 -> Reverb 2 s. Detalle de color en latin lofi/tropical; usar poco.
- **`electricGuitar`** — `PluckSynth attackNoise 0.6, dampening 4500, resonance 0.95 (limpia)` -> highpass 120 Hz -> Chorus suave -> Reverb resorte 1.5 s. Rock nacional limpio / arpegios de cumbia pop. Para 'crunch' agregar Distortion 0.25 + lowpass 3 kHz.
- **`keytar`** — `Synth({oscillator:{type:'square'},envelope:{attack:0.005,decay:0.1,sustain:0.7,release:0.1},portamento:0.03})` -> Vibrato 5.5 Hz depth 0.1 -> lowpass 3.5 kHz. Teclado 'villero': melodías en terceras, pitch bends cortos (portamento).
- **`sub808`** — `MonoSynth sine, envelope attack 0.005 decay 0.8 sustain 0.4, portamento 0.04` -> Distortion 0.05 -> lowpass 180 Hz. Reggaetón/RKT/latin lofi: glides cortos entre raíces.
- **`dubBass`** — `MonoSynth sine + triangle a -12 dB, envelope attack 0.008 decay 0.5 sustain 0.7 release 0.12, filter lowpass 320 Hz` -> Compressor -> sin reverb. Reggae/dub: mucho grave (60-120 Hz), nada de brillo; el bajo es la melodía.

**Lanes de percusión nuevos** (los existentes en el motor quedan igual):

- `timbaleHigh` (synth): MembraneSynth ~330 Hz decay 0.18 + MetalSynth suave (anillo metálico).
- `timbaleLow` (synth): MembraneSynth ~240 Hz decay 0.22 + MetalSynth suave.
- `cascara` (synth): Paila: click triangular 1.9 kHz decay 0.025 + ruido bandpass 3 kHz decay 0.015.
- `campana` (synth): Campana de mano: dos cuadradas 560/845 Hz -> bandpass 2.4 kHz Q2, decay 0.25 (receta 808).
- `guira` (synth): Güira metálica: ruido blanco -> highpass 6 kHz + peaking 8 kHz; corto 0.03 s, largo 0.12 s con AM 45 Hz.
- `maracas` (sample): Usar shakerDown/Up con decay corto; si no, NoiseSynth highpass 5 kHz attack 0.004 decay 0.045.
- `bomboParche` (synth): Bombo legüero parche: MembraneSynth 58 Hz pitchDecay 0.06 octaves 2.2 decay 0.55 + ruido lowpass 350 Hz (cuero con pelo) decay 0.08.
- `bomboAro` (synth): Bombo legüero aro: click triangular 950 Hz decay 0.04 + ruido bandpass 1.6 kHz Q1.5 decay 0.03 (madera seca).
- `chico` (synth): Tambor chico: MembraneSynth 260 Hz decay 0.09; mano=velocidad baja, palo=ruido click 3 kHz.
- `repique` (synth): Tambor repique: MembraneSynth 190 Hz decay 0.14.
- `piano` (synth): Tambor piano: MembraneSynth 105 Hz decay 0.32 (ojo: lane 'piano' = tambor de candombe, no el piano).
- `madera` (synth): Madera (palo contra el casco): click 1.6 kHz decay 0.03.
- `tamboraHead` (synth): Tambora dominicana parche: MembraneSynth 120 Hz decay 0.12 (mano) / 0.2 (palo).
- `tamboraRim` (synth): Tambora aro/casco con palo: click 1.3 kHz decay 0.03.
- `cajaVallenata` (synth): Caja vallenata: MembraneSynth 200 Hz decay 0.1; slap = + ruido bandpass 2.2 kHz.
- `guacharacaLong` (synth): Guacharaca larga: ruido bandpass 2.4 kHz Q3 -> FeedbackCombFilter 0.004 s (estrías), 0.16 s con AM 38 Hz.
- `guacharacaShort` (synth): Guacharaca corta: mismo patch, 0.04 s.
- `zabumbaLow` (synth): Zabumba parche grave (maza): MembraneSynth 62 Hz decay 0.35.
- `zabumbaHigh` (synth): Bacalhau (varilla en el parche de abajo): click 1.1 kHz + ruido highpass 2 kHz decay 0.04.
- `triangleClosed` (synth): Triángulo apagado: MetalSynth frequency 1250 harmonicity 5.1 resonance 7000 decay 0.06.
- `triangleOpen` (synth): Triángulo abierto: mismo patch decay 0.5.
- `surdo` (synth): Surdo abierto: MembraneSynth 52 Hz decay 0.8.
- `surdoMuted` (synth): Surdo apagado: mismo patch decay 0.14.
- `tamborim` (synth): Tamborim: MembraneSynth 620 Hz decay 0.04 + click.
- `pandeiro` (synth): Pandeiro: platinelas MetalSynth corto (0.05) + pulgar MembraneSynth 180 Hz.
- `cajita` (synth): Cajita afroperuana: click madera 1.1 kHz decay 0.05 (tapa) / 0.02 (golpe).
- `quijada` (synth): Quijada: ruido bandpass 3 kHz con AM 30 Hz decay 0.35 (sonajero).
- `tarima` (synth): Tarima (zapateado): MembraneSynth 90 Hz decay 0.12 + ruido lowpass 1.2 kHz.
- `repicador` (synth): Tambor repicador panameño: MembraneSynth 280 Hz decay 0.1.
- `pujador` (synth): Tambor pujador: MembraneSynth 150 Hz decay 0.2.
- `cajaPanama` (synth): Caja panameña (redoblante de dos parches): ruido bandpass 1.8 kHz decay 0.08 + click.
- `tom` (sample): Tom grave.
- `kick808` (synth): Bombo 808: sine 50 Hz con caída de pitch 2 octavas en 0.05 s, decay 0.6.
- `snareClap` (sample): Snare+clap apilados (dembow).
- `timbaleta` (synth): Timbaleta cuartetera: = timbaleHigh con más decay (0.25).

## Géneros

### Cumbia argentina
<a id="cumbia-argentina"></a>

`cumbia_argentina` · Argentina (AMBA, Litoral, NOA) · familia `cumbia` · confianza **alta** · playa 4/5

La cumbia tropical argentina de bailanta: güiro 'ch-chiki', bombo en 1 y 3, bajo saltarín, teclado o guitarra en contratiempo y acordeón o teclado cantando la melodía.

- **Compás:** 2/4 (escrito también en 4/4) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 95-115, punto dulce **104** · real: ♩ = 95-115 (bailanta; la tranqui de la arena, 88-94, con el tempo propio de la vibra `chill`). Fuente: la escucha al aire de la issue #349 (`dilux_issue_349`); falta una transcripción publicada que lo confirme.
- **Feel:** straight — Recto. El güiro va levemente adelantado en la 'a' (empuja).

**Percusión** (definitorios: `guiroLong`, `guiroShort`)

```
kick          x--- ---- x--- ----
guiroLong     x--- x--- x--- x---
guiroShort    --oo --oo --oo --oo
congaSlap     ---- x--- ---- x---
tumba         ---- --oo ---- --oo
timbaleHigh   ---- ---- ---- ----
cowbellMuted  o--- o--- o--- o---
```

El 'ch-chiki' del güiro (largo en el tiempo + dos cortos en '&-a') es la firma; las tumbadoras abren en '&' y 'a' del 2 y del 4. Timbal sólo en fills/remates.

Fill (último compás de sección):

```
timbaleHigh  ---- ---- x-x- xxxx
tumba        ---- ---- ---- --oo
```

**Bajo**

```
cumbia_basica     R~~~ --5- R~~~ --5-
cumbia_saltarina  R~~- 5~~- R~~- 5~a-
cumbia_octava     R~~~ --8- 5~~~ --3-
```

- `cumbia_basica`: Raíz en 1, quinta anticipada en '&' del 2 que se repite en 3 de la otra mitad: el clásico 'pum ... pum-pum'.
- `cumbia_saltarina`: Raíz-quinta en negras con aproximación cromática al final.
- `cumbia_octava`: Variante con octava y tercera para estribillos.

**Armonía** — modos: minor, major, harmonic_minor · extensiones: tríadas, V7, a lo sumo m7 en el i · ritmo armónico: 1 acorde cada 1-2 compases de 4/4

- `i – iv – V7 – i` — la más típica en menor
- `I – IV – V7 – I` — mayor, alegre
- `i – VII – VI – V7` — cadencia andaluza, estribillos
- `i – VII – III – V7` — variante de puente
- Armonía simple; el color está en el ritmo y el acordeón/teclado.

**Comping**

```
stabs  --x- --x- --x- --x-
nylon  --xm --xm --xm --xm
```

- `stabs`: Acorde corto en cada contratiempo (teclado 'piano eléctrico' o guitarra apagada).
- `nylon`: Guitarra rasgueada: contratiempo + chasquido muteado.

**Melodía** — rango 1.5 octavas (G4-C6) · lead: `accordion`, `keytar`, `clarinet`, `flute` · adornos: terceras paralelas (acordeón), mordentes, arrastre cromático a la nota larga. Frases de 2 compases pregunta/respuesta, muchas corcheas y notas repetidas; terceras paralelas.

```
célula 1  x~~- x-x- x~~- x-x-
célula 2  x-x- x~~~ x-x- x~~~
célula 3  -x-x -x~~ -x-x -x~~
```

**Instrumentación** — comp: stabs, piano, nylon · lead: accordion, keytar, clarinet · bajo: punch, upright · color: marimba, brass · percusión sampleada: guiroLong, guiroShort, conga, congaSlap, tumba, cowbellMuted · percusión sintetizada: timbaleHigh.

**Forma** (100 compases del motor ≈ 4.26 min a 94): intro 8 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → A 16 → outro 8.

**Vibes**

- **tranqui** (90): Sin timbal, tumbadoras con menos golpes, acordeón con musette suave, teclado en vibráfono o marimba. (apaga `timbaleHigh`, `cowbellMuted`; suma `pad`)
- **arriba** (100): Timbal en remates, cencerro, bajo saltarín, metales en el estribillo. (suma `brass`)
- **de noche** (92): Menor, delay en el acordeón, bajo redondo, güiro más bajo y reverb larga. (apaga `cowbellMuted`; suma `pad`)

**Pedidos que lo activan** — es: cumbia, cumbia argentina, bailanta, tropical, cumbiambera, cumbión · en: argentine cumbia, cumbia · pt: cúmbia argentina · artistas (sólo como palabra clave): Gilda, Rodrigo, Ráfaga, Antonio Ríos, Los Charros, Grupo Green, Amar Azul. **Fallback:** `chill_cumbia`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Güiro y bombo verificados (Jamzone); bajo y comp por práctica común, varían mucho por banda.

**Fuentes:** [Music Will / Jamzone — Cumbia lesson (güiro 'and-a', bombo en negras)](https://jamzone.musicwill.org/wp-content/uploads/2021/04/Cumbia-Print-Lessons-2.pdf) · [Wikipedia — Argentine cumbia](https://en.wikipedia.org/wiki/Argentine_cumbia) · [Wikipedia — Güiro](https://en.wikipedia.org/wiki/G%C3%BCiro) · [NPR — Across Latin America, making cumbia modern (2012)](https://www.npr.org/2012/07/28/156971427/across-latin-america-making-cumbia-modern)

**El motor necesita:** lane timbaleHigh (synth).

---

### Cumbia santafesina
<a id="cumbia-santafesina"></a>

`cumbia_santafesina` · Santa Fe, Argentina · familia `cumbia` · confianza **media** · playa 4/5 · hereda de `cumbia_argentina`

La cumbia de Santa Fe: guitarra y acordeón al frente, bajo muy melódico y caminante, más rápida y romántica, herencia directa de la colombiana.

- **Compás:** 2/4 (escrito también en 4/4) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 96-110, punto dulce **102** · real: ♩ = 96-116.
- **Feel:** straight — Recto. El güiro va levemente adelantado en la 'a' (empuja).

**Percusión** (definitorios: `guiroLong`, `guiroShort`)

```
kick          x--- ---- x--- ----
guiroLong     x--- x--- x--- x---
guiroShort    --oo --oo --oo --oo
congaSlap     ---- x--- ---- x---
tumba         ---- --oo ---- --oo
timbaleHigh   ---- ---- ---- ----
cowbellMuted  o--- o--- o--- o---
```

El 'ch-chiki' del güiro (largo en el tiempo + dos cortos en '&-a') es la firma; las tumbadoras abren en '&' y 'a' del 2 y del 4. Timbal sólo en fills/remates.

Fill (último compás de sección):

```
timbaleHigh  ---- ---- x-x- xxxx
tumba        ---- ---- ---- --oo
```

**Bajo**

```
santafesino_caminante  R~5~ 3~5~ R~5~ 8~a~
santafesino_tumbao     R~~- 5~3~ R~~- 5~a~
```

- `santafesino_caminante`: El 'bajo cantado': corcheas por arpegio con aproximación; es casi una segunda melodía.
- `santafesino_tumbao`: Más espacio en la estrofa.

**Armonía** — modos: minor, major, harmonic_minor · extensiones: tríadas, V7, terceras paralelas en el acordeón · ritmo armónico: 1 acorde por compás de 4/4

- `i – iv – V7 – i` — estrofa en menor
- `i – VII – III – V7` — pasa por la relativa mayor
- `I – IV – V7 – I` — mayor, romántica
- Armonía simple que se mueve más que la villera: pasa por la relativa mayor, y el bajo cantado arpegia cada acorde.

**Comping**

```
nylon  --xx --xx --xx --xx
stabs  --x- --x- --x- --x-
```

- `nylon`: Guitarra rítmica 'chaca-chaca' en contratiempo de semicorcheas; la guitarra punteada dobla al acordeón.
- `stabs`: Teclado opcional, bajito.

**Melodía** — rango 1.5 octavas · lead: `accordion`, `electricGuitar`, `clarinet` · adornos: terceras paralelas acordeón+guitarra, trinos cortos, glissando de acordeón. Acordeón y guitarra punteada en terceras; introducciones instrumentales largas.

```
célula 1  x-x- x-x- x~~~ x-x-
célula 2  xxx- x-x- x~~- x-x-
```

**Instrumentación** — comp: nylon, stabs · lead: accordion, electricGuitar · bajo: punch, upright · color: marimba · percusión sampleada: guiroLong, guiroShort, conga, tumba, cowbellMuted · percusión sintetizada: timbaleHigh.

**Forma** (80 compases del motor ≈ 3.14 min a 102): intro 8 → A 16 → B 8 → A 16 → solo 16 → B 8 → outro 8.

**Vibes**

- **tranqui** (98): Acordeón solo en la intro, guitarra limpia con chorus, sin cencerro. (apaga `cowbellMuted`)
- **arriba** (108): Bajo caminante todo el tema, timbal en remates, acordeón doblado. (suma `timbaleHigh`)
- **de noche** (100): Menor armónica, acordeón con delay, guitarra con trémolo. (apaga `cowbellMuted`; suma `pad`)

**Pedidos que lo activan** — es: cumbia santafesina, santafesina, cumbia de santa fe, cumbia con acordeón · en: santa fe cumbia · artistas (sólo como palabra clave): Los Palmeras, Grupo Cali, Leo Mattioli, Los Lamas, Grupo Santa Cecilia. **Fallback:** `cumbia_argentina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Historia e instrumentación verificadas (HCDN 2022/2024); el bajo caminante es práctica de oído, no transcripción publicada.

**Fuentes:** [HCDN — Proyecto 5217-D-2022 (cumbia santafesina, Santa Cecilia, Los Palmeras)](https://www4.hcdn.gob.ar/dependencias/dsecretaria/Periodo2022/PDF2022/TP2022/5217-D-2022.pdf) · [HCDN — Proyecto 3404-D-2024 (cumbia santafesina)](https://www4.hcdn.gob.ar/dependencias/dsecretaria/Periodo2024/PDF2024/TP2024/3404-D-2024.pdf) · [Wikipedia — Argentine cumbia](https://en.wikipedia.org/wiki/Argentine_cumbia)

**El motor necesita:** comp 'nylon' con patrón de 16avos; lead electricGuitar.

---

### Cumbia villera
<a id="cumbia-villera"></a>

`cumbia_villera` · Conurbano bonaerense, Argentina · familia `cumbia` · confianza **media** · playa 2/5 · hereda de `cumbia_argentina`

Cumbia de fines de los 90: teclado/keytar con sonidos 'de fábrica', batería electrónica, efectos y una crudeza directa. Para la radio: sólo el sonido, instrumental y limpio.

- **Compás:** 2/4 (escrito también en 4/4) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 92-104, punto dulce **96** · real: ♩ = 92-104.
- **Feel:** straight — Recto. El güiro va levemente adelantado en la 'a' (empuja).

**Percusión** (definitorios: `guiroLong`, `guiroShort`)

```
kick          x--- ---- x--- ----
snare         ---- x--- ---- x---
guiroLong     x--- x--- x--- x---
guiroShort    --oo --oo --oo --oo
tumba         ---- --oo ---- --oo
timbaleHigh   ---- ---- ---- x-x-
cowbellMuted  ---- ---- ---- ----
```

El 'ch-chiki' del güiro (largo en el tiempo + dos cortos en '&-a') es la firma; las tumbadoras abren en '&' y 'a' del 2 y del 4. Timbal sólo en fills/remates.

**Bajo**

```
villera  R~~~ --5- R~~~ --5-
```

- `villera`: Bajo sintético simple, mucho grave; a veces sólo raíz.

**Armonía** — modos: minor, major · extensiones: tríadas, V7 · ritmo armónico: 1 acorde cada 2 compases de 4/4; vamps de dos acordes

- `i – iv – V7 – i` — la base, casi siempre en menor
- `i – VII – VI – V7` — cadencia andaluza del estribillo
- `i – iv` — vamp de dos acordes para el teclado
- Menor, pocos acordes y sin extensiones: el color está en el sonido del teclado, no en la armonía.

**Comping**

```
stabs  --x- --x- --x- --x-
```

- `stabs`: Acordes de teclado cortos, preset de 'piano eléctrico' o 'brass' de teclado barato.

**Melodía** — rango 1 octava · lead: `keytar`, `farfisa`, `accordion` · adornos: pitch bend corto hacia arriba, terceras paralelas, silbato/'efecto' entre frases. Melodías de teclado repetitivas, pegadizas, en terceras; frases cortas con respuesta.

```
célula 1  x-x- x-x- x~~~ ----
célula 2  x~x~ x~x~ x-x- x~~~
```

**Instrumentación** — comp: stabs · lead: keytar, farfisa · bajo: synth, punch · color: pad · percusión sampleada: snare, guiroLong, guiroShort, tumba · percusión sintetizada: timbaleHigh.

**Forma** (66 compases del motor ≈ 2.75 min a 96): intro 4 → A 16 → B 8 → break 2 → A 16 → solo 8 → B 8 → outro 4.

**Vibes**

- **tranqui** (92): Keytar con más vibrato y menos brillo, sin redoblante, pad de fondo. (apaga `snare`, `timbaleHigh`; suma `pad`)
- **arriba** (100): Redoblante en 2 y 4, timbal y 'efectos' de teclado (sirena suave, filtrada debajo de 5 kHz).
- **de noche** (94): Teclado con delay ping-pong y filtro, bajo más largo. (apaga `timbaleHigh`; suma `pad`)

**Pedidos que lo activan** — es: cumbia villera, villera, cumbia del conurbano, cumbia 2000 · en: villera cumbia · artistas (sólo como palabra clave): Damas Gratis, Pablo Lescano, Yerba Brava, Flor de Piedra, Mala Fama. **Fallback:** `cumbia_argentina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Sonido (teclados, keytar, efectos) verificado en Wikipedia; patrones = cumbia argentina con batería electrónica.

**Fuentes:** [Wikipedia — Cumbia villera](https://en.wikipedia.org/wiki/Cumbia_villera) · [Wikipedia — Pablo Lescano](https://wikipedia.com/wiki/Pablo_Lescano) · [Wikipedia — Argentine cumbia](https://en.wikipedia.org/wiki/Argentine_cumbia)

**El motor necesita:** lead keytar/farfisa (synth).

---

### Cumbia pop
<a id="cumbia-pop"></a>

`cumbia_pop` · Argentina y Uruguay (2010s-2020s) · familia `cumbia` · confianza **media** · playa 3/5 · hereda de `cumbia_argentina`

Cumbia de producción limpia y estribillos pop: guitarras punteadas con chorus, sintes brillantes, palmas y a veces bombo en negras.

- **Compás:** 2/4 (escrito también en 4/4) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 92-106, punto dulce **98** · real: ♩ = 92-106.
- **Feel:** straight — Recto. El güiro va levemente adelantado en la 'a' (empuja).

**Percusión** (definitorios: `guiroLong`, `guiroShort`)

```
kick          x--- x--- x--- x---
clap          ---- x--- ---- x---
guiroLong     x--- x--- x--- x---
guiroShort    --oo --oo --oo --oo
tumba         ---- --oo ---- --oo
shakerDown    o.o. o.o. o.o. o.o.
timbaleHigh   ---- ---- ---- ----
cowbellMuted  ---- ---- ---- ----
```

El 'ch-chiki' del güiro (largo en el tiempo + dos cortos en '&-a') es la firma; las tumbadoras abren en '&' y 'a' del 2 y del 4. Timbal sólo en fills/remates.

**Bajo**

```
pop        R~~- R~5- R~~- 5~8-
pop_largo  R~~~ ~~5~ 5~~~ ~~a~
```

- `pop`: Bajo sinte con golpes en negra y octava al final.
- `pop_largo`: Estrofas.

**Armonía** — modos: major, minor · extensiones: add9, sus2 · ritmo armónico: 1 acorde por compás

- `vi – IV – I – V` — estribillo pop
- `I – V – vi – IV` — estribillo
- `i – VI – III – VII` — menor pop, la romántica
- Progresiones pop de 4 acordes, mayores y luminosas; la romántica va a la menor relativa.

**Comping**

```
electricGuitar  --x- --x- --x- --x-
pad             X~~~ ~~~~ ~~~~ ~~~~
```

- `electricGuitar`: Guitarra con chorus en contratiempo + arpegio punteado en el estribillo.
- `pad`: Colchón suave.

**Melodía** — rango 1.5 octavas (G4-C6) · lead: `accordion`, `keytar`, `clarinet`, `flute` · adornos: terceras paralelas (acordeón), mordentes, arrastre cromático a la nota larga. Frases de 2 compases pregunta/respuesta, muchas corcheas y notas repetidas; terceras paralelas.

```
célula 1  x~~- x-x- x~~- x-x-
célula 2  x-x- x~~~ x-x- x~~~
célula 3  -x-x -x~~ -x-x -x~~
```

**Instrumentación** — comp: electricGuitar, piano, pad · lead: accordion, pluck, marimba · bajo: synth, punch · color: marimba · percusión sampleada: clap, guiroLong, guiroShort, tumba, shakerDown.

**Forma** (60 compases del motor ≈ 2.45 min a 98): intro 8 → A 8 → B 8 → A 8 → B 8 → break 4 → B 8 → outro 8.

**Vibes**

- **tranqui** (94): Sin bombo en negras (vuelve al 1 y 3), marimba de lead, guitarra acústica. (apaga `clap`; suma `marimba`)
- **arriba** (104): Bombo en negras, palmas, sinte brillante en el estribillo, subida de tono final. (suma `brass`)
- **de noche** (96): Pad, delay en guitarra, menor. (apaga `clap`; suma `pad`)

**Pedidos que lo activan** — es: cumbia pop, cumbia nueva, cumbia moderna, cumbia para bailar · en: cumbia pop · artistas (sólo como palabra clave): Ke Personajes, Agapornis, La K'onga, Lucas Sugo, Los Ángeles Azules (con artistas argentinos). **Fallback:** `cumbia_argentina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Estilo descrito por producción actual; no hay musicología específica, se deriva de cumbia argentina + pop.

**Fuentes:** [Wikipedia — Argentine cumbia](https://en.wikipedia.org/wiki/Argentine_cumbia) · [NPR — Across Latin America, making cumbia modern (2012)](https://www.npr.org/2012/07/28/156971427/across-latin-america-making-cumbia-modern)

**El motor necesita:** comp electricGuitar.

---

### Cuarteto cordobés
<a id="cuarteto"></a>

`cuarteto` · Córdoba, Argentina · familia `cuarteto` · confianza **media** · playa 2/5

El 'tunga-tunga': piano que hace de base percusiva (bajo en el tiempo, acorde en el contratiempo), herencia de pasodoble y tarantela; luego sumó percusión caribeña y metales. Patrimonio inmaterial UNESCO (2025).

- **Compás:** 2/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 105-130, punto dulce **116** · real: ♩ = 105-130 (el tope global del motor subió a 130 en la issue #349).
- **Feel:** straight — Recto y marcado; el 'tun' cae exacto en el tiempo.

**Percusión** (definitorios: `kick`, `congaSlap`)

```
kick       x--- x--- x--- x---
guira      x.o. x.o. x.o. x.o.
tumba      ---- --o- ---- --o-
congaSlap  --x- --x- --x- --x-
timbaleta  ---- ---- ---- --xx
cowbell    --o- --o- --o- --o-
```

Bombo en cada negra ('tun') y slap/ conga en cada contratiempo ('ga'). Güira o maracas en corcheas. Timbaleta en los remates.

Fill (último compás de sección):

```
timbaleta  ---- ---- x-x- xxxx
```

**Bajo**

```
tunga_bajo       R~-- 5~-- R~-- 5~--
tunga_caminante  R~-- 5~-- R~-- 3~a-
```

- `tunga_bajo`: Raíz-quinta alternadas en cada negra: el 'tun'.
- `tunga_caminante`: Con aproximación al cambio.

**Armonía** — modos: major, minor · extensiones: tríadas, V7, dominantes secundarias · ritmo armónico: 1 acorde cada 2 compases de 2/4

- `I – IV – V7 – I` — clásica
- `I – V7/IV – IV – V7` — dominante secundaria típica
- `i – iv – V7 – i` — menor, cuartetazo
- `i – VII – VI – V7` — estribillo
- Mucha dominante; modulación de un tono en el último estribillo es clásica.

**Comping**

```
piano      b-x- b-x- b-x- b-x-
accordion  --x- --x- --x- --x-
```

- `piano`: El tunga-tunga: mano izquierda bajo/octava en el tiempo ('b'), mano derecha acorde corto en el contratiempo.
- `accordion`: Cuarteto característico: acordeón haciendo el 'ga'.

**Melodía** — rango 1.5 octavas · lead: `accordion`, `trumpet`, `sax`, `violin` · adornos: notas repetidas, terceras, contestación de metales. Melodía cantable en corcheas; los metales contestan cada frase.

```
célula 1  x-x- x-x- x~~~ ----
célula 2  x~~- x-x- x~~- x-x-
```

**Instrumentación** — comp: piano, accordion · lead: accordion, trumpet, sax, brass · bajo: punch, upright · color: violin, brass · percusión sampleada: congaSlap, tumba, cowbell · percusión sintetizada: guira, timbaleta.

**Forma** (118 compases del motor ≈ 4.45 min a 106): intro 8 → A 16 → B 8 → A 16 → solo 8 → break 2 → B 8 → B 8 → A 16 → B 8 → A 16 → outro 4.

**Vibes**

- **tranqui** (102): Cuarteto característico: sólo piano tunga, acordeón y bajo; percusión mínima. (apaga `timbaleta`, `cowbell`, `congaSlap`)
- **arriba** (110): Cuartetazo: metales en cada estribillo, timbaleta, modulación +1 tono final (key_up). (suma `brass`)
- **de noche** (104): Menor, piano con reverb, menos metales, acordeón con delay. (apaga `cowbell`; suma `pad`)

**Pedidos que lo activan** — es: cuarteto, cuarteto cordobés, tunga tunga, cuartetazo, córdoba, la mona · en: cuarteto, cordoba cuarteto · artistas (sólo como palabra clave): La Mona Jiménez, Rodrigo, Ulises Bueno, Jean Carlos, Q' Lokura, La K'onga, Damián Córdoba, Cuarteto Leo. **Fallback:** `cumbia_argentina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Origen (Leonor Marzano, pasodoble+tarantela), función percusiva del piano y 2/4 verificados (Argentina.gob.ar, La Nación). Grilla del piano reconstruida de esa descripción.

**Fuentes:** [La Nación — La Unesco declaró al cuarteto patrimonio cultural inmaterial (dic. 2025)](https://www.lanacion.com.ar/espectaculos/musica/la-unesco-declaro-al-cuarteto-patrimonio-cultural-e-inmaterial-de-la-humanidad-nid09122025) · [Argentina.gob.ar — Leonor Marzano, la madre del cuarteto cordobés](https://www.argentina.gob.ar/noticias/leonor-marzano-la-madre-del-cuarteto-cordobes) · [La Voz de San Justo — Del tunga tunga en el pueblo a ser la música de toda Córdoba](https://www.lavozdesanjusto.com.ar/del-tunga-tunga-en-el-pueblo-a-ser-la-musica-de-toda-cordoba----------107097)

**El motor necesita:** comp token 'b' (bajo de mano izquierda); lanes guira, timbaleta.

---

### Chacarera
<a id="chacarera"></a>

`chacarera` · Santiago del Estero y NOA, Argentina · familia `folklore` · confianza **media** · playa 3/5

Danza folklórica viva en sesquiáltera: el bombo legüero marca el 3/4 con acento en la tercera negra y la guitarra rasguea el 6/8 con chasquido.

- **Compás:** 6/8 + 3/4 (sesquiáltera) · 12 pasos por compás del motor (8n), el bpm cuenta la negra con punto · 12 pasos = 2 compases de 6/8.
- **Tempo motor:** 92-110, punto dulce **100** · real: ♩. ≈ 95-120 (♩ de 3/4 ≈ 140-180); sin fuente métrica firme.
- **Feel:** ternary — Ternario puro; la tensión 6/8 vs 3/4 es el 'swing'.

**Percusión** (definitorios: `bomboParche`, `bomboAro`)

```
bomboParche  o-- -x- o-- -x-
bomboAro     -oo o-o -oo o-o
```

Bombo: parche suave en el 1 y GOLPE acentuado en la tercera negra del 3/4 (paso 4 y 10); aro llena el resto. Mola (UNLP): cada mano un timbre y manos alternadas; la chacarera acentúa la tercera negra. Variante 'sustracción': quitar el primer golpe.

Fill (último compás de sección):

```
bomboParche  --- --- x-x -x-
bomboAro     --- --- -o- o-o
```

**Bajo**

```
chacarera_34  --R -5- --R -5-
chacarera_68  R~~ 5~~ R~~ 5~~
```

- `chacarera_34`: Bajo en la segunda y tercera negra del 3/4 (Tajan): contra el 6/8 de la guitarra.
- `chacarera_68`: Variante en 6/8 (negras con punto) para estrofas tranquis.

**Armonía** — modos: minor, harmonic_minor, major · extensiones: tríadas, V7 · ritmo armónico: 1 acorde por compás de 6/8, cadencia cada 2

- `i – V7 – i` — base
- `i – iv – V7 – i` — estrofa
- `III – VII7 – III – V7 – i` — paso al relativo mayor y vuelta
- Casi siempre menor; dominante con sensible (menor armónica).

**Comping**

```
nylon  mxx mxx mxx mxx
```

- `nylon`: Rasguido: chasquido ('m') en cada negra con punto del 6/8, rasgueos en el resto.

**Melodía** — rango 1 octava + 4ta (D4-G5) · lead: `violin`, `flute`, `accordion`, `charango` · adornos: hemiolas (grupos de 2 sobre 3), apoyaturas, terceras de violín. Frases que cruzan la barra; el violín santiagueño o la voz llevan la melodía.

```
célula 1  x~x ~x~ x~~ x~-
célula 2  x-x x-x x~~ x~-
```

**Instrumentación** — comp: nylon · lead: violin, flute, accordion, charango · bajo: upright · color: harp · percusión sintetizada: bomboParche, bomboAro.

**Forma** (110 compases del motor ≈ 4.4 min a 100): intro 4 → A 12 → B 8 → A 12 → break 2 → intro 4 → A 12 → solo 12 → B 8 → A 12 → A 12 → B 8 → outro 4.

**Vibes**

- **tranqui** (94): Bombo sólo parche suave + aro bajito, guitarra arpegiada, flauta. (suma `pad`)
- **arriba** (108): Bombo pleno con aro brillante, violín, zapateo (tarima) en el solo. (suma `tarima`)
- **de noche** (96): Chacarera trunca-feel (acento desplazado), reverb larga, quena grave. (suma `pad`)

**Pedidos que lo activan** — es: chacarera, folklore, bombo, santiagueña, chacarera trunca, peña · en: chacarera, argentine folk · pt: chacarera · artistas (sólo como palabra clave): Los Carabajal, Peteco Carabajal, Mercedes Sosa, Los Manseros Santiagueños, Raly Barrionuevo, Sixto Palavecino. **Fallback:** `zamba`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Acentos verificados (Mola: tercera negra; Tajan: chasquido en cada negra con punto, bajo en 2ª y 3ª negra; Folkways: melodía 6/8 sobre bombo 3/4). La grilla exacta de aro/parche es reconstrucción: validar con Sherrod (USM) o Rivero.

**Fuentes:** [Mola, S. (2019) — Método de bombo legüero, 'eje rítmico estructural' (FBA-UNLP, JIDAP)](https://jornadassecyt.fba.unlp.edu.ar/JIDAP2019/jidap/eje1/eje1-07.pdf) · [Tajan — Birritmia en el acompañamiento de chacarera/zamba (FBA-UNLP)](https://jornadassecyt.fba.unlp.edu.ar/Jidap_pdf/eje_3/Tajan.pdf) · [Pedro Rossi (taller, Scribd) — acentuación 6/8 y 3/4 en chacarera/zamba](https://es.scribd.com/document/639884653/Untitled) · [Smithsonian Folkways — Dance traditions of Argentina (lesson plan)](https://folkways-media.si.edu/docs/lesson_plans/FLP10012_argentina_dance.pdf) · [Wikipedia — Bombo legüero](https://en.wikipedia.org/wiki/Bombo_leg%C3%BCero) · [Sherrod (USM, dissertation) — Bombo legüero patterns in Argentine folk styles](https://aquila.usm.edu/dissertations/2211) · [UNO — The role of the percussionist in chacarera and zamba](https://digitalcommons.unomaha.edu/srcaf/2015/Schedule/94)

**El motor necesita:** grilla ternaria de 12 pasos por compás del motor; lanes bomboParche/bomboAro.

---

### Zamba
<a id="zamba"></a>

`zamba` · NOA (Salta, Tucumán), Argentina · familia `folklore` · confianza **media** · playa 5/5

Danza de pañuelo lenta y nostálgica en 6/8 con 3/4 de fondo; el bombo acentúa la segunda negra del 3/4.

- **Compás:** 6/8 + 3/4 (sesquiáltera) · 24 pasos por compás del motor (16n), el bpm cuenta la negra con punto · 24 pasos = 2 compases de 6/8 en semicorcheas.
- **Tempo motor:** 60-76, punto dulce **64** · real: ♩. ≈ 60-80.
- **Feel:** ternary — Rubato leve en la melodía; base estable.

**Percusión** (definitorios: `bomboParche`)

```
bomboParche  x-o-x- ------ x-o-x- ------
bomboAro     ------ o-o-o- ------ o-o-o-
```

Mola: zamba = vidala + una semicorchea en el primer tiempo; énfasis en la segunda negra del 3/4 (paso 4 de cada compás en semicorcheas = 'x').

**Bajo**

```
zamba     R~~~~~ 5~~~~~ R~~~~~ 5~~~~~
zamba_34  R~~~5~ ~~3~~~ R~~~5~ ~~3~~~
```

- `zamba`: Negras con punto, muy sostenido.
- `zamba_34`: Arpegio en 3/4.

**Armonía** — modos: minor, major · extensiones: 7, m7, algo de maj7 en versiones modernas · ritmo armónico: 1 acorde por compás

- `i – iv – VII7 – III – V7 – i` — círculo clásico
- `I – vi – ii – V7` — mayor
- `i – V7/iv – iv – V7` — estrofa
- Más rica que la chacarera; ciclos de quintas.

**Comping**

```
nylon  x-m-x- x-m-x- x-m-x- x-m-x-
```

- `nylon`: Rasguido de zamba: golpe-chasquido lento; o arpegio de pulgar en tranqui.

**Melodía** — rango 1.5 octavas · lead: `flute`, `clarinet`, `violin`, `bandoneon` · adornos: portamento, hemiola al final de frase, terceras. Frases largas y cantabiles, cadencias suspendidas.

```
célula 1  x~~~x- x~~~x- x~~~~~ x~~~x-
célula 2  x~x~x~ x~~~~~ x~~~x- x~~~~~
```

**Instrumentación** — comp: nylon, harp, piano · lead: flute, clarinet, violin · bajo: upright · color: pad · percusión sintetizada: bomboParche, bomboAro.

**Forma** (74 compases del motor ≈ 4.62 min a 64): intro 4 → A 8 → B 8 → A 8 → solo 8 → break 2 → A 8 → B 8 → A 8 → B 8 → outro 4.

**Vibes**

- **tranqui** (62): Guitarra arpegiada y flauta; bombo sólo en estribillo. (apaga `bomboAro`)
- **arriba** (74): Bombo completo, violín, bajo en 3/4. (suma `violin`)
- **de noche** (60): Piano y clarinete, reverb larga, sin bombo. (apaga `bomboParche`, `bomboAro`; suma `pad`)

**Pedidos que lo activan** — es: zamba, zamba argentina, folklore lento, pañuelo, salteña · en: zamba, argentine folk ballad · pt: zamba argentina · artistas (sólo como palabra clave): Los Chalchaleros, Los Fronterizos, Mercedes Sosa, Eduardo Falú, Cuchi Leguizamón, Jaime Torres. **Fallback:** `chacarera`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Acentuación verificada (Mola); grilla aproximada. Ojo: no confundir con samba brasileña (el chat puede escribir 'samba' queriendo zamba).

**Fuentes:** [Mola, S. (2019) — Método de bombo legüero, 'eje rítmico estructural' (FBA-UNLP, JIDAP)](https://jornadassecyt.fba.unlp.edu.ar/JIDAP2019/jidap/eje1/eje1-07.pdf) · [Tajan — Birritmia en el acompañamiento de chacarera/zamba (FBA-UNLP)](https://jornadassecyt.fba.unlp.edu.ar/Jidap_pdf/eje_3/Tajan.pdf) · [Smithsonian Folkways — Dance traditions of Argentina (lesson plan)](https://folkways-media.si.edu/docs/lesson_plans/FLP10012_argentina_dance.pdf) · [U. of Arizona CLAS — Music & dance traditions of Argentina](https://clas.arizona.edu/sites/default/files/Argentina_Music_Dance%20Traditions%20of%20Argentina.pdf)

**El motor necesita:** grilla ternaria de 24 pasos; lanes bombo.

---

### Chamamé
<a id="chamame"></a>

`chamame` · Corrientes y Litoral, Argentina (y Paraguay/sur de Brasil) · familia `folklore` · confianza **media** · playa 4/5

Música del Litoral con acordeón o bandoneón al frente, guitarras y contrabajo, en birritmia 3/4-6/8 ('seis por ocho'); mezcla de polca/mazurca europea con el rasguido criollo.

- **Compás:** 6/8 con 3/4 (birritmia) · 12 pasos por compás del motor (8n), el bpm cuenta la negra con punto · 12 pasos = 2 compases.
- **Tempo motor:** 76-100, punto dulce **84** · real: ♩. ≈ 75-100 (kangüí, más lento; chamamé maceta, más vivo).
- **Feel:** ternary — Leve arrastre del bajo hacia el tiempo fuerte.

**Percusión** (definitorios: ninguno)

```
shakerDown   o-o -o- o-o -o-
bomboParche  x-- --- x-- ---
```

Tradicionalmente sin percusión: el ritmo lo hacen el bajo de mano izquierda del acordeón y la guitarra. Percusión opcional muy suave.

**Bajo**

```
chamame_34        R~~ -5~ R~~ -5~
chamame_arrastre  R~~ -5~ a~R ~-5
```

- `chamame_34`: Bajo en 3/4 con arrastre (anticipa levemente).
- `chamame_arrastre`: Con aproximación cromática.

**Armonía** — modos: major, minor · extensiones: tríadas, V7, 6 · ritmo armónico: 1 acorde cada 1-2 compases

- `I – V7 – I` — base
- `I – IV – V7 – I` — estrofa
- `i – V7 – i – III – V7` — menor
- `I – V7/V – V7 – I` — dominante secundaria
- Terceras y sextas paralelas en el acordeón.

**Comping**

```
nylon      b-x mx- b-x mx-
accordion  b-x -x- b-x -x-
```

- `nylon`: Guitarra: bordona en el 1, rasgueo y chasquido; la segunda guitarra hace 'bordoneo' en terceras.
- `accordion`: Mano izquierda del acordeón: bajo + acordes (polca/mazurca).

**Melodía** — rango 2 octavas · lead: `accordion`, `bandoneon`, `violin` · adornos: terceras paralelas, trinos, sapukay (grito) — no aplica, instrumental, glissando de fuelle. Melodía en corcheas y tresillos, terceras y sextas; contestación entre acordeón y guitarra.

```
célula 1  xxx -x- x-x ~~~
célula 2  x-x x-x x~~ ~x-
```

**Instrumentación** — comp: nylon, accordion · lead: accordion, bandoneon, violin · bajo: upright · color: harp · percusión sampleada: shakerDown · percusión sintetizada: bomboParche.

**Forma** (98 compases del motor ≈ 4.67 min a 84): intro 8 → A 12 → B 12 → A 12 → solo 12 → B 12 → A 12 → A 12 → outro 6.

**Vibes**

- **tranqui** (78): Kangüí: más lento, guitarra arpegiada, acordeón con musette suave, arpa. (apaga `bomboParche`, `shakerDown`; suma `harp`)
- **arriba** (96): Chamamé vivo/maceta: acordeón doblado por bandoneón, bajo con arrastre marcado. (suma `bandoneon`)
- **de noche** (80): Bandoneón solo, reverb de río, menor. (apaga `shakerDown`; suma `pad`)

**Pedidos que lo activan** — es: chamamé, litoral, correntino, acordeón, kangüí, sapukay · en: chamame, litoral folk · pt: chamamé · artistas (sólo como palabra clave): Raúl Barboza, Chango Spasiuk, Tránsito Cocomarola, Ernesto Montiel, Teresa Parodi, Los de Imaguaré. **Fallback:** `zamba`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Birritmia 3/4-6/8 y rol de la mano izquierda del acordeón verificados (UFPel, Harvard ReVista). Grillas por práctica.

**Fuentes:** [ReVista (Harvard DRCLAS) — Chamamé for Dummies](https://revista.drclas.harvard.edu/?p=22171) · [UFPel — Estudio sobre acordeonistas del Litoral (birritmia 3/4-6/8)](https://www2.ufpel.edu.br/cic/2009/cd/pdf/LA/LA_01794.pdf) · [Redalyc — Artículo sobre el chamamé (6/8 vs 3/4)](https://www.redalyc.org/journal/7876/787682987003/787682987003.pdf) · [World Music Central — Chamamé, the folk music of Northeastern Argentina](https://worldmusiccentral.org/?p=92097)

**El motor necesita:** grilla ternaria; lead bandoneon.

---

### Tango
<a id="tango"></a>

`tango` · Buenos Aires y Montevideo (Río de la Plata) · familia `tango` · confianza **alta** · playa 3/5

Orquesta típica en 4/4 (o 2/4): marcato de negras acentuadas en 1 y 3, síncopa, 3-3-2 y arrastre; bandoneón, piano, cuerdas y contrabajo.

- **Compás:** 4/4 (antes 2/4) · 16 pasos por compás del motor (8n), el bpm cuenta la blanca · 16 pasos = 2 compases de 4/4 en corcheas.
- **Tempo motor:** 60-68, punto dulce **63** · real: ♩ ≈ 120-136 (el motor cuenta blancas: 60-68).
- **Feel:** straight — Rubato expresivo; el arrastre adelanta y crece hacia el tiempo.

**Percusión** (definitorios: ninguno)

```
bomboParche  ---- ---- ---- ----
kick         ---- ---- ---- ----
```

Sin percusión: el ritmo lo hacen piano, contrabajo y bandoneón (golpes de caja en el contrabajo = 'chicharra'/'strappata' opcional como ruido corto).

**Bajo**

```
marcato        R-R- 5-R- R-R- 5-a-
tres_tres_dos  R~~5 ~~8~ R~~5 ~~a~
sincopa        RR-- 5~~~ RR-- 5~~~
arrastre       R-R- 5-Ra R-R- 5-Ra
```

- `marcato`: Marcato en 4: negras staccato, acento en 1 y 3.
- `tres_tres_dos`: 3-3-2: acentos en las corcheas 1, 4 y 7 de cada compás.
- `sincopa`: Síncopa: dos corcheas en el 1 y blanca en el 3 (usar 5-10% del tiempo, de a 2 compases).
- `arrastre`: Arrastre: aproximación arrastrada desde abajo que cae en el tiempo fuerte.

**Armonía** — modos: harmonic_minor, minor, major · extensiones: V7, V7b9, dim7 de paso, m6 · ritmo armónico: 1-2 acordes por compás de 4/4

- `i – V7 – i` — base
- `i – iv – V7 – i` — estrofa
- `i – VI – ii° – V7 – i` — cadencia
- `i – V7/iv – iv – VI – V7` — puente
- `III – V7/III – III – V7 – i` — paso al relativo
- Menor armónica, disminuidos de paso, dominantes secundarias.

**Comping**

```
piano      X-x- X-x- X-x- X-x-
bandoneon  X~~x ~~x~ X~~x ~~x~
piano      xx-- X~~~ xx-- X~~~
```

- `piano`: Marcato de piano: acordes en las cuatro negras, acentuados 1 y 3.
- `bandoneon`: Bandoneones en 3-3-2 en pasajes rítmicos.
- `piano`: Síncopa (para variar 2 compases).

**Melodía** — rango 2 octavas · lead: `bandoneon`, `violin`, `piano`, `clarinet` · adornos: arrastre, rubato, staccato de bandoneón, glissando de violín, variación (semicorcheas) al final. Frase 'cantabile' (fraseo ligado) alternando con 'rítmico' (staccato); la variación final en semicorcheas.

```
célula 1  x~xx x-x- x~~~ x-x-
célula 2  xxxx x-x- x~~~ ~~~~
célula 3  -xx- x-x- x~~~ ----
```

**Instrumentación** — comp: piano, bandoneon · lead: bandoneon, violin, clarinet · bajo: upright · color: strings.

**Forma** (80 compases del motor ≈ 5.08 min a 63): intro 4 → A 16 → B 16 → A 16 → break 2 → solo 16 → A 8 → outro 2.

**Vibes**

- **tranqui** (60): Tango-canción lento: piano y bandoneón solo, poco marcato, más legato. (suma `strings`)
- **arriba** (68): Marcato en 4 fuerte, síncopas, variación final en semicorcheas.
- **de noche** (62): Piano solo + bandoneón con reverb, clarinete grave; acordes dim7. (suma `pad`)

**Pedidos que lo activan** — es: tango, tanguito, bandoneón, orquesta típica, arrabal, milonguero · en: tango, argentine tango · pt: tango · artistas (sólo como palabra clave): Carlos Gardel, Astor Piazzolla, Aníbal Troilo, Osvaldo Pugliese, Juan D'Arienzo, Carlos Di Sarli. **Fallback:** `milonga`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Marcato/síncopa/3-3-2/arrastre verificados (Leiden, Link & Wendland, Tully).

**Fuentes:** [Universiteit Leiden — Tesis sobre acompañamiento de tango (marcato, síncopa, 3-3-2)](https://scholarlypublications.universiteitleiden.nl/access/item%3A2930760/view) · [Link & Wendland — Tracing Tangueros: Argentine Tango Instrumental Music (OUP)](https://academic.oup.com/book/2271/chapter/142382572) · [Link & Wendland — Diagonal (UCR) 2013, tango rhythms](https://webarchive.ucr.edu/cilam.ucr.edu/diagonal/issues/2013/LinkandWendland.pdf) · [Adam Tully — Intro to tango accompaniment rhythms](https://adamtully.com/single-post/2017/04/27/intro-to-accompaniment-rhythm)

**El motor necesita:** engineBeat half para tango real (♩ 120-136); lead bandoneon.

---

### Milonga
<a id="milonga"></a>

`milonga` · Río de la Plata (campera: pampa/Uruguay; ciudadana: Buenos Aires) · familia `tango` · confianza **alta** · playa 4/5

Hermana mayor del tango con base de habanera (3-3-2). Campera: lenta, guitarrera, payadora. Ciudadana: rápida y bailable.

- **Compás:** 2/4 (campera a veces 2/2) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 64-104, punto dulce **76** · real: campera ♩ 60-80; ciudadana ♩ 90-110 (2/4).
- **Feel:** straight — Recto; campera con rubato.

**Percusión** (definitorios: ninguno)

```
bomboParche  x--x --x- x--x --x-
bomboAro     ---- ---- ---- ----
```

Sin percusión tradicional. Opcional: bombo suave en 3-3-2 en la ciudadana.

**Bajo**

```
habanera       R~~5 R~5~ R~~5 R~5~
tres_tres_dos  R~~5 ~~8~ R~~5 ~~a~
```

- `habanera`: Habanera por compás de 2/4: corchea con punto, semicorchea, dos corcheas (ciudadana).
- `tres_tres_dos`: 3-3-2 en semicorcheas por compás de 2/4 (campera).

**Armonía** — modos: minor, major · extensiones: V7, tríadas · ritmo armónico: lento, 1 acorde cada 2-4 compases de 2/4

- `i – V7 – i` — campera
- `I – V7 – I – IV – V7 – I` — ciudadana
- `i – iv – V7 – i` — estrofa
- Campera: casi tónica-dominante; el interés está en el bordoneo.

**Comping**

```
nylon  b~~x ~~x~ b~~x ~~x~
piano  X~~x X~x~ X~~x X~x~
```

- `nylon`: Bordoneo 3-3-2: pulgar en la bordona y dedos en 3-3-2.
- `piano`: Ciudadana en piano (habanera).

**Melodía** — rango 1 octava (payada) / 2 octavas (ciudadana) · lead: `nylon`, `bandoneon`, `flute`, `clarinet` · adornos: bordoneo, tresillos, glissandos de guitarra. Campera: melodía recitativa sobre bordoneo. Ciudadana: corcheas y tresillos ágiles.

```
célula 1  x~~x ~~x~ x~~x ~~x~
célula 2  x-x- x-x- x~~~ ----
```

**Instrumentación** — comp: nylon, piano · lead: bandoneon, flute, clarinet · bajo: upright · color: strings · percusión sintetizada: bomboParche.

**Forma** (88 compases del motor ≈ 4.63 min a 76): intro 4 → A 16 → B 16 → A 16 → solo 16 → A 16 → outro 4.

**Vibes**

- **tranqui** (68): Milonga campera: guitarra sola con bordoneo, flauta o clarinete. (apaga `bomboParche`)
- **arriba** (100): Milonga ciudadana: piano y bandoneón, bombo suave en 3-3-2. (suma `bandoneon`)
- **de noche** (70): Guitarra con reverb, bandoneón lejano, menor. (apaga `bomboParche`; suma `pad`)

**Pedidos que lo activan** — es: milonga, milonga campera, milonga ciudadana, payada, milonga sureña · en: milonga · pt: milonga · artistas (sólo como palabra clave): Atahualpa Yupanqui, Alfredo Zitarrosa, José Larralde, Jorge Cafrune, Sebastián Piana. **Fallback:** `tango`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Base de habanera y diferencia campera/ciudadana verificadas (Wikipedia, Berklee).

**Fuentes:** [Wikipedia — Milonga (music)](https://en.wikipedia.org/wiki/Milonga_(music)) · [Berklee archives — paper on tango styles (milonga/habanera)](https://archives.berklee.edu/_flysystem/fedora/2022-10/50545-Original%20File.pdf) · [Universiteit Leiden — Tesis sobre acompañamiento de tango (marcato, síncopa, 3-3-2)](https://scholarlypublications.universiteitleiden.nl/access/item%3A2930760/view)

**El motor necesita:** comp token 'b'.

---

### Candombe
<a id="candombe"></a>

`candombe` · Montevideo (Uruguay) y Buenos Aires · familia `afro_rioplatense` · confianza **media** · playa 4/5

Llamada de tambores afrouruguaya: chico marca el tiempo, repique improvisa, piano lleva la 'melodía' grave; clave 3-2 en madera. Muy de verano y de calle.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 100-110, punto dulce **104** · real: ♩ ≈ 105-130.
- **Feel:** swing16 0.12 — Microtiming: las semicorcheas 2 y 4 de cada tiempo se tocan levemente tarde (ISMIR 2015).

**Percusión** (definitorios: `chico`, `madera`, `piano`)

```
chico    .oxo .oxo .oxo .oxo
repique  x--x --x- ---- --x-
piano    o--- ---- --x- x---
madera   x--x --x- --x- x---
claves   ---- ---- ---- ----
```

Chico: un acento de mano izquierda + dos de palo, constante (fórmula de 4 semicorcheas con acento en la 3ª). Madera = clave 3-2 en el casco ('hacer madera'). Piano (tambor) base: golpe abierto en el 1 y la 'llamada' en el 3-&. Repique: madera en reposo, improvisa en los repiques.

Fill (último compás de sección):

```
repique  xoxo xxox ooxo xx-x
```

**Bajo**

```
candombe       R~~~ --5~ --R~ R~--
candombe_beat  R~-- 5~-R --5~ R~--
```

- `candombe`: Sigue al tambor piano: largo en el 1, golpes en 3-& y 4 (la 'clave del piano').
- `candombe_beat`: Candombe-beat (Rada, Mateo): más sincopado.

**Armonía** — modos: minor, dorian, major · extensiones: m7, 9, maj7 · ritmo armónico: 1 acorde cada 1-2 compases

- `i7 – iv7` — vamp de llamada
- `I – vi – ii – V` — candombe canción
- `i – VII – VI – V7` — murga-candombe
- En la canción candombe hay mucha armonía de jazz/MPB (Mateo, Rada, Fattoruso).

**Comping**

```
piano  --x- -x-- --x- -x--
nylon  x--x --x- --x- x---
```

- `piano`: Piano/guitarra en contratiempos que dialogan con la madera.
- `nylon`: Guitarra en clave.

**Melodía** — rango 1.5 octavas · lead: `sax`, `flute`, `trumpet`, `vibes` · adornos: síncopas anticipadas, frases que arrancan en contratiempo. Melodías sincopadas, a veces pentatónicas menores.

```
célula 1  --x- x-x~ ~~x- x~~~
célula 2  x~~x ~~x~ ---- x-x-
```

**Instrumentación** — comp: piano, nylon, rhodes · lead: sax, flute, vibes, trumpet · bajo: upright, round · color: marimba · percusión sampleada: claves · percusión sintetizada: chico, repique, piano, madera.

**Forma** (116 compases del motor ≈ 4.46 min a 104): intro 8 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → A 16 → A 16 → outro 8.

**Vibes**

- **tranqui** (100): Sólo chico + madera + piano (tambor) suave, Rhodes y flauta. (apaga `repique`; suma `rhodes`)
- **arriba** (110): Llamada completa con repique improvisando, palmas. (suma `clap`)
- **de noche** (102): Candombe-jazz: piano con 9nas, sax con reverb, repique sólo en breaks. (apaga `repique`; suma `pad`)

**Pedidos que lo activan** — es: candombe, llamada, tamboriles, comparsa, candombe uruguayo · en: candombe, uruguayan drums · pt: candombe · artistas (sólo como palabra clave): Rubén Rada, Eduardo Mateo, Hugo Fattoruso, Jaime Roos, Lágrima Ríos, Fernando Cabrera. **Fallback:** `cumbia_argentina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Roles de tambores y clave 3-2 en madera verificados (Wikipedia, ISMIR 2015). Patrón del chico verificado en forma ('acento de mano + dos de palo'); repique y piano son plantillas a refinar.

**Fuentes:** [Wikipedia — Candombe drums](https://en.wikipedia.org/wiki/Candombe_drums) · [Nunes, Rocamora, Jure, Biscainho — ISMIR 2015, candombe rhythm patterns](https://www.ismir2015.uma.es/articles/95_Paper.pdf) · [Gob. de Buenos Aires — documento sobre notación de patrones afro (candombe)](https://buenosaires.gob.ar/sites/default/files/media/document/2021/09/21/d9e70eb4e55f040b84c7847927666f2f8b2f6c41.pdf)

**El motor necesita:** lanes chico/repique/piano/madera (synth).

---

### Rock nacional (feel)
<a id="rock-nacional"></a>

`rock_nacional` · Argentina · familia `rock` · confianza **media** · playa 3/5

El feel del rock argentino melódico de los 80-90 para la playa: batería de backbeat, guitarras limpias con chorus, bajo melódico, piano o Rhodes; nada de copiar canciones.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 76-110, punto dulce **92** · real: ♩ = 76-130.
- **Feel:** straight — Recto; baladas con leve swing de 16avos.

**Percusión** (definitorios: `snare`)

```
kick     x--- --x- x--- ----
snare    ---- x--- ---- x---
hat      o-o- o-o- o-o- o-o-
hatOpen  ---- ---- ---- --o-
```

Backbeat 2 y 4, bombo con la 'a' del 2; en baladas, cross-stick (rim) en vez de redoblante.

**Bajo**

```
rock_melodico  R~R~ R~5~ R~R~ 3~a~
balada         R~~~ ~~~~ 5~~~ 3~~~
```

- `rock_melodico`: Corcheas con notas de paso.
- `balada`: Blancas y negras.

**Armonía** — modos: major, minor, mixolydian · extensiones: add9, maj7, sus4, iv menor prestado · ritmo armónico: 1 acorde por compás

- `I – V – vi – IV` — himno
- `I – iii – IV – iv` — toque spinetteano
- `vi – IV – I – V` — estribillo
- `I – bVII – IV – I` — mixolidio
- Préstamos modales (iv, bVII) y bajos en movimiento son el sello melódico.

**Comping**

```
electricGuitar  x~x~ x~x~ x~x~ x~x~
piano           X~~~ ~~x~ X~~~ ~~x~
```

- `electricGuitar`: Guitarra limpia con chorus en corcheas (arpegio).
- `piano`: Piano/Rhodes en baladas.

**Melodía** — rango 1.5 octavas · lead: `electricGuitar`, `piano`, `sax`, `flute` · adornos: notas largas con vibrato, frases que empiezan anacrúsicas. Melodías vocales tocadas por guitarra o sax; motivos de 2 compases.

```
célula 1  x~x~ x~x~ x~~~ ----
célula 2  --x- x-x~ x~~~ x~~~
```

**Instrumentación** — comp: electricGuitar, piano, rhodes · lead: electricGuitar, sax, piano · bajo: punch, round · color: organ, pad · percusión sampleada: snare, hat, hatOpen, rim.

**Forma** (108 compases del motor ≈ 4.7 min a 92): intro 8 → A 16 → B 8 → A 16 → B 8 → solo 16 → break 4 → B 8 → A 16 → outro 8.

**Vibes**

- **tranqui** (80): Balada: rim en vez de redoblante, Rhodes, guitarra arpegiada. (apaga `hatOpen`; suma `rhodes`)
- **arriba** (106): Pop-rock: hat en corcheas, guitarra con crunch suave (sin pasar de 5 kHz). (suma `organ`)
- **de noche** (86): Dream-pop: guitarras con delay, pad, bajo largo. (apaga `hatOpen`; suma `pad`)

**Pedidos que lo activan** — es: rock nacional, rock argentino, rock en castellano, rock de los 80, rock tranqui · en: argentine rock, rock nacional · pt: rock argentino · artistas (sólo como palabra clave): Charly García, Luis Alberto Spinetta, Soda Stereo, Gustavo Cerati, Fito Páez, Los Abuelos de la Nada, Virus. **Fallback:** `reggae_argentino`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Es un 'feel' de producción, no un ritmo tradicional: plantilla basada en convenciones de pop-rock.

**Fuentes:** [Wikipedia — Argentine rock](https://en.wikipedia.org/wiki/Argentine_rock)

**El motor necesita:** comp electricGuitar.

---

### Folklore fusión
<a id="folklore-fusion"></a>

`folklore_fusion` · Argentina · familia `folklore` · confianza **media** · playa 5/5 · hereda de `chacarera`

Folklore del NOA y Litoral con armonía de jazz, piano, Rhodes y texturas: chacarera o zamba con 9nas y 11nas, pads y producción moderna.

- **Compás:** 6/8 + 3/4 (sesquiáltera) · 12 pasos por compás del motor (8n), el bpm cuenta la negra con punto · 12 pasos = 2 compases de 6/8.
- **Tempo motor:** 80-104, punto dulce **88** · real: ♩. ≈ 80-110.
- **Feel:** ternary — Ternario puro; la tensión 6/8 vs 3/4 es el 'swing'.

**Percusión** (definitorios: `bomboParche`, `bomboAro`)

```
bomboParche  o-- -x- o-- -x-
bomboAro     -oo o-o -oo o-o
```

Bombo: parche suave en el 1 y GOLPE acentuado en la tercera negra del 3/4 (paso 4 y 10); aro llena el resto. Mola (UNLP): cada mano un timbre y manos alternadas; la chacarera acentúa la tercera negra. Variante 'sustracción': quitar el primer golpe.

Fill (último compás de sección):

```
bomboParche  --- --- x-x -x-
bomboAro     --- --- -o- o-o
```

**Bajo**

```
chacarera_34  --R -5- --R -5-
chacarera_68  R~~ 5~~ R~~ 5~~
```

- `chacarera_34`: Bajo en la segunda y tercera negra del 3/4 (Tajan): contra el 6/8 de la guitarra.
- `chacarera_68`: Variante en 6/8 (negras con punto) para estrofas tranquis.

**Armonía** — modos: dorian, minor, lydian · extensiones: 9, 11, maj7, sus, 7alt · ritmo armónico: 1 acorde por compás de 6/8

- `i9 – IVmaj7#11 – VII13 – IIImaj7` — vamp modal
- `i – ii7b5 – V7alt – i` — cadencia jazz
- `Imaj7 – iii7 – IVmaj7 – V7sus` — mayor
- Dórico y lidio sobre el ritmo folklórico.

**Comping**

```
piano   x-x x-x x-x x-x
rhodes  X~~ ~~~ X~~ ~~~
```

- `piano`: Piano haciendo el 6/8 con voicings abiertos.
- `rhodes`: Colchón.

**Melodía** — rango 2 octavas · lead: `flute`, `sax`, `vibes`, `charango` · adornos: hemiolas, notas de tensión (9, 11), frases largas. Melodía modal, más improvisación.

```
célula 1  x~x ~x~ x~~ x~-
célula 2  x-x x-x x~~ ~~~
```

**Instrumentación** — comp: piano, rhodes, nylon · lead: flute, sax, vibes, charango · bajo: upright, round · color: pad, kalimba · percusión sampleada: shakerDown · percusión sintetizada: bomboParche, bomboAro.

**Forma** (102 compases del motor ≈ 4.64 min a 88): intro 4 → A 12 → B 8 → A 12 → break 2 → intro 4 → A 12 → solo 12 → B 8 → A 12 → A 12 → outro 4.

**Vibes**

- **tranqui** (82): Piano + bombo suave + flauta; pad. (suma `pad`)
- **arriba** (100): Bombo pleno, bajo eléctrico en 3/4, solo de sax.
- **de noche** (84): Rhodes, kalimba, delays; bombo filtrado. (apaga `bomboAro`; suma `pad`, `kalimba`)

**Pedidos que lo activan** — es: folklore fusión, folklore jazz, nuevo folklore, folklore moderno, folklore electrónico · en: argentine folk fusion, folk jazz · artistas (sólo como palabra clave): Aca Seca Trío, Raly Barrionuevo, Juan Quintero, Liliana Herrero, Bruno Arias, Tonolec. **Fallback:** `chacarera`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Categoría de mercado; ritmos heredados de chacarera/zamba (ver sus fuentes).

**Fuentes:** [Mola, S. (2019) — Método de bombo legüero, 'eje rítmico estructural' (FBA-UNLP, JIDAP)](https://jornadassecyt.fba.unlp.edu.ar/JIDAP2019/jidap/eje1/eje1-07.pdf) · [Tajan — Birritmia en el acompañamiento de chacarera/zamba (FBA-UNLP)](https://jornadassecyt.fba.unlp.edu.ar/Jidap_pdf/eje_3/Tajan.pdf)

**El motor necesita:** grilla ternaria.

---

### RKT (referencia, versión limpia)
<a id="rkt"></a>

`rkt` · Conurbano / San Martín, Argentina · familia `urbano` · confianza **media** · playa 1/5

'Ritmo sustancia': cumbia villera + reggaetón a ~100 BPM, bombo pesado, snare en dembow y teclado agudo. En la radio sólo como referencia instrumental limpia, sin letras ni samples.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 94-104, punto dulce **98** · real: ♩ ≈ 95-105.
- **Feel:** straight — Recto, cuantizado.

**Percusión** (definitorios: `kick808`, `snareClap`)

```
kick808     x--- x--- x--- x---
snareClap   ---x --x- ---x --x-
hat         o-o- o-o- o-o- o-o-
guiroShort  --oo --oo --oo --oo
```

Bombo en negras + snare/clap en patrón dembow; un toque de güiro cumbiero.

**Bajo**

```
rkt  R~~~ --R~ 5~~~ --R~
```

- `rkt`: 808 con glides cortos.

**Armonía** — modos: minor · extensiones: tríadas · ritmo armónico: 1 acorde por compás, loop de 4

- `i – VI – VII – i` — loop
- `i – iv` — vamp
- Loop menor.

**Comping**

```
stabs  --x- --x- --x- --x-
```

- `stabs`: Teclado corto.

**Melodía** — rango 1 octava · lead: `keytar`, `farfisa`, `pluck` · adornos: pitch bend, notas repetidas. Riff de teclado agudo repetitivo (original).

```
célula 1  x-x- x-x- x~~~ ----
```

**Instrumentación** — comp: stabs · lead: keytar, pluck · bajo: sub808 · percusión sampleada: hat, guiroShort · percusión sintetizada: kick808, snareClap.

**Forma** (108 compases del motor ≈ 4.41 min a 98): intro 8 → A 16 → B 8 → break 4 → A 16 → B 8 → A 16 → A 16 → B 8 → outro 8.

**Vibes**

- **tranqui** (94): Sólo para pedidos: snare suave, pad, lead filtrado. (apaga `guiroShort`; suma `pad`)
- **arriba** (102): Completo.
- **de noche** (96): Filtro lowpass, delay. (apaga `hat`; suma `pad`)

**Pedidos que lo activan** — es: rkt, turreo, ritmo sustancia, cumbia rkt · en: rkt, argentine reggaeton · artistas (sólo como palabra clave): L-Gante, El Noba, Callejero Fino. **Fallback:** `cumbia_villera`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Definición verificada en Wikipedia (Ritmo sustancia). Se recomienda mapear pedidos de RKT a cumbia_villera o reggaeton 'arriba' en vez de un preset propio.

**Fuentes:** [Wikipedia — Ritmo sustancia (RKT)](https://en.wikipedia.org/wiki/Ritmo_sustancia) · [Wikipedia — Dembow beat](https://en.wikipedia.org/wiki/Dembow_beat)

**El motor necesita:** lanes kick808/snareClap; bass sub808.

---

### Electrotango
<a id="electrotango"></a>

`electrotango` · Buenos Aires / París (2000s) · familia `tango` · confianza **media** · playa 5/5

Tango con beats downtempo: bandoneón y violín sobre bombo-redoblante lento, bajo sinte en 3-3-2 y pads; el lado lounge del tango.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 84-104, punto dulce **92** · real: ♩ ≈ 85-110.
- **Feel:** swing16 0.08 — Leve swing de 16avos (MPC).

**Percusión** (definitorios: `kick`)

```
kick        x--- --x- ---- x---
snare       ---- x--- ---- x---
hat         o.o. o.o. o.o. o.o.
shakerDown  ---- ---- ---- ----
```

El bombo en 3-3-2 (pasos 0, 6, 12) es el puente con el tango; redoblante seco en 2 y 4.

**Bajo**

```
electro_332    R~~~ ~~R~ ~~~~ 5~~~
marcato_sinte  R~-- R~-- R~-- 5~--
```

- `electro_332`: 3-3-2 sinte, grave.
- `marcato_sinte`: Marcato en negras.

**Armonía** — modos: harmonic_minor, minor · extensiones: m9, V7b9, dim7 · ritmo armónico: 1 acorde cada 2 compases

- `i – V7 – i` — loop
- `i – VI – ii° – V7` — cadencia
- `i – iv – V7 – i` — estrofa
- Loops de 4-8 compases, menor armónica.

**Comping**

```
bandoneon  X~~~ ~~x~ ~~x~ ~~~~
piano      X~-- x~-- X~-- x~--
```

- `bandoneon`: Bandoneón en 3-3-2.
- `piano`: Marcato de piano filtrado.

**Melodía** — rango 1.5 octavas · lead: `bandoneon`, `violin`, `clarinet` · adornos: arrastre, delay en eco, glissando de violín. Motivos cortos repetidos con delay; frases de bandoneón de 2 compases.

```
célula 1  x~~- x-x- x~~~ x-x-
célula 2  x~~~ ~~~~ x-x- x~~~
```

**Instrumentación** — comp: bandoneon, piano, pad · lead: bandoneon, violin · bajo: synth, round · color: strings · percusión sampleada: snare, hat.

**Forma** (104 compases del motor ≈ 4.52 min a 92): intro 8 → A 16 → B 16 → break 8 → A 16 → solo 16 → B 16 → outro 8.

**Vibes**

- **tranqui** (88): Downtempo: bombo suave, bandoneón con delay, pad. (apaga `shakerDown`; suma `pad`)
- **arriba** (102): Bombo en negras en el B, hats abiertos, violín. (suma `violin`)
- **de noche** (90): Muy filtrado, reverb larga, clarinete grave. (apaga `hat`; suma `pad`)

**Pedidos que lo activan** — es: electrotango, tango electrónico, tango lounge, neotango · en: electrotango, electronic tango, tango lounge · pt: tango eletrônico · artistas (sólo como palabra clave): Gotan Project, Bajofondo, Tanghetto, Narcotango, Otros Aires. **Fallback:** `tango`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Estilo de producción; base rítmica 3-3-2/marcato del tango (fuentes de tango).

**Fuentes:** [Wikipedia — Gotan Project](https://en.wikipedia.org/wiki/Gotan_Project) · [Universiteit Leiden — Tesis sobre acompañamiento de tango (marcato, síncopa, 3-3-2)](https://scholarlypublications.universiteitleiden.nl/access/item%3A2930760/view) · [Adam Tully — Intro to tango accompaniment rhythms](https://adamtully.com/single-post/2017/04/27/intro-to-accompaniment-rhythm)

**El motor necesita:** lead bandoneon.

---

### Bossa nova
<a id="bossa-nova"></a>

`bossa_nova` · Río de Janeiro, Brasil · familia `brasil` · confianza **alta** · playa 5/5

Samba destilado: batida de guitarra con pulgar en el pulso y dedos sincopados en 'clave' bossa, rim de batería, bajo de surdo y armonía de jazz.

- **Compás:** 2/2 (o 2/4) · 16 pasos por compás del motor (8n), el bpm cuenta la blanca · 16 pasos = 2 compases de 2/2 en corcheas (ciclo completo de la clave).
- **Tempo motor:** 60-76, punto dulce **66** · real: 𝅗𝅥 = 60-76 (♩ = 120-152).
- **Feel:** straight 0.06 — Casi recto; leve 'balanço' de corcheas.

**Percusión** (definitorios: `rim`, `kick`)

```
rim         x--x --x- --x- -x--
kick        x--x x--x x--x x--x
shakerDown  xoxo xoxo xoxo xoxo
hatPedal    ---- x--- ---- x---
```

Rim = clave bossa 3-2 (como la son pero con el 'dos' empujado una corchea). Bombo = patrón de surdo (negra con punto + corchea). Hi-hat/shaker en corcheas. Versión 2-3: invertir los compases del rim.

Fill (último compás de sección):

```
rim  ---- ---- x-xx -x-x
```

**Bajo**

```
bossa_surdo     R~~5 5~~~ R~~5 5~~~
bossa_tresillo  R~~5 ~~R~ 5~~R ~~a~
```

- `bossa_surdo`: Raíz negra con punto, quinta en corchea + blanca: sigue al surdo.
- `bossa_tresillo`: Más movido para el B.

**Armonía** — modos: major, minor, dorian, lydian · extensiones: maj7, 9, 6/9, m7, 7b9, 13, m7b5, #11 · ritmo armónico: 1 acorde cada compás de 2/2 (a veces 2)

- `Imaj7 – II7 – ii7 – V7` — clásica (II7 = V/V)
- `ii7 – V7 – Imaj7 – VI7` — turnaround
- `i7 – iv7 – bVII7 – bIIImaj7 – ii7b5 – V7b9` — menor
- `Imaj7 – bIIdim7 – ii7 – V7` — cromática de paso
- Voice leading cromático en voces internas; bajo a veces pedal.

**Comping**

```
nylon  X--x b-x- b-x- bx--
piano  --x- -x-- --x- -x--
```

- `nylon`: Batida: pulgar ('b') en cada blanca, dedos en la clave bossa. Básica: 'X-x-b---X-x-b---'.
- `piano`: Piano en contratiempos cuando no hay guitarra.

**Melodía** — rango 1.5 octavas (registro medio, sin gritos) · lead: `flute`, `sax`, `vibes`, `clarinet`, `piano` · adornos: notas largas sobre tensiones (9, 11#, 13), anticipaciones de corchea, cromatismos descendentes. Melodías cantabiles, mucho movimiento por grado y saltos a tensiones.

```
célula 1  x~~x ~~x~ ~~x~ x~~~
célula 2  --x~ x~x~ x~~~ ~~~~
célula 3  x-x- x~~~ --x- x~~~
```

**Instrumentación** — comp: nylon, piano, rhodes · lead: flute, sax, vibes, clarinet · bajo: upright · color: strings, harp · percusión sampleada: rim, shakerDown, hatPedal.

**Forma** (72 compases del motor ≈ 4.36 min a 66): intro 4 → A 8 → A 8 → B 8 → A 8 → solo 16 → B 8 → A 8 → outro 4.

**Vibes**

- **tranqui** (64): Sólo guitarra + rim + contrabajo; flauta. (apaga `kick`)
- **arriba** (74): Bombo de surdo, shaker, piano, solo de saxo. (suma `piano`)
- **de noche** (62): Rhodes, cuerdas, reverb; acordes con 9 y #11. (apaga `shakerDown`; suma `strings`)

**Pedidos que lo activan** — es: bossa, bossa nova, brasilera, bossita · en: bossa nova, bossa, brazilian jazz · pt: bossa nova, bossa · artistas (sólo como palabra clave): João Gilberto, Antônio Carlos Jobim, Astrud Gilberto, Stan Getz, Nara Leão, Bebel Gilberto. **Fallback:** `mpb`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Clave 3-2 bossa, rol del surdo en el bombo y batida verificados (Premier Guitar, Wikipedia, Alfred).

**Fuentes:** [Premier Guitar — Rhythm Rules: Brazilian Guitar 101](https://www.premierguitar.com/rhythm-rules-brazilian-guitar-101) · [Wikipedia — Bossa nova](https://en.wikipedia.org/wiki/Bossa_nova) · [Alfred — Brazilian rhythms excerpt (partido alto, percusión)](https://content.alfred.com/catpages/01-ADV14845.pdf) · [Wikipedia — Clave (rhythm)](https://en.wikipedia.org/wiki/Clave_(rhythm))

**El motor necesita:** engineBeat half (ver revisión de los géneros actuales); comp token 'b'.

---

### Samba
<a id="samba"></a>

`samba` · Río de Janeiro, Brasil · familia `brasil` · confianza **media** · playa 3/5

Samba de roda/pagode en 2/4: surdo acentuando el segundo tiempo, tamborim en teleco-teco, pandeiro y ganzá en semicorcheas, cavaquinho sincopado.

- **Compás:** 2/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra · 16 pasos = 2 compases de 2/4.
- **Tempo motor:** 88-110, punto dulce **98** · real: ♩ = 90-110 (pagode/samba de roda); samba-enredo ♩ 130-150 = double_time.
- **Feel:** swing16 0.1 — Semicorcheas 'malandras': la 2ª y 3ª levemente tarde, la 4ª acentuada.

**Percusión** (definitorios: `surdo`, `tamborim`)

```
surdoMuted  x--- ---- x--- ----
surdo       ---- x--o ---- x--o
tamborim    x-x- -x-x -x-x --x-
pandeiro    o..x o..x o..x o..x
shakerDown  o.ox o.ox o.ox o.ox
```

Surdo: apagado en el 1, abierto y acentuado en el 2 (+ pickup). Tamborim en teleco-teco/partido alto (forma común, validar con Alfred). Ganzá: acento en la 4ª semicorchea.

**Bajo**

```
samba          R~~- 5~~a R~~- 5~~a
samba_7cordas  R~5~ 3~5~ R~a~ 5~a~
```

- `samba`: Raíz en 1, quinta abajo en el 2 (con el surdo), aproximación en la última semicorchea.
- `samba_7cordas`: Baixaria de violão 7 cordas: líneas graves en corcheas.

**Armonía** — modos: major, minor · extensiones: 7, 9, 6, m7b5, dim7 · ritmo armónico: 1 acorde por compás de 2/4

- `I – VI7 – ii7 – V7` — clásica
- `i – V7 – i – IV7` — menor con IV dórico
- `ii7 – V7 – Imaj7 – I7 – IVmaj7 – iv6` — samba-canção
- Mucha dominante secundaria y bajo cromático.

**Comping**

```
nylon  x-xx -x-x -xx- x-x-
piano  --x- -x-- --x- -x--
```

- `nylon`: Cavaquinho/violão: acordes sincopados en semicorcheas (partido alto).
- `piano`: Piano liviano.

**Melodía** — rango 1.5 octavas · lead: `flute`, `clarinet`, `trumpet`, `sax` · adornos: síncopas de semicorchea, anticipación del tiempo fuerte. Melodías sincopadas que terminan anticipadas; choro-like en clarinete/flauta.

```
célula 1  -x-x -x~~ x-x- x~~~
célula 2  x~-x x-x- x~~~ ----
```

**Instrumentación** — comp: nylon, piano · lead: flute, clarinet, trumpet, sax · bajo: upright, round · color: brass · percusión sampleada: shakerDown, tambourine · percusión sintetizada: surdo, surdoMuted, tamborim, pandeiro.

**Forma** (116 compases del motor ≈ 4.73 min a 98): intro 8 → A 16 → B 16 → A 16 → break 4 → solo 16 → B 16 → A 16 → outro 8.

**Vibes**

- **tranqui** (90): Samba-canção/pagode tranqui: pandeiro, violão, flauta; sin surdo fuerte. (apaga `tamborim`)
- **arriba** (108): Batucada completa, tamborim, metales. (suma `brass`)
- **de noche** (92): Samba-jazz: Rhodes, contrabajo, rim en vez de surdo. (apaga `surdo`; suma `rhodes`)

**Pedidos que lo activan** — es: samba, batucada, pagode, carnaval de río · en: samba, brazilian samba · pt: samba, pagode, samba de roda, partido alto · artistas (sólo como palabra clave): Cartola, Martinho da Vila, Zeca Pagodinho, Beth Carvalho, Jorge Ben Jor, Paulinho da Viola. **Fallback:** `bossa_nova`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Surdo en el 2 y 2/4 verificados (Premier Guitar, Wikipedia). Ojo: 'samba' en el chat argentino puede ser 'zamba' → desambiguar por contexto/vibe.

**Fuentes:** [Premier Guitar — Rhythm Rules: Brazilian Guitar 101](https://www.premierguitar.com/rhythm-rules-brazilian-guitar-101) · [Alfred — Brazilian rhythms excerpt (partido alto, percusión)](https://content.alfred.com/catpages/01-ADV14845.pdf) · [Wikipedia — Samba](https://en.wikipedia.org/wiki/Samba)

**El motor necesita:** lanes surdo/tamborim/pandeiro.

---

### MPB
<a id="mpb"></a>

`mpb` · Brasil · familia `brasil` · confianza **media** · playa 5/5

Música Popular Brasileira: canción sofisticada post-bossa con groove de samba/bossa/baião/pop y armonía rica; para la radio, el lado acústico y soleado.

- **Compás:** 4/4 o 2/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 72-104, punto dulce **86** · real: ♩ = 70-110.
- **Feel:** swing16 0.08 — Balanço leve.

**Percusión** (definitorios: `rim`, `shakerDown`)

```
kick        x--- --x- x--- ----
rim         x--x --x- --x- -x--
shakerDown  o.ox o.ox o.ox o.ox
conga       ---- ---- --o- o---
```

Batería liviana con rim en tresillo/clave, shaker en 16avos, alguna conga.

**Bajo**

```
mpb  R~~~ ~~5~ R~~- 3~a~
```

- `mpb`: Bajo eléctrico melódico con aproximaciones.

**Armonía** — modos: major, dorian, lydian, mixolydian · extensiones: maj7, 9, 11, 13, #11, sus, b9 · ritmo armónico: 1-2 acordes por compás

- `Imaj7 – iii7 – vi7 – II7` — canción
- `IVmaj7 – iv6 – iii7 – VI7b9 – ii7 – V7sus` — intercambio modal
- `Imaj7#11 – bVIImaj7` — vamp lidio
- Préstamos modales, dominantes sustitutos, pedales.

**Comping**

```
nylon   X--x b-x- b-x- bx--
rhodes  X~~~ ~~x~ ~~x~ ~~~~
```

- `nylon`: Batida bossa (en 16avos = media velocidad).
- `rhodes`: Rhodes en tresillo.

**Melodía** — rango 1.5-2 octavas · lead: `flute`, `sax`, `vibes`, `piano` · adornos: saltos a tensiones, cromatismos. Melodías largas y cantabiles.

```
célula 1  x~~x ~~x~ ---- x-x-
célula 2  --x- x-x~ x~~~ ~~~~
```

**Instrumentación** — comp: nylon, rhodes, piano · lead: flute, sax, vibes · bajo: round, upright · color: strings, kalimba · percusión sampleada: rim, shakerDown, conga.

**Forma** (104 compases del motor ≈ 4.84 min a 86): intro 8 → A 16 → B 8 → A 16 → B 8 → solo 16 → B 8 → A 16 → outro 8.

**Vibes**

- **tranqui** (78): Violão + Rhodes + flauta, percusión mínima. (apaga `kick`, `conga`)
- **arriba** (100): Groove de samba-pop, congas, bajo activo. (suma `brass`)
- **de noche** (80): Cuerdas, reverb, acordes lidios. (apaga `conga`; suma `strings`)

**Pedidos que lo activan** — es: mpb, música brasilera, brasil, caetano · en: mpb, brazilian pop, brazilian music · pt: mpb, música popular brasileira · artistas (sólo como palabra clave): Caetano Veloso, Gilberto Gil, Milton Nascimento, Djavan, Marisa Monte, Elis Regina, Chico Buarque. **Fallback:** `bossa_nova`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Categoría amplia; preset = canción acústica post-bossa. Grillas por convención.

**Fuentes:** [Wikipedia — Música popular brasileira](https://en.wikipedia.org/wiki/M%C3%BAsica_popular_brasileira) · [Wikipedia — Bossa nova](https://en.wikipedia.org/wiki/Bossa_nova)

---

### Baião
<a id="baiao"></a>

`baiao` · Nordeste de Brasil · familia `brasil` · confianza **media** · playa 3/5

El ritmo nordestino de Luiz Gonzaga: zabumba con sus dos golpes sincopados, triángulo en semicorcheas y acordeón (sanfona) en modo mixolidio.

- **Compás:** 2/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra · 16 pasos = 2 compases de 2/4.
- **Tempo motor:** 92-110, punto dulce **102** · real: ♩ = 95-125.
- **Feel:** straight 0.04 — Recto, leve empuje en el triángulo.

**Percusión** (definitorios: `zabumbaLow`, `triangleOpen`)

```
zabumbaLow      x--x ---- x--x ----
zabumbaHigh     ---- x-x- ---- x-x-
triangleClosed  o.-. o.-. o.-. o.-.
triangleOpen    --x- --x- --x- --x-
```

Zabumba: corchea con punto + semicorchea (los dos golpes grandes sincopados); bacalhau en la segunda mitad. Triángulo: semicorcheas con el abierto en la 3ª de cada tiempo.

**Bajo**

```
baiao  R~~5 ~~~~ R~~5 ~~~~
```

- `baiao`: El bajo duplica la zabumba (corchea con punto + semicorchea ligada).

**Armonía** — modos: mixolydian, dorian, lydian_dominant · extensiones: 7, 9, #11 (escala nordestina) · ritmo armónico: lento, vamps de 2-4 compases

- `I7 (vamp mixolidio)` — base
- `I7 – IV7` — estrofa
- `i – IV7 – i` — dórico
- Escala nordestina = mixolidio con #4.

**Comping**

```
accordion  x--x --x- x--x --x-
nylon      x--x x-x- x--x x-x-
```

- `accordion`: Sanfona: acordes en el ritmo de la zabumba.
- `nylon`: Violão.

**Melodía** — rango 1.5 octavas · lead: `accordion`, `flute`, `clarinet` · adornos: b7 y #4 característicos, notas repetidas, terceras de sanfona. Melodías modales (mixolidio/#4), frases repetitivas.

```
célula 1  x-x- x-xx x~~~ x-x-
célula 2  xx-x x-x- x~~~ ~~~~
```

**Instrumentación** — comp: accordion, nylon · lead: accordion, flute · bajo: upright, punch · percusión sintetizada: zabumbaLow, zabumbaHigh, triangleClosed, triangleOpen.

**Forma** (116 compases del motor ≈ 4.55 min a 102): intro 8 → A 16 → B 16 → A 16 → solo 16 → break 4 → B 16 → A 16 → outro 8.

**Vibes**

- **tranqui** (94): Zabumba suave, triángulo bajito, flauta. (apaga `zabumbaHigh`)
- **arriba** (108): Sanfona al frente, triángulo brillante.
- **de noche** (96): Dórico, sanfona con delay. (apaga `triangleOpen`; suma `pad`)

**Pedidos que lo activan** — es: baião, baion, nordeste · en: baiao, baião · pt: baião, sanfona, nordeste · artistas (sólo como palabra clave): Luiz Gonzaga, Dominguinhos, Hermeto Pascoal, Sivuca. **Fallback:** `forro`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Zabumba/triángulo/2/4 verificados (Soundbrenner, Wikipedia Forró). Bacalhau aproximado.

**Fuentes:** [Soundbrenner — Baião](https://www.soundbrenner.com/blogs/articles/baiao) · [Wikipedia — Forró](https://en.wikipedia.org/wiki/Forr%C3%B3)

**El motor necesita:** lanes zabumba/triangle.

---

### Forró (xote)
<a id="forro"></a>

`forro` · Nordeste de Brasil · familia `brasil` · confianza **media** · playa 4/5 · hereda de `baiao`

El trío pé-de-serra (sanfona, zabumba, triángulo) en su forma más bailable y suave: xote para tranqui, baião/arrasta-pé para arriba.

- **Compás:** 2/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra · 16 pasos = 2 compases de 2/4.
- **Tempo motor:** 80-108, punto dulce **88** · real: xote ♩ 80-95; baião ♩ 100-125; arrasta-pé más rápido.
- **Feel:** straight 0.04 — Recto, leve empuje en el triángulo.

**Percusión** (definitorios: `zabumbaLow`, `triangleOpen`)

```
zabumbaLow      x--x ---- x-x- ----
zabumbaHigh     ---- x-x- ---- x-x-
triangleClosed  o.-. o.-. o.-. o.-.
triangleOpen    --x- --x- --x- --x-
```

Xote: patrón más intrincado que el baião, se simplifica sacando golpes chicos. La zabumba hace de bajo; en el trío no hay bajo eléctrico.

**Bajo**

```
xote  R~~5 ~~~~ R~5~ ~~~~
```

- `xote`: Opcional: el trío clásico no tiene bajo.

**Armonía** — modos: mixolydian, dorian, lydian_dominant · extensiones: 7, 9, #11 (escala nordestina) · ritmo armónico: lento, vamps de 2-4 compases

- `I7 (vamp mixolidio)` — base
- `I7 – IV7` — estrofa
- `i – IV7 – i` — dórico
- Escala nordestina = mixolidio con #4.

**Comping**

```
accordion  x--x --x- x--x --x-
nylon      x--x x-x- x--x x-x-
```

- `accordion`: Sanfona: acordes en el ritmo de la zabumba.
- `nylon`: Violão.

**Melodía** — rango 1.5 octavas · lead: `accordion`, `flute`, `clarinet` · adornos: b7 y #4 característicos, notas repetidas, terceras de sanfona. Melodías modales (mixolidio/#4), frases repetitivas.

```
célula 1  x-x- x-xx x~~~ x-x-
célula 2  xx-x x-x- x~~~ ~~~~
```

**Instrumentación** — comp: accordion, nylon · lead: accordion, flute · bajo: upright, punch · percusión sintetizada: zabumbaLow, zabumbaHigh, triangleClosed, triangleOpen.

**Forma** (100 compases del motor ≈ 4.55 min a 88): intro 8 → A 16 → B 16 → A 16 → solo 16 → break 4 → B 16 → outro 8.

**Vibes**

- **tranqui** (84): Xote: zabumba suave, sanfona con musette leve. (apaga `zabumbaHigh`)
- **arriba** (106): Baião/arrasta-pé, triángulo brillante.
- **de noche** (86): Sanfona sola con reverb. (apaga `triangleOpen`; suma `pad`)

**Pedidos que lo activan** — es: forró, forro, xote · en: forro, forró · pt: forró, xote, pé de serra, arrasta-pé · artistas (sólo como palabra clave): Luiz Gonzaga, Dominguinhos, Falamansa, Trio Nordestino, Elba Ramalho. **Fallback:** `baiao`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Trío y roles verificados (Wikipedia Forró). Grilla de xote = plantilla.

**Fuentes:** [Wikipedia — Forró](https://en.wikipedia.org/wiki/Forr%C3%B3) · [Soundbrenner — Baião](https://www.soundbrenner.com/blogs/articles/baiao)

**El motor necesita:** lanes zabumba/triangle.

---

### Salsa
<a id="salsa"></a>

`salsa` · Nueva York / Caribe (raíz cubana) · familia `afrocubano` · confianza **alta** · playa 3/5

Son montuno orquestado: clave 2-3, cáscara en la estrofa y campana en el montuno, conga en tumbao, bajo anticipado y piano montuno; mambos de metales.

- **Compás:** 4/4 (cortado 2/2) · 16 pasos por compás del motor (8n), el bpm cuenta la blanca · 16 pasos = 2 compases de 4/4 en corcheas = un ciclo de clave.
- **Tempo motor:** 82-104, punto dulce **90** · real: ♩ = 165-210 (𝅗𝅥 = 82-105).
- **Feel:** straight — Recto pero 'adelante'; el bajo anticipa.

**Percusión** (definitorios: `claves`, `conga`, `cascara`)

```
claves       --x- x--- x--x --x-
cascara      x-x- xx-x x-xx -x-x
cowbell      ---- ---- ---- ----
conga        ..-. ..o- ..-. ..o-
congaSlap    --x- ---- --x- ----
tumba        ---- ---o ---- ---o
bongoHigh    x.o. x.-. x.o. x.-.
bongoLow     ---- --o- ---- --o-
timbaleHigh  ---- ---- ---- ----
```

Clave 2-3 manda. Estrofa: cáscara (paila) + martillo de bongó. Montuno/coro (sección B): campana de bongó ('x-oox-oo') + campana de timbal. Conga tumbao: talón-punta, slap en el 2, abiertos en 4 y 4&.

En la sección `B`:

```
cascara    ---- ---- ---- ----
cowbell    x-oo x-oo x-oo x-oo
bongoHigh  ---- ---- ---- ----
bongoLow   ---- ---- ---- ----
```

Fill (último compás de sección):

```
timbaleHigh  ---- ---- x-xx x-xx
timbaleLow   ---- ---- ---- x-x-
```

**Bajo**

```
tumbao_anticipado  ~~~5 ~~N~ ~~~5 ~~N~
tumbao_simple      R~~5 ~~R~ R~~5 ~~R~
```

- `tumbao_anticipado`: Tumbao: nada en el 1 (se liga la anticipación), quinta en el '&' del 2, raíz del PRÓXIMO acorde en el 4 ligada.
- `tumbao_simple`: Para tranqui / principiantes.

**Armonía** — modos: major, minor · extensiones: 7, 6, 9, b9 en dominantes menores · ritmo armónico: 1 acorde por compás de 4/4 en el montuno

- `I – IV – V7 – IV` — montuno clásico
- `ii7 – V7 – Imaj7` — estrofa
- `i – iv – V7 – i` — menor
- `I – V7 (vamp)` — coro
- El montuno es un loop de 2 compases alineado a la clave.

**Comping**

```
piano  x-x- xx-x x-xx -x-x
brass  --x- -x-- x--- x---
```

- `piano`: Montuno: octavas + acordes alternados siguiendo el ritmo de la cáscara (alineado a 2-3).
- `brass`: Mambo de metales en el 'C'/solo.

**Melodía** — rango 1.5 octavas · lead: `trumpet`, `brass`, `flute`, `sax`, `piano` · adornos: frases que respetan la clave, contestación de coros (metales), shakes de trompeta. Pregón/coro: frase corta respondida; los metales tocan moñas en el montuno.

```
célula 1  --x- x--- x--x --x-
célula 2  x~~x ~~x~ ---- x-x-
```

**Instrumentación** — comp: piano · lead: trumpet, brass, flute, sax · bajo: upright, punch · color: vibes · percusión sampleada: claves, conga, congaSlap, tumba, bongoHigh, bongoLow, cowbell · percusión sintetizada: cascara, timbaleHigh, timbaleLow, campana.

**Forma** (96 compases del motor ≈ 4.27 min a 90): intro 4 → A 8 → A 8 → B 8 → solo 8 → break 2 → B 8 → A 8 → A 8 → B 8 → solo 8 → B 8 → A 8 → outro 2.

**Vibes**

- **tranqui** (84): Salsa romántica: menos metales, vibráfono, cáscara suave todo el tema. (apaga `timbaleHigh`; suma `vibes`)
- **arriba** (100): Salsa dura: campanas en el montuno, mambos, timbal. (suma `brass`)
- **de noche** (86): Salsa jazz: piano con 9nas, flauta, trompeta con sordina, menos percusión. (apaga `cowbell`; suma `pad`)

**Pedidos que lo activan** — es: salsa, salsita, salsa brava, salsa romántica, son montuno · en: salsa, latin dance · pt: salsa · artistas (sólo como palabra clave): Héctor Lavoe, Celia Cruz, Willie Colón, Rubén Blades, Marc Anthony, Grupo Niche, Oscar D'León, Fania All-Stars. **Fallback:** `son_cubano`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Clave, cáscara y tumbao verificados (Wikipedia Salsa structure/Tumbao, PianoGroove, PAS). Cáscara 2-3 derivada de la 3-2 invirtiendo compases.

**Fuentes:** [Wikipedia — Salsa (musical structure)](https://en.wikipedia.org/wiki/Salsa_(musical_structure)) · [Wikipedia — Tumbao](https://en.wikipedia.org/wiki/Tumbao) · [Wikipedia — Clave (rhythm)](https://en.wikipedia.org/wiki/Clave_(rhythm)) · [PianoGroove — Clave & Cascara Patterns](https://pianogroove.com/jazz-piano-lessons/clave-cascara-tutorial/) · [Soundbrenner — Cáscara](https://www.soundbrenner.com/blogs/articles/cascara) · [Percussive Arts Society — artículo sobre clave/cáscara](https://pas.org/?p=33292) · [Timba.com — Finding the clave](https://www.timba.com/artist_pages/finding-the-clave?lang=en-US)

**El motor necesita:** engineBeat half; bass token 'N' (raíz del próximo acorde); lanes cascara/timbales/campana; percusión por sección.

---

### Son cubano
<a id="son-cubano"></a>

`son_cubano` · Oriente y La Habana, Cuba · familia `afrocubano` · confianza **media** · playa 4/5 · hereda de `salsa`

La raíz de la salsa: tres, guitarra, bongó, maracas, claves, contrabajo y trompeta; tumbao más liviano y 'sabroso'.

- **Compás:** 4/4 (cortado 2/2) · 16 pasos por compás del motor (8n), el bpm cuenta la blanca · 16 pasos = 2 compases de 4/4 en corcheas = un ciclo de clave.
- **Tempo motor:** 74-96, punto dulce **82** · real: ♩ = 150-190 (𝅗𝅥 = 75-95).
- **Feel:** straight — Recto pero 'adelante'; el bajo anticipa.

**Percusión** (definitorios: `claves`, `bongoHigh`, `maracas`)

```
claves       --x- x--- x--x --x-
maracas      xoxo xoxo xoxo xoxo
bongoHigh    x.o. x.-. x.o. x.-.
bongoLow     ---- --o- ---- --o-
conga        ---- ---- ---- ----
congaSlap    ---- ---- ---- ----
tumba        ---- ---- ---- ----
cascara      ---- ---- ---- ----
cowbell      ---- ---- ---- ----
timbaleHigh  ---- ---- ---- ----
```

Septeto: claves + maracas en corcheas + bongó martillo; en el montuno (sección B) el bongosero pasa a la campana.

En la sección `B`:

```
cowbell    x-oo x-oo x-oo x-oo
bongoHigh  ---- ---- ---- ----
bongoLow   ---- ---- ---- ----
```

**Bajo**

```
tumbao_anticipado  ~~~5 ~~N~ ~~~5 ~~N~
tumbao_simple      R~~5 ~~R~ R~~5 ~~R~
```

- `tumbao_anticipado`: Tumbao: nada en el 1 (se liga la anticipación), quinta en el '&' del 2, raíz del PRÓXIMO acorde en el 4 ligada.
- `tumbao_simple`: Para tranqui / principiantes.

**Armonía** — modos: major, minor · extensiones: 7, 6, 9, b9 en dominantes menores · ritmo armónico: 1 acorde por compás de 4/4 en el montuno

- `I – IV – V7 – IV` — montuno clásico
- `ii7 – V7 – Imaj7` — estrofa
- `i – iv – V7 – i` — menor
- `I – V7 (vamp)` — coro
- El montuno es un loop de 2 compases alineado a la clave.

**Comping**

```
tres   -x-x x-x- x-xx -x-x
nylon  x-xx x-xx x-xx x-xx
```

- `tres`: Guajeo de tres en corcheas, a contratiempo y alineado a la clave.
- `nylon`: Guitarra rítmica.

**Melodía** — rango 1.5 octavas · lead: `trumpet`, `brass`, `flute`, `sax`, `piano` · adornos: frases que respetan la clave, contestación de coros (metales), shakes de trompeta. Pregón/coro: frase corta respondida; los metales tocan moñas en el montuno.

```
célula 1  --x- x--- x--x --x-
célula 2  x~~x ~~x~ ---- x-x-
```

**Instrumentación** — comp: tres, nylon, piano · lead: trumpet, tres, flute · bajo: upright · percusión sampleada: claves, maracas, bongoHigh, bongoLow, cowbell · percusión sintetizada: campana.

**Forma** (88 compases del motor ≈ 4.29 min a 82): intro 4 → A 8 → A 8 → B 8 → solo 8 → break 2 → B 8 → A 8 → A 8 → B 8 → solo 8 → B 8 → outro 2.

**Vibes**

- **tranqui** (76): Son lento/bolero-son: tres y trompeta con sordina. (apaga `cowbell`)
- **arriba** (94): Montuno con campana, trompeta abierta.
- **de noche** (78): Guitarra y tres con reverb, contrabajo. (apaga `maracas`; suma `pad`)

**Pedidos que lo activan** — es: son, son cubano, trova, septeto, buena vista · en: cuban son, son cubano · pt: son cubano · artistas (sólo como palabra clave): Buena Vista Social Club, Compay Segundo, Ibrahim Ferrer, Septeto Nacional, Arsenio Rodríguez, Trío Matamoros. **Fallback:** `salsa`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Instrumentación y clave por fuentes de son/salsa; guajeo de tres es plantilla.

**Fuentes:** [Wikipedia — Son cubano](https://en.wikipedia.org/wiki/Son_cubano) · [Wikipedia — Clave (rhythm)](https://en.wikipedia.org/wiki/Clave_(rhythm)) · [Wikipedia — Tumbao](https://en.wikipedia.org/wiki/Tumbao)

**El motor necesita:** comp tres (synth); engineBeat half.

---

### Bolero
<a id="bolero"></a>

`bolero` · Cuba / México / Caribe · familia `afrocubano` · confianza **media** · playa 5/5

Canción romántica lenta en 4/4: bongó en martillo, maracas, clave 2-3 suave, bajo de habanera y requinto arpegiado.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 64-88, punto dulce **72** · real: ♩ = 65-90.
- **Feel:** straight — Recto, con rubato en la melodía.

**Percusión** (definitorios: `bongoHigh`, `maracas`)

```
bongoHigh  x-o- o-o- x-o- o---
bongoLow   ---- ---- ---- o---
maracas    o-o- o-o- o-o- o-o-
claves     ---- x--- x--- ---- | x--- --x- ---- x---
conga      .--- ---- .--- o-o-
```

Martillo de bongó en corcheas (hembra abierta en el 4). Clave 2-3 muy suave o ausente.

**Bajo**

```
bolero            R~~~ ~~5~ 5~~~ ~~~~
bolero_caminante  R~~~ ~~5~ 5~~~ 3~~~
```

- `bolero`: Ritmo de bolero/habanera: negra con punto, corchea, blanca.
- `bolero_caminante`: Con paso.

**Armonía** — modos: major, minor · extensiones: maj7, 6, 9, 7b9, dim7, 13 · ritmo armónico: 1-2 acordes por compás

- `Imaj7 – vi7 – ii7 – V7` — clásica
- `I – I7 – IV – iv6 – I` — romántica
- `i – iv – V7b9 – i` — menor
- `Imaj7 – #idim7 – ii7 – V7` — cromática
- Muy rica: disminuidos de paso, dominantes secundarias.

**Comping**

```
requinto  xxxx xxxx xxxx xxxx
nylon     X~~~ ~~x~ x~~~ x~~~
piano     X~~~ ~~x~ x~~~ x~~~
```

- `requinto`: Requinto: arpegios en semicorcheas (adornos entre frases).
- `nylon`: Guitarra rítmica en ritmo de bolero.
- `piano`: Piano.

**Melodía** — rango 1.5 octavas · lead: `sax`, `trumpet`, `clarinet`, `requinto`, `vibes` · adornos: rubato, portamento, tresillos de negra. Melodía larga y expresiva; tresillos de negra sobre el 4/4.

```
célula 1  x~~~ x~x~ x~~~ ~~~~
célula 2  --x- x-x- x~~~ ~~~~
```

**Instrumentación** — comp: requinto, nylon, piano · lead: sax, trumpet, clarinet, vibes · bajo: upright · color: strings · percusión sampleada: bongoHigh, bongoLow, maracas, claves, conga.

**Forma** (88 compases del motor ≈ 4.89 min a 72): intro 4 → A 16 → B 8 → A 8 → solo 16 → B 8 → A 8 → A 16 → outro 4.

**Vibes**

- **tranqui** (68): Trío: requinto, guitarra, maracas; sin conga. (apaga `conga`, `claves`)
- **arriba** (86): Bolero-son: conga, piano, trompeta. (suma `piano`)
- **de noche** (66): Sax tenor, cuerdas, piano con dims. (apaga `claves`; suma `strings`)

**Pedidos que lo activan** — es: bolero, boleros, romántico, trío · en: bolero, latin ballad · pt: bolero · artistas (sólo como palabra clave): Los Panchos, Lucho Gatica, Armando Manzanero, Luis Miguel (boleros), Olga Guillot, Benny Moré. **Fallback:** `son_cubano`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Martillo verificado (Soundbrenner/bachata hereda del bolero). Resto por práctica común.

**Fuentes:** [Wikipedia — Bolero](https://en.wikipedia.org/wiki/Bolero) · [Soundbrenner — Bachata rhythm (derecho / majao)](https://www.soundbrenner.com/blogs/articles/bachata-rhythm) · [Wikipedia — Clave (rhythm)](https://en.wikipedia.org/wiki/Clave_(rhythm))

**El motor necesita:** comp requinto.

---

### Cha-cha-chá
<a id="cha-cha-cha"></a>

`cha_cha_cha` · La Habana, Cuba · familia `afrocubano` · confianza **media** · playa 4/5

Del danzón-mambo de Jorrín: güiro y cencerro en negras, conga con el 'cha-cha' en 4 y 4&, flauta y violines de charanga.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 100-110, punto dulce **106** · real: ♩ = 110-128 (el motor topa en 110).
- **Feel:** straight — Recto, elegante.

**Percusión** (definitorios: `guiroLong`, `cowbell`, `conga`)

```
guiroLong   x--- ---- x--- ----
guiroShort  ---- o-o- ---- o-o-
cowbell     x--- x--- x--- x---
conga       .--- ---- .--- o-o-
congaSlap   ---- x--- ---- ----
claves      ---- x--- x--- ---- | x--- --x- ---- x---
```

Güiro: largo en 1 y 3, cortos en 2-&. Cencerro en negras. Conga: talón, slap en 2, abiertos en 4-& (el 'cha-cha').

**Bajo**

```
chachacha  R~~~ ~~~~ 5~~~ R~5~
```

- `chachacha`: 1 y 3 + 'cha-cha' en 4 y 4&.

**Armonía** — modos: major, minor · extensiones: 6, 7, 9 · ritmo armónico: 1 acorde por compás

- `I – V7` — vamp
- `ii7 – V7 – I6` — estrofa
- `I – vi7 – ii7 – V7` — turnaround
- Simple y diatónica.

**Comping**

```
piano    X~-- x~-- X~-- x-x-
strings  ---- ---- x-x- x~~~
```

- `piano`: Piano en negras con el cha-cha final.
- `strings`: Violines de charanga en el 'cha-cha-chá'.

**Melodía** — rango 1.5 octavas · lead: `flute`, `strings`, `vibes`, `piano` · adornos: flauta de charanga con adornos, unísonos de violines. Melodías claras con el énfasis en el primer tiempo (Jorrín).

```
célula 1  x~~- x~~- x-x- x~~~
célula 2  --x- x-x- x~~~ ----
```

**Instrumentación** — comp: piano, strings · lead: flute, vibes, violin · bajo: upright · color: vibes · percusión sampleada: guiroLong, guiroShort, cowbell, conga, congaSlap, claves.

**Forma** (120 compases del motor ≈ 4.53 min a 106): intro 4 → A 16 → B 16 → A 16 → solo 16 → B 16 → A 16 → A 16 → outro 4.

**Vibes**

- **tranqui** (100): Vibráfono de lead, cencerro bajito. (apaga `claves`; suma `vibes`)
- **arriba** (110): Charanga completa con violines y flauta. (suma `strings`)
- **de noche** (102): Lounge: Rhodes, flauta grave, pad. (apaga `cowbell`; suma `rhodes`)

**Pedidos que lo activan** — es: cha cha chá, chachachá, cha cha, charanga · en: cha cha, cha-cha-cha · pt: chá-chá-chá · artistas (sólo como palabra clave): Enrique Jorrín, Orquesta Aragón, Orquesta América, Tito Puente (cha-chas). **Fallback:** `bolero`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Origen y énfasis en el 1 verificados (Wikipedia). Cencerro y conga por práctica común (no encontrados en fuente).

**Fuentes:** [Wikipedia — Cha-cha-cha (dance / music)](https://en.wikipedia.org/wiki/Cha-cha-cha_(dance)) · [Wikipedia — Enrique Jorrín](https://en.wikipedia.org/wiki/Enrique_Jorr%C3%ADn) · [MasterClass — How to play cha-cha-chá rhythms on drums](https://www.masterclass.com/articles/how-to-play-cha-cha-cha-rhythms-on-a-drum) · [Jazz Education Network — Latin percussion applications in the jazz band](https://jazzednet.org/resources/latin-percussion-applications-in-the-jazz-band/)

---

### Merengue
<a id="merengue"></a>

`merengue` · República Dominicana · familia `dominicano` · confianza **media** · playa 2/5

2/4 frenético: tambora con su redoble que cae en el 1, güira continua, conga, bajo anticipado, saxos y piano en guajeo. Para la playa: pambiche (más lento).

- **Compás:** 2/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra · 16 pasos = 2 compases de 2/4.
- **Tempo motor:** 100-110, punto dulce **106** · real: pambiche ♩ 100-115; merengue ♩ 120-160 (= double_time).
- **Feel:** straight — Recto y empujado.

**Percusión** (definitorios: `tamboraHead`, `guira`)

```
tamboraRim   x-.x .... x-.x ....
tamboraHead  ---- x-xo ---- x-xo
guira        x.oo x.oo x.oo x.oo
conga        --o- --o- --o- --o-
congaSlap    ---- x--- ---- x---
kick         x--- x--- x--- x---
```

Tambora (derecho): palo en el aro en el 1, redoble con la mano y el palo en el 2 que empuja al 1 siguiente (plantilla). Güira: largo en el tiempo + 'y-a' (galope). Con orquesta, la conga lleva el ritmo y la tambora acompaña.

**Bajo**

```
merengue             R~~- 5~-- R~~- 5~-a
merengue_anticipado  R~~5 ~~R~ 5~~R ~~N~
```

- `merengue`: Raíz-quinta por tiempo con aproximación.
- `merengue_anticipado`: Con anticipación.

**Armonía** — modos: major, minor · extensiones: 7, 6 · ritmo armónico: 1 acorde cada 1-2 compases de 2/4

- `I – V7` — vamp
- `I – IV – V7 – I` — estrofa
- `i – iv – V7 – i` — menor
- Muy diatónica.

**Comping**

```
piano      --x- --x- --x- --x-
accordion  x-xx x-xx x-xx x-xx
```

- `piano`: Guajeo de piano en contratiempos.
- `accordion`: Perico ripiao (típico).

**Melodía** — rango 1.5 octavas · lead: `sax`, `accordion`, `trumpet` · adornos: jaleo de saxos (riffs en terceras), notas repetidas. El 'jaleo' de saxos en terceras es el sello de la sección final.

```
célula 1  x-x- x-x- x~~~ x-x-
célula 2  xxx- x-x- x~~~ ----
```

**Instrumentación** — comp: piano, accordion · lead: sax, accordion, brass · bajo: punch · percusión sampleada: conga, congaSlap · percusión sintetizada: tamboraRim, tamboraHead, guira.

**Forma** (116 compases del motor ≈ 4.38 min a 106): intro 8 → A 16 → B 16 → solo 16 → break 4 → B 16 → A 16 → A 16 → outro 8.

**Vibes**

- **tranqui** (100): Pambiche: tambora suave, acordeón típico, menos saxos. (apaga `kick`)
- **arriba** (110): Orquesta: jaleo de saxos, double_time en el solo. (suma `brass`)
- **de noche** (102): Menor, piano y sax con reverb. (apaga `congaSlap`; suma `pad`)

**Pedidos que lo activan** — es: merengue, merengue dominicano, perico ripiao, pambiche, merengue típico · en: merengue · pt: merengue · artistas (sólo como palabra clave): Juan Luis Guerra, Wilfrido Vargas, Johnny Ventura, Los Hermanos Rosario, Elvis Crespo, Fernando Villalona. **Fallback:** `cumbia_argentina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Roles de tambora/güira/conga verificados (Wikipedia Merengue, Tambora, Güira, Soundbrenner). Grilla exacta de tambora = plantilla a verificar con grabaciones.

**Fuentes:** [Wikipedia — Merengue music](https://en.wikipedia.org/wiki/Merengue_music) · [Wikipedia — Tambora (Dominican drum)](https://en.wikipedia.org/wiki/Tambora_(Dominican_drum)) · [Wikipedia — Güira](https://en.wikipedia.org/wiki/G%C3%BCira) · [Soundbrenner — Merengue rhythm](https://www.soundbrenner.com/blogs/articles/merengue-rhythm)

**El motor necesita:** lanes tambora/guira.

---

### Bachata
<a id="bachata"></a>

`bachata` · República Dominicana · familia `dominicano` · confianza **media** · playa 4/5

Bolero-guitarra dominicano: requinto arpegiado, guitarra rítmica, bajo sincopado, bongó en derecho (majao en el coro) y güira en semicorcheas.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 100-110, punto dulce **104** · real: ♩ = 120-140 (bachata romántica lenta ~110).
- **Feel:** straight — Recto.

**Percusión** (definitorios: `bongoHigh`, `guira`)

```
bongoHigh  x-o- o-o- x-o- o---
bongoLow   ---- ---- ---- o---
guira      xo.o xo.o xo.o xo.o
```

Derecho: martillo constante. Majao (coros): golpes más abiertos y empujados. En la parte 'merengue' de la bachata el bongosero pasa a tambora.

En la sección `B`:

```
bongoHigh  x-o- x-o- x-o- x-o-
bongoLow   --o- --o- --o- --o-
```

**Bajo**

```
bachata      R~~~ ~~5~ R~~~ ~~5~
bachata_mov  R~~- 5~-R R~~- 3~-a
```

- `bachata`: Sincopado en tresillo (1, 2&, 3, 4&).
- `bachata_mov`: Con más movimiento.

**Armonía** — modos: minor, major · extensiones: add9, m7, 7 · ritmo armónico: 1 acorde por compás

- `i – iv – V7 – i` — clásica
- `I – IV – V7 – IV` — mayor
- `i – VII – VI – V7` — andaluza
- Loops de 4 compases.

**Comping**

```
requinto  xxxx xxxx xxxx xxxx
nylon     x-x- x-x- x-x- x-x-
```

- `requinto`: Requinto: arpegios en 16avos con chorus.
- `nylon`: Guitarra rítmica en corcheas apagadas.

**Melodía** — rango 1.5 octavas · lead: `requinto`, `sax`, `flute` · adornos: terceras de requinto, bends cortos, arpegios descendentes. El requinto es protagonista entre frases.

```
célula 1  x-x- x-x- x~~~ ----
célula 2  --x- x-x- x~~- x-x-
```

**Instrumentación** — comp: requinto, nylon · lead: requinto, sax · bajo: round, punch · color: pad · percusión sampleada: bongoHigh, bongoLow · percusión sintetizada: guira.

**Forma** (112 compases del motor ≈ 4.31 min a 104): intro 8 → A 16 → B 8 → A 16 → B 8 → solo 16 → B 8 → A 16 → B 8 → outro 8.

**Vibes**

- **tranqui** (100): Bachata romántica: requinto suave, güira bajita. (suma `pad`)
- **arriba** (110): Majao en todo el coro, bajo con movimiento.
- **de noche** (102): Sensual: menos percusión, pad, reverb larga. (apaga `guira`; suma `pad`)

**Pedidos que lo activan** — es: bachata, bachatita, bachata romántica · en: bachata · pt: bachata · artistas (sólo como palabra clave): Juan Luis Guerra, Aventura, Romeo Santos, Prince Royce, Antony Santos, Frank Reyes. **Fallback:** `bolero`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Formación de 5, martillo/derecho/majao y güira verificados (Wikipedia, Soundbrenner).

**Fuentes:** [Wikipedia — Bachata (music)](https://en.wikipedia.org/wiki/Bachata_(music)) · [Soundbrenner — Bachata rhythm (derecho / majao)](https://www.soundbrenner.com/blogs/articles/bachata-rhythm) · [Wikipedia — Güira](https://en.wikipedia.org/wiki/G%C3%BCira)

**El motor necesita:** comp requinto; lane guira; percusión por sección.

---

### Reggaetón / dembow (versión limpia)
<a id="reggaeton"></a>

`reggaeton` · Puerto Rico / Panamá / Rep. Dominicana · familia `urbano` · confianza **alta** · playa 2/5

El 'boom-ch-boom-chick': bombo en negras y snare en 3+3+2 (dembow, derivado del tresillo). En la radio, instrumental, suave y sin letras.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 86-100, punto dulce **92** · real: ♩ = 88-100 (dembow dominicano 110-125).
- **Feel:** straight — Cuantizado.

**Percusión** (definitorios: `kick808`, `snareClap`)

```
kick808      x--- x--- x--- x---
snareClap    ---x --x- ---x --x-
hat          o-o- o-o- o-o- o-o-
timbaleHigh  ---- ---- ---- ----
```

Dembow: bombo en los 4 tiempos, snare en la 'a' del 1, '&' del 2, 'a' del 3, '&' del 4 (3+3+2 por medio compás).

Fill (último compás de sección):

```
timbaleHigh  ---- ---- x-x- xxxx
```

**Bajo**

```
dembow_808    R~~~ ~~R~ R~~~ ~~R~
dembow_largo  R~~~ ~~~~ 5~~~ ~~~~
```

- `dembow_808`: 808 siguiendo el 3-3-2.
- `dembow_largo`: Sub sostenido.

**Armonía** — modos: minor · extensiones: m7, add9 · ritmo armónico: 1 acorde por compás

- `i – VI – III – VII` — loop
- `i – iv – VII – III` — loop
- `vi – IV – I – V` — pop
- Loops de 4.

**Comping**

```
pad    X~~~ ~~~~ ~~~~ ~~~~
piano  X~~~ ~~x~ ~~~~ x~~~
```

- `pad`: Pad.
- `piano`: Piano/marimba en tresillo.

**Melodía** — rango 1 octava · lead: `marimba`, `pluck`, `flute`, `kalimba` · adornos: notas repetidas, slides. Hooks cortos de 2 compases (originales).

```
célula 1  --x- x-x~ --x- x~~~
célula 2  x~~x ~~x~ x-x- x~~~
```

**Instrumentación** — comp: pad, piano, marimba · lead: marimba, pluck, flute · bajo: sub808 · color: nylon · percusión sampleada: hat · percusión sintetizada: kick808, snareClap, timbaleHigh.

**Forma** (100 compases del motor ≈ 4.35 min a 92): intro 8 → A 16 → B 8 → break 4 → A 16 → B 8 → A 16 → A 16 → outro 8.

**Vibes**

- **tranqui** (88): 'Reggaetón lento/romántico': snare suave, nylon y pad. (apaga `timbaleHigh`; suma `nylon`)
- **arriba** (98): Completo con timbal en fills.
- **de noche** (90): Filtrado, delay, sub largo. (apaga `hat`; suma `pad`)

**Pedidos que lo activan** — es: reggaetón, regueton, perreo (limpio), dembow, urbano · en: reggaeton, dembow, latin urban · pt: reggaeton · artistas (sólo como palabra clave): Daddy Yankee, Bad Bunny, J Balvin, Karol G, Don Omar, Rauw Alejandro. **Fallback:** `cumbia_pop`.

**Licencia:** Ritmos y géneros no son protegibles en general, pero el dembow está en litigio en EE.UU. (Steely & Clevie / 'Fish Market' vs. artistas de reggaetón): no reproducir el loop 'Fish Market'/'Dem Bow' original ni sus samples; usar el patrón genérico 3+3+2 con sonidos propios y nunca melodías ni letras conocidas.

**Confianza alta:** Dembow verificado (Wikipedia, Berklee, RBMA, Bandcamp). Nota legal: hay un litigio en EE.UU. sobre el riddim 'Fish Market' (ver licensing).

**Fuentes:** [Wikipedia — Dembow beat](https://en.wikipedia.org/wiki/Dembow_beat) · [Berklee — Dembow Explained](https://www.berklee.edu/node/2559651) · [Red Bull Music Academy Daily — Dembow: A Loop History (2013)](https://daily.redbullmusicacademy.com/2013/07/dembow-a-loop-history) · [Bandcamp Daily — Migration of a Groove: the Dembow Rhythm (2022)](https://daily.bandcamp.com/lists/dembow-rhythm-list) · [UBC Allard IP Law — A whole reggae-ton of trouble: the lawsuit that challenges a genre (2023)](https://iplaw.allard.ubc.ca/2023/12/03/a-whole-reggae-ton-of-trouble-the-lawsuit-that-challenges-a-genre) · [Bangor University — Can a rhythm be owned? What a reggaeton lawsuit reveals (feb. 2026)](https://www.bangor.ac.uk/news/2026-02-20-can-a-rhythm-be-owned-what-a-reggaeton-lawsuit-reveals-about-how-copyright)

**El motor necesita:** lanes kick808/snareClap; bass sub808.

---

### Cumbia colombiana
<a id="cumbia-colombiana"></a>

`cumbia_colombiana` · Costa Caribe de Colombia · familia `cumbia` · confianza **media** · playa 4/5

La cumbia madre: tambor alegre que improvisa, llamador en contratiempo, tambora y maracón; gaita o clarinete al frente. Lenta y cadenciosa.

- **Compás:** 2/4 (cortado) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 80-100, punto dulce **88** · real: ♩ = 80-100.
- **Feel:** straight — Recto, 'arrastrado'.

**Percusión** (definitorios: `congaSlap`, `shakerDown`)

```
congaSlap    --x- --x- --x- --x-
conga        x.o. xo.o x.o. xo.o
tamboraHead  x--- ---- x--- ----
tamboraRim   ---- x-x- ---- x-x-
shakerDown   x.oo x.oo x.oo x.oo
guiroLong    ---- ---- ---- ----
guiroShort   ---- ---- ---- ----
```

Llamador (aquí congaSlap) en cada contratiempo, alegre (conga) improvisando, tambora en el 1 + aro, maracón/guache con el galope.

**Bajo**

```
cumbia_col  R~~~ --5- R~~~ --5-
```

- `cumbia_col`: Orquesta: raíz y quinta anticipada.

**Armonía** — modos: major, minor · extensiones: tríadas, V7 · ritmo armónico: lento, 2-4 compases por acorde

- `I – V7` — vamp
- `i – V7` — menor
- `I – IV – V7` — orquesta
- Casi tónica-dominante.

**Comping**

```
piano  --x- --x- --x- --x-
```

- `piano`: Orquesta (Lucho Bermúdez): piano/guitarra en contratiempo.

**Melodía** — rango 1 octava (gaita) / 2 octavas (clarinete) · lead: `flute`, `clarinet`, `accordion` · adornos: trinos de gaita, notas largas con vibrato de soplo. Gaita hembra: frases modales cortas; clarinete en orquesta.

```
célula 1  x~x~ x~x~ x~~~ ----
célula 2  xxx- x-x- x~~~ x~~~
```

**Instrumentación** — comp: piano, nylon · lead: flute, clarinet · bajo: upright, punch · color: brass · percusión sampleada: conga, congaSlap, shakerDown · percusión sintetizada: tamboraHead, tamboraRim.

**Forma** (96 compases del motor ≈ 4.36 min a 88): intro 8 → A 16 → B 16 → A 16 → solo 16 → B 16 → outro 8.

**Vibes**

- **tranqui** (82): Gaita + tambores suaves, sin bajo. (apaga `tamboraRim`)
- **arriba** (98): Orquesta: metales, clarinete, piano. (suma `brass`)
- **de noche** (84): Flauta grave con delay, alegre sólo en solos. (apaga `conga`; suma `pad`)

**Pedidos que lo activan** — es: cumbia colombiana, cumbia de colombia, cumbia tradicional, gaita, cumbiamba · en: colombian cumbia, cumbia · pt: cúmbia colombiana · artistas (sólo como palabra clave): Lucho Bermúdez, Pacho Galán, Totó la Momposina, Los Gaiteros de San Jacinto, Andrés Landero. **Fallback:** `cumbia_argentina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Roles de tambores por fuentes generales; grilla del alegre es improvisación tipo.

**Fuentes:** [Wikipedia — Cumbia (Colombia)](https://en.wikipedia.org/wiki/Cumbia) · [Music Will / Jamzone — Cumbia lesson (güiro 'and-a', bombo en negras)](https://jamzone.musicwill.org/wp-content/uploads/2021/04/Cumbia-Print-Lessons-2.pdf)

**El motor necesita:** lanes tambora.

---

### Vallenato
<a id="vallenato"></a>

`vallenato` · Valledupar y Caribe colombiano · familia `vallenato` · confianza **media** · playa 3/5

Acordeón diatónico, caja vallenata y guacharaca. Cuatro aires: son y paseo (2/4), merengue y puya (6/8). Preset base = paseo.

- **Compás:** 2/4 (paseo/son); 6/8 (merengue/puya) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 86-110, punto dulce **96** · real: paseo ♩ 85-115; son más lento; puya muy rápida.
- **Feel:** straight — Recto; no reducir los aires a BPM: cambia la subdivisión.

**Percusión** (definitorios: `cajaVallenata`, `guacharacaLong`)

```
cajaVallenata    x--o x-o- x--o x-o-
guacharacaLong   x--- x--- x--- x---
guacharacaShort  --oo --oo --oo --oo
```

Caja: golpes y frotados de mano marcando el pulso; guacharaca: raspado largo-corto-corto que no para.

**Bajo**

```
paseo  R~~- 5~-- R~~- 5~a-
```

- `paseo`: Bajo eléctrico raíz-quinta con aproximación.

**Armonía** — modos: major, minor · extensiones: tríadas, V7 · ritmo armónico: 1 acorde cada 1-2 compases

- `I – IV – V7 – I` — paseo
- `i – iv – V7 – i` — son (más triste)
- `I – V7` — puya
- Limitada por el acordeón diatónico (tonalidades del instrumento).

**Comping**

```
nylon      --x- --x- --x- --x-
accordion  x-x- x-x- x-x- x-x-
```

- `nylon`: Guitarra/bajo; el acordeón hace todo lo armónico.
- `accordion`: Bajos del acordeón.

**Melodía** — rango 2 octavas · lead: `accordion` · adornos: trinos y 'pitos' de acordeón, terceras, adornos de fuelle. El acordeonero adorna sin parar entre versos.

```
célula 1  xxxx x-x- x~~~ x-x-
célula 2  x-xx x-x- x~~~ ~~~~
```

**Instrumentación** — comp: accordion, nylon · lead: accordion · bajo: punch, upright · percusión sintetizada: cajaVallenata, guacharacaLong, guacharacaShort.

**Forma** (104 compases del motor ≈ 4.33 min a 96): intro 8 → A 16 → B 16 → solo 8 → A 16 → B 16 → A 16 → outro 8.

**Vibes**

- **tranqui** (88): Son vallenato: más lento, acordeón grave.
- **arriba** (106): Paseo rápido, adornos de acordeón, caja más activa.
- **de noche** (90): Menor (son), acordeón con delay. (apaga `guacharacaShort`; suma `pad`)

**Pedidos que lo activan** — es: vallenato, paseo vallenato, acordeón colombiano, son vallenato, puya · en: vallenato · pt: vallenato · artistas (sólo como palabra clave): Carlos Vives, Diomedes Díaz, Binomio de Oro, Silvestre Dangond, Jorge Celedón, Alejo Durán. **Fallback:** `cumbia_santafesina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Aires y métrica verificados (Wikipedia, UIS 2015). Grilla de caja aproximada; para merengue/puya hace falta preset ternario.

**Fuentes:** [Wikipedia — Vallenato](https://en.wikipedia.org/wiki/Vallenato) · [Wikipedia — Caja vallenata](https://en.wikipedia.org/wiki/Caja_vallenata) · [UIS (2015) — Tesis sobre los cuatro aires vallenatos con caja y guacharaca](https://noesis.uis.edu.co/items/48c24f31-b14c-49cf-887e-f32ec371f850/full)

**El motor necesita:** lanes caja/guacharaca.

---

### Champeta
<a id="champeta"></a>

`champeta` · Cartagena y Palenque, Colombia · familia `afrocaribe` · confianza **media** · playa 3/5

Soukous y highlife reinterpretados en el Caribe colombiano: guitarras en trance de semicorcheas, bajo que mueve la cadera y la cultura del picó.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 96-110, punto dulce **104** · real: ♩ = 100-120.
- **Feel:** straight — Recto, rodante.

**Percusión** (definitorios: `hat`, `snare`)

```
kick   x--- x--- x--- x---
snare  ---- x--x ---- x---
hat    oxo. oxo. oxo. oxo.
conga  --o- o--- o-o- o---
```

Batería programada con hats rodantes y snare con contratiempo; congas.

**Bajo**

```
champeta  R~-R ~-5~ R~-R ~-8~
```

- `champeta`: Bajo saltarín en 3-3-2.

**Armonía** — modos: major · extensiones: tríadas, add9 · ritmo armónico: 1 acorde por compás

- `I – IV – V – IV` — loop soukous
- `I – V – IV – V` — loop
- Loops mayores brillantes.

**Comping**

```
electricGuitar  xxxx xxxx xxxx xxxx
nylon           --x- --x- --x- --x-
```

- `electricGuitar`: Guitarra soukous: arpegio en 16avos en registro agudo.
- `nylon`: Rítmica.

**Melodía** — rango 2 octavas · lead: `electricGuitar`, `marimba`, `pluck` · adornos: terceras paralelas de guitarra, hammer-ons. Melodías de guitarra entrelazadas (sebene).

```
célula 1  x-xx -x-x x-xx -x-x
célula 2  xxxx x-x- x~~~ ----
```

**Instrumentación** — comp: electricGuitar, nylon · lead: electricGuitar, marimba · bajo: punch, synth · color: pad · percusión sampleada: snare, hat, conga.

**Forma** (116 compases del motor ≈ 4.46 min a 104): intro 8 → A 16 → B 16 → break 4 → solo 16 → B 16 → A 16 → B 16 → outro 8.

**Vibes**

- **tranqui** (98): Guitarras limpias, sin snare, marimba. (apaga `snare`; suma `marimba`)
- **arriba** (110): Sebene completo.
- **de noche** (100): Delay en guitarras, bajo más largo. (apaga `hat`; suma `pad`)

**Pedidos que lo activan** — es: champeta, champeta criolla, picó, terapia · en: champeta, afro-colombian · pt: champeta · artistas (sólo como palabra clave): Charles King, Mr. Black, Louis Towers, Elio Boom, Kevin Flórez. **Fallback:** `cumbia_pop`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Historia/influencias verificadas (Wikipedia, Bandcamp, WMC). Grillas = convención de producción.

**Fuentes:** [Wikipedia — Champeta](https://en.wikipedia.org/wiki/Champeta) · [Bandcamp Daily — Guide to Palenque Records (champeta)](https://daily.bandcamp.com/lists/palaneque-records-label-guide) · [World Music Central — Champeta criolla](https://worldmusiccentral.org/champeta-criolla/)

**El motor necesita:** comp electricGuitar.

---

### Huayno
<a id="huayno"></a>

`huayno` · Andes de Perú, Bolivia y NOA argentino · familia `andino` · confianza **baja** · playa 3/5

Danza andina en 2/4 con la célula larga-corta-corta, pentatónica, charango, quena y arpa; nostalgia y fiesta a la vez, con 'fuga' final más rápida.

- **Compás:** 2/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra · 16 pasos = 2 compases de 2/4.
- **Tempo motor:** 90-110, punto dulce **100** · real: ♩ = 100-140.
- **Feel:** straight — La célula corchea + dos semicorcheas es el pulso.

**Percusión** (definitorios: `bomboParche`)

```
bomboParche  x--- x-x- x--- x-x-
bomboAro     ---- ---- ---- ----
shakerDown   x.xx x.xx x.xx x.xx
```

Bombo (wankara) en 1 y 2 con la célula; maracas o chajchas.

**Bajo**

```
huayno  R-55 R-55 R-55 R-55
```

- `huayno`: Célula larga-corta-corta en el bajo.

**Armonía** — modos: minor_pentatonic, minor, major · extensiones: tríadas · ritmo armónico: 1 acorde por compás de 2/4

- `i – III – VII – i` — bimodal típica
- `i – iv – V7 – i` — criolla
- `III – VII – i` — cadencia
- Oscila entre el menor y su relativo mayor.

**Comping**

```
charango  X-xx X-xx X-xx X-xx
harp      b-xx b-xx b-xx b-xx
```

- `charango`: Rasgueo de charango con la célula.
- `harp`: Arpa andina: bajo + acorde.

**Melodía** — rango 1.5 octavas pentatónica · lead: `flute`, `charango`, `violin`, `harp` · adornos: trinos de quena, terminaciones repetidas (doble final de frase), fuga a mayor tempo. Frases pentatónicas repetidas dos veces; cierra con la 'fuga'.

```
célula 1  x-xx x-xx x~~~ x-xx
célula 2  x-xx x~~~ x-xx x~~~
```

**Instrumentación** — comp: charango, harp, nylon · lead: flute, charango, violin · bajo: upright · percusión sampleada: shakerDown · percusión sintetizada: bomboParche.

**Forma** (108 compases del motor ≈ 4.32 min a 100): intro 8 → A 16 → A 16 → B 16 → solo 16 → C 16 → A 16 → outro 4.

**Vibes**

- **tranqui** (92): Quena y charango solos, bombo suave. (apaga `shakerDown`)
- **arriba** (108): Fuga (C) en double_time, violín. (suma `violin`)
- **de noche** (94): Arpa y quena con reverb de cerro. (apaga `bomboParche`; suma `pad`)

**Pedidos que lo activan** — es: huayno, huaino, andina, música andina, quena, charango · en: huayno, andean music · pt: huayno, música andina · artistas (sólo como palabra clave): Los Kjarkas, Max Castro, Dina Páucar, William Luna, Jaime Torres. **Fallback:** `chicha`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza baja:** Sólo fuentes débiles encontradas para la célula 2/4 larga-corta-corta (listados). Validar con un método de charango o etnomusicología (p. ej. Romero, 'Debating the Past').

**Fuentes:** [Wikipedia — Huayno](https://en.wikipedia.org/wiki/Huayno) · [Wikipedia — Peruvian cumbia](https://en.wikipedia.org/wiki/Peruvian_cumbia)

**El motor necesita:** comp charango (synth).

---

### Chicha / cumbia peruana
<a id="chicha"></a>

`chicha` · Amazonía y Lima, Perú · familia `cumbia` · confianza **alta** · playa 4/5 · hereda de `cumbia_argentina`

Cumbia psicodélica de los 60-70: guitarra eléctrica 'surf' con melodías de huayno, Farfisa, timbales y güiro.

- **Compás:** 2/4 (escrito también en 4/4) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 86-104, punto dulce **92** · real: ♩ = 88-108.
- **Feel:** straight — Recto. El güiro va levemente adelantado en la 'a' (empuja).

**Percusión** (definitorios: `guiroLong`, `guiroShort`)

```
kick          x--- ---- x--- ----
guiroLong     x--- x--- x--- x---
guiroShort    --oo --oo --oo --oo
timbaleHigh   ---x ---x ---x --x-
bongoHigh     --o- --o- --o- --o-
tumba         ---- --oo ---- --oo
cowbellMuted  ---- ---- ---- ----
congaSlap     ---- ---- ---- ----
```

Timbal en contratiempos y bongó: más 'garage' que la cumbia argentina.

**Bajo**

```
cumbia_basica     R~~~ --5- R~~~ --5-
cumbia_saltarina  R~~- 5~~- R~~- 5~a-
cumbia_octava     R~~~ --8- 5~~~ --3-
```

- `cumbia_basica`: Raíz en 1, quinta anticipada en '&' del 2 que se repite en 3 de la otra mitad: el clásico 'pum ... pum-pum'.
- `cumbia_saltarina`: Raíz-quinta en negras con aproximación cromática al final.
- `cumbia_octava`: Variante con octava y tercera para estribillos.

**Armonía** — modos: minor, minor_pentatonic, harmonic_minor · extensiones: tríadas, V7 · ritmo armónico: 1 acorde por compás

- `i – VII – VI – V7` — andaluza, la más típica
- `i – iv – V7 – i` — estrofa
- `i – III – VII – i` — huayno
- Menor, con la cadencia andaluza y giros de huayno; la melodía es pentatónica sobre armonía de cumbia.

**Comping**

```
electricGuitar  --x- --x- --x- --x-
farfisa         X~~~ ~~~~ X~~~ ~~~~
```

- `electricGuitar`: Rítmica con trémolo.
- `farfisa`: Farfisa sostenido.

**Melodía** — rango 2 octavas · lead: `surfGuitar`, `farfisa` · adornos: terceras paralelas de guitarra, vibrato de palanca, reverb de resorte. Dos guitarras en simultáneo (idea del huayno).

```
célula 1  x-xx x-xx x~~~ x-xx
célula 2  x~x- x-x- x~~~ ----
```

**Instrumentación** — comp: electricGuitar, farfisa · lead: surfGuitar, farfisa · bajo: punch · color: pad · percusión sampleada: guiroLong, guiroShort, bongoHigh, tumba · percusión sintetizada: timbaleHigh.

**Forma** (92 compases del motor ≈ 4.0 min a 92): intro 8 → A 16 → B 8 → A 16 → solo 16 → break 4 → A 16 → outro 8.

**Vibes**

- **tranqui** (88): Surf guitar con mucha reverb, sin timbal. (apaga `timbaleHigh`)
- **arriba** (102): Timbal, Farfisa al frente.
- **de noche** (90): Psicodelia: delay, trémolo, filtro. (apaga `bongoHigh`; suma `pad`)

**Pedidos que lo activan** — es: chicha, cumbia peruana, cumbia amazónica, cumbia psicodélica · en: chicha, peruvian cumbia, psychedelic cumbia · pt: chicha · artistas (sólo como palabra clave): Los Destellos, Juaneco y su Combo, Los Mirlos, Chacalón, Los Shapis, Los Hijos del Sol. **Fallback:** `cumbia_argentina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Rasgos verificados (Wikipedia Peruvian cumbia, MasterClass, NPR 2025).

**Fuentes:** [Wikipedia — Peruvian cumbia](https://en.wikipedia.org/wiki/Peruvian_cumbia) · [MasterClass — Chicha music guide](https://www.masterclass.com/articles/chicha-music-guide) · [NPR/JPR — Peru's chicha, the electric pulse of cumbia (2025)](https://www.ijpr.org/npr-news/2025-10-10/peru-chicha-the-electric-pulse-of-cumbia)

**El motor necesita:** lead surfGuitar/farfisa.

---

### Festejo
<a id="festejo"></a>

`festejo` · Costa de Perú (afroperuano) · familia `afroperuano` · confianza **baja** · playa 3/5

Fiesta afroperuana en 6/8-12/8 con cajón, quijada y cajita; síncopas que acentúan los contratiempos.

- **Compás:** 12/8 (o 6/8) · 12 pasos por compás del motor (8n), el bpm cuenta la negra con punto · 12 pasos = 1 compás de 12/8.
- **Tempo motor:** 96-110, punto dulce **104** · real: ♩. ≈ 100-125.
- **Feel:** ternary — Ternario con acentos desplazados.

**Percusión** (definitorios: `cajonBass`, `cajonSlap`)

```
cajonBass  x-- --- x-- x--
cajonSlap  --x x-x --x -xx
quijada    --- --- --- x--
cajita     x-- x-- x-- x--
```

Plantilla: bajo del cajón en el 1 y el 3 (corrido al 'y'), slaps acentuando contratiempos. Validar con un método de cajón (Thomann describe festejo en 6/8).

**Bajo**

```
festejo  R~~ -55 R~~ 5~~
```

- `festejo`: Sincopado.

**Armonía** — modos: major, minor · extensiones: tríadas, 7 · ritmo armónico: 1 acorde por compás de 12/8

- `I – IV – V7 – I` — base
- `i – V7` — menor
- Simple, festiva.

**Comping**

```
nylon  x-x x-x x-x x-x
```

- `nylon`: Guitarra criolla en 12/8 con bordones.

**Melodía** — rango 1.5 octavas · lead: `nylon`, `flute`, `trumpet` · adornos: llamada y respuesta, síncopas. Coros de pregunta-respuesta.

```
célula 1  x-x x-x x~~ x-x
célula 2  x~~ x~~ x-x x~~
```

**Instrumentación** — comp: nylon · lead: nylon, flute · bajo: upright · percusión sampleada: cajonBass, cajonSlap · percusión sintetizada: quijada, cajita.

**Forma** (120 compases del motor ≈ 4.62 min a 104): intro 4 → A 16 → B 16 → A 16 → solo 16 → B 16 → A 16 → B 16 → outro 4.

**Vibes**

- **tranqui** (98): Cajón con escobillas (más suave), guitarra sola. (apaga `quijada`, `cajita`)
- **arriba** (110): Quijada y cajita en los remates.
- **de noche** (100): Guitarra con reverb, flauta. (apaga `cajita`; suma `pad`)

**Pedidos que lo activan** — es: festejo, afroperuano, música negra peruana, cajón peruano · en: festejo, afro-peruvian · pt: festejo · artistas (sólo como palabra clave): Perú Negro, Eva Ayllón, Susana Baca, Nicomedes Santa Cruz, Arturo 'Zambo' Cavero. **Fallback:** `lando`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza baja:** Métrica y carácter verificados (Wikipedia, Thomann); grilla exacta del cajón no encontrada.

**Fuentes:** [Wikipedia — Afro-Peruvian music](https://en.wikipedia.org/wiki/Afro-Peruvian_music) · [Thomann Online Expert — Cajón: traditional and modern grooves (festejo, landó)](https://www.thomann.co.uk/onlineexpert_page_cajon_traditional_and_modern_grooves.html)

**El motor necesita:** grilla ternaria; lanes quijada/cajita.

---

### Landó
<a id="lando"></a>

`lando` · Costa de Perú (afroperuano) · familia `afroperuano` · confianza **media** · playa 5/5

El lado lento y profundo de lo afroperuano: cajón con flams antes del 2, del 4-y y del 6 en un compás de 6/4 (12/8), guitarra criolla y melodía melancólica.

- **Compás:** 6/4 o 12/8 · 12 pasos por compás del motor (8n), el bpm cuenta la negra con punto · 12 pasos = 1 compás de 6/4 (corcheas).
- **Tempo motor:** 60-74, punto dulce **64** · real: ♩. ≈ 55-75.
- **Feel:** ternary — Muy 'sentado'.

**Percusión** (definitorios: `cajonSlap`)

```
cajonBass  x-- --- x-- ---
cajonSlap  --o --- -o- -o-
quijada    --- --- --- -x-
```

Flams (o) justo antes del 2, del 4-y y del 6 (Thomann); bajos en el 1 y el 4.

**Bajo**

```
lando  R~~ ~~~ 5~~ ~~~
```

- `lando`: Largo, con el cajón.

**Armonía** — modos: minor, harmonic_minor · extensiones: m7, 7b9 · ritmo armónico: 1 acorde por compás

- `i – iv – V7 – i` — base
- `i – VII – VI – V7` — andaluza
- Menor.

**Comping**

```
nylon  b-x -x- b-x -x-
```

- `nylon`: Guitarra criolla arpegiada.

**Melodía** — rango 1.5 octavas · lead: `flute`, `clarinet`, `sax` · adornos: melismas, notas largas. Melodía lenta, casi vocal.

```
célula 1  x~~ ~x- x~~ ~x-
célula 2  --x -x~ ~~x ~~~
```

**Instrumentación** — comp: nylon, piano · lead: flute, clarinet, sax · bajo: upright · color: pad · percusión sampleada: cajonBass, cajonSlap · percusión sintetizada: quijada.

**Forma** (72 compases del motor ≈ 4.5 min a 64): intro 4 → A 8 → B 8 → A 8 → solo 8 → B 8 → A 8 → A 8 → B 8 → outro 4.

**Vibes**

- **tranqui** (62): Guitarra + cajón suave + flauta. (apaga `quijada`)
- **arriba** (72): Cajón pleno, quijada.
- **de noche** (60): Clarinete grave, pad, cajón casi susurrado. (apaga `quijada`; suma `pad`)

**Pedidos que lo activan** — es: landó, lando, afroperuano lento, música criolla · en: lando, afro-peruvian · pt: landó · artistas (sólo como palabra clave): Susana Baca, Chabuca Granda, Perú Negro, Eva Ayllón. **Fallback:** `festejo`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Flams en 2, 4-y, 6 verificados (Thomann; Wikipedia Landó). Compás 6/4 vs 6/8 discutido en fuentes.

**Fuentes:** [Wikipedia — Landó (music)](https://en.wikipedia.org/wiki/Land%C3%B3_(music)) · [Thomann Online Expert — Cajón: traditional and modern grooves (festejo, landó)](https://www.thomann.co.uk/onlineexpert_page_cajon_traditional_and_modern_grooves.html) · [Wikipedia — Afro-Peruvian music](https://en.wikipedia.org/wiki/Afro-Peruvian_music)

**El motor necesita:** grilla ternaria.

---

### Joropo llanero
<a id="joropo"></a>

`joropo` · Llanos de Venezuela y Colombia · familia `llanero` · confianza **media** · playa 3/5

Arpa, cuatro y maracas a toda velocidad en 3/4 contra 6/8: la sesquiáltera vive dentro del acompañamiento; bajo en el 2 y 3.

- **Compás:** 3/4 + 6/8 · 24 pasos por compás del motor (8n), el bpm cuenta la blanca con punto (un compás de 3/4 o 6/8) · 24 pasos = 4 compases de 3/4 (corcheas); el motor cuenta compases.
- **Tempo motor:** 84-104, punto dulce **92** · real: compás ≈ 85-105 por minuto (♩ ≈ 255-315).
- **Feel:** ternary — Acentos de sesquiáltera constantes en cuatro y bajo.

**Percusión** (definitorios: `maracas`)

```
maracas  xooxoo xooxoo xooxoo xooxoo
```

Maracas: corcheas continuas con acentos en 6/8 (1 y 4) mientras el bajo marca 3/4; el maraquero varía mucho (estilo oriental más libre).

**Bajo**

```
joropo  --R-5- --R-5- --R-5- --R-5-
```

- `joropo`: Bajo en el segundo y tercer tiempo del 3/4.

**Armonía** — modos: major, minor · extensiones: tríadas, V7 · ritmo armónico: ciclo fijo de 4-8 compases

- `I – IV – V7 – I` — seis por derecho (mayor)
- `i – iv – V7 – i` — pajarillo (menor)
- `I – V7` — corrío
- Cada golpe tiene su ciclo armónico.

**Comping**

```
cuatro  x-xmx- x-xmx- x-xmx- x-xmx-
```

- `cuatro`: Cuatro: rasgueo con 'apagado' (m) haciendo 6/8 dentro del 3/4.

**Melodía** — rango 3 octavas (arpa) · lead: `harp`, `flute`, `violin` · adornos: bordones del arpa, arpegios veloces, escalas en terceras. El arpa improvisa sobre el ciclo; bordones graves contra tiples agudos.

```
célula 1  xxxxxx xxxxxx xxxxxx xxxxxx
célula 2  x-xxx- x-xxx- x-xxx- x~~~~~
```

**Instrumentación** — comp: cuatro, harp · lead: harp, flute · bajo: upright · percusión sampleada: maracas.

**Forma** (104 compases del motor ≈ 4.52 min a 92): intro 4 → A 16 → solo 16 → A 16 → B 16 → solo 16 → A 16 → outro 4.

**Vibes**

- **tranqui** (86): Pasaje llanero (más lento, lírico): arpa sola + cuatro. (apaga `maracas`)
- **arriba** (102): Golpe recio con maracas a full.
- **de noche** (88): Arpa con reverb, bandola/flauta. (suma `pad`)

**Pedidos que lo activan** — es: joropo, llanera, música llanera, arpa llanera, pasaje llanero · en: joropo, venezuelan harp · pt: joropo · artistas (sólo como palabra clave): Simón Díaz, Reynaldo Armas, Cholo Valderrama, Grupo Cimarrón, Carlos Orozco. **Fallback:** `chamame`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Instrumentación, hemiola en el acompañamiento y bajo en 2-3 verificados (Wikipedia, Research Catalogue).

**Fuentes:** [Wikipedia — Joropo](https://en.wikipedia.org/wiki/Joropo) · [Research Catalogue — Joropo and experiments with the cuatro (sesquiáltera)](https://www.researchcatalogue.net/view/1835869/2098488)

**El motor necesita:** grilla ternaria de 24 pasos; engineBeat dotted_half; comp cuatro (synth).

---

### Son jarocho
<a id="son-jarocho"></a>

`son_jarocho` · Veracruz, México · familia `mexicano` · confianza **media** · playa 3/5

Jaranas rasgueando, requinto jarocho, arpa y el zapateado sobre la tarima del fandango; 6/8 con sesquiáltera.

- **Compás:** 6/8 + 3/4 · 24 pasos por compás del motor (8n), el bpm cuenta la blanca con punto (un compás de 3/4 o 6/8) · 24 pasos = 4 compases de 6/8.
- **Tempo motor:** 76-100, punto dulce **86** · real: compás ≈ 75-100 por minuto.
- **Feel:** ternary — Rasgueo continuo.

**Percusión** (definitorios: `tarima`)

```
tarima   x-x-x- x--x-- x-x-x- x--x--
quijada  ------ ------ ------ -----x
```

Zapateado: un compás en 3/4 y otro en 6/8 (sesquiáltera). Quijada para remates.

**Bajo**

```
leona  R--5-- R-5-8- R--5-- R-5-8-
```

- `leona`: Leona/guitarrón alternando 6/8 y 3/4.

**Armonía** — modos: major, minor · extensiones: tríadas, V7 · ritmo armónico: ciclo de 2-4 compases

- `I – IV – V7 – I` — ciclo de son
- `i – iv – V7` — menor
- `I – V7` — vamp
- Ciclos fijos sobre los que se versea.

**Comping**

```
jarana  x-xx-x x-xx-x x-xx-x x-xx-x
```

- `jarana`: Rasgueo de jarana (plantilla).

**Melodía** — rango 1.5 octavas · lead: `pluck`, `harp`, `violin` · adornos: requinto en terceras, arpa con bordones. Requinto jarocho (punteado) y arpa responden a las coplas.

```
célula 1  x-xx-x x-x-x- x-xx-x x-x~~-
célula 2  xxx-x- x~~x~- xxx-x- x~~~~-
```

**Instrumentación** — comp: jarana, harp · lead: pluck, harp, violin · bajo: guitarron, upright · percusión sintetizada: tarima, quijada.

**Forma** (104 compases del motor ≈ 4.84 min a 86): intro 4 → A 16 → B 16 → solo 16 → A 16 → B 16 → A 16 → outro 4.

**Vibes**

- **tranqui** (78): Jarana y arpa sin tarima. (apaga `tarima`)
- **arriba** (98): Fandango: tarima y quijada.
- **de noche** (80): Arpa con reverb, requinto lejano. (apaga `quijada`; suma `pad`)

**Pedidos que lo activan** — es: son jarocho, jarocho, fandango, veracruz, jarana · en: son jarocho, mexican folk · pt: son jarocho · artistas (sólo como palabra clave): Los Cojolites, Son de Madera, Mono Blanco, Natalia Lafourcade (Musas). **Fallback:** `joropo`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Instrumentación, tarima y 6/8 verificados (Arizona CLAS). Patrones de jarana = plantilla.

**Fuentes:** [U. of Arizona CLAS — The fandango in son jarocho](https://clas.arizona.edu/sites/default/files/Mexico_Music_The%20Fandago%20in%20Son%20Jarocho.pdf) · [U. of Arizona CLAS — Exploration of Mexican music and dance forms](https://clas.arizona.edu/sites/default/files/Mexico_Music_Exploration%20of%20Music%20and%20Dance%20Forms.pdf) · [Wikipedia — Son jarocho](https://en.wikipedia.org/wiki/Son_jarocho)

**El motor necesita:** grilla ternaria 24; comp jarana; lane tarima.

---

### Cumbia sonidera / rebajada
<a id="cumbia-sonidera"></a>

`cumbia_sonidera` · CDMX, Puebla y Monterrey, México · familia `cumbia` · confianza **media** · playa 5/5 · hereda de `cumbia_argentina`

Cumbia de sonidero: teclados, güiro, congas, mucho eco en las voces del sonidero (aquí, eco en el lead); la 'rebajada' de Monterrey la baja de velocidad y tono.

- **Compás:** 2/4 (escrito también en 4/4) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 74-96, punto dulce **84** · real: ♩ = 85-100; rebajada ♩ 70-85.
- **Feel:** straight — Recto. El güiro va levemente adelantado en la 'a' (empuja).

**Percusión** (definitorios: `guiroLong`, `guiroShort`)

```
kick          x--- ---- x--- ----
guiroLong     x--- x--- x--- x---
guiroShort    --oo --oo --oo --oo
conga         .--- .--- .-o- o-o-
congaSlap     ---- x--- ---- x---
tumba         ---- ---- ---- --oo
timbaleHigh   ---- ---- ---- ----
cowbellMuted  ---- ---- ---- ----
```

El 'ch-chiki' del güiro (largo en el tiempo + dos cortos en '&-a') es la firma; las tumbadoras abren en '&' y 'a' del 2 y del 4. Timbal sólo en fills/remates.

**FX del género:**

- `leadDelay`: 1/4 feedback 0.5 wet 0.3
- `note`: El eco es parte del género.

**Bajo**

```
cumbia_basica     R~~~ --5- R~~~ --5-
cumbia_saltarina  R~~- 5~~- R~~- 5~a-
cumbia_octava     R~~~ --8- 5~~~ --3-
```

- `cumbia_basica`: Raíz en 1, quinta anticipada en '&' del 2 que se repite en 3 de la otra mitad: el clásico 'pum ... pum-pum'.
- `cumbia_saltarina`: Raíz-quinta en negras con aproximación cromática al final.
- `cumbia_octava`: Variante con octava y tercera para estribillos.

**Armonía** — modos: minor, major, harmonic_minor · extensiones: tríadas, V7, a lo sumo m7 en el i · ritmo armónico: 1 acorde cada 1-2 compases de 4/4

- `i – iv – V7 – i` — la más típica en menor
- `I – IV – V7 – I` — mayor, alegre
- `i – VII – VI – V7` — cadencia andaluza, estribillos
- `i – VII – III – V7` — variante de puente
- Armonía simple; el color está en el ritmo y el acordeón/teclado.

**Comping**

```
stabs  --x- --x- --x- --x-
organ  X~~~ ~~~~ X~~~ ~~~~
```

- `stabs`: Teclado de cumbia.
- `organ`: Órgano/pad.

**Melodía** — rango 1 octava · lead: `accordion`, `keytar`, `flute` · adornos: eco (delay 1/4 con feedback 0.5), acordeón con musette. Frases lentas con eco de sonidero.

```
célula 1  x~~- x-x- x~~~ ----
célula 2  x-x- x~~~ x-x- x~~~
```

**Instrumentación** — comp: stabs, organ · lead: accordion, keytar · bajo: punch, round · color: pad · percusión sampleada: guiroLong, guiroShort, conga, congaSlap, tumba.

**Forma** (100 compases del motor ≈ 4.76 min a 84): intro 8 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → A 16 → outro 8.

**Vibes**

- **tranqui** (78): Rebajada: más lenta, todo un poco más grave (transponer -1/-2 semitonos), eco largo. (suma `pad`)
- **arriba** (94): Sonidero de barrio con congas y acordeón.
- **de noche** (80): Muy filtrado y con eco. (apaga `congaSlap`; suma `pad`)

**Pedidos que lo activan** — es: cumbia sonidera, sonidero, cumbia rebajada, cumbia mexicana, cumbia lenta · en: sonidero cumbia, slowed cumbia, mexican cumbia · artistas (sólo como palabra clave): Celso Piña, Los Ángeles Azules, Sonido La Changa, Rigo Tovar, Grupo Kual?. **Fallback:** `cumbia_argentina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Cultura sonidera verificada (Wikipedia Sonidero); la técnica de 'rebajar' no encontrada en fuente académica en esta sesión.

**Fuentes:** [Wikipedia — Sonidero](https://en.wikipedia.org/wiki/Sonidero) · [Wikipedia — Cumbia villera](https://en.wikipedia.org/wiki/Cumbia_villera)

**El motor necesita:** delay de lead por preset.

---

### Ranchera / bolero ranchero
<a id="ranchera"></a>

`ranchera` · México · familia `mexicano` · confianza **media** · playa 3/5

Mariachi: violines, trompetas, vihuela y guitarrón. Preset base = bolero ranchero (4/4); variantes: valseada (3/4) y polka (2/4).

- **Compás:** 4/4 (bolero ranchero); 3/4 valseada; 2/4 polka · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 72-100, punto dulce **82** · real: ♩ = 72-100.
- **Feel:** straight — Rubato y calderones en la melodía.

**Percusión** (definitorios: ninguno)

```
maracas  o-o- o-o- o-o- o-o-
```

El mariachi no usa batería: el ritmo lo dan vihuela (rasgueo) y guitarrón. Maracas opcionales y muy bajas.

**Bajo**

```
guitarron_bolero  R~~~ ~~5~ 5~~~ ~~~~
guitarron_polka   R~-- 5~-- R~-- 5~--
```

- `guitarron_bolero`: Guitarrón en ritmo de bolero, octavas.
- `guitarron_polka`: Polka/ranchera rápida.

**Armonía** — modos: major · extensiones: tríadas, 7, 6 · ritmo armónico: 1 acorde cada 1-2 compases

- `I – IV – V7 – I` — base
- `I – I7 – IV – iv – I – V7 – I` — romántica
- `I – V7/V – V7 – I` — dominante secundaria
- Mayor, con dominantes secundarias.

**Comping**

```
vihuela  X~~~ ~~x~ x~x~ x~~~
nylon    b~~~ x~~~ b~~~ x~~~
```

- `vihuela`: Rasgueo de vihuela en bolero.
- `nylon`: Guitarra.

**Melodía** — rango 2 octavas · lead: `trumpet`, `violin`, `brass`, `strings` · adornos: calderones, terceras de trompetas, unísonos de violines. Violines y trompetas se alternan las frases; final con calderón.

```
célula 1  x~~~ x-x- x~~~ ~~~~
célula 2  x~x~ x~x~ x~~~ ~~~~
```

**Instrumentación** — comp: vihuela, nylon · lead: trumpet, violin, strings · bajo: guitarron, upright · color: harp · percusión sampleada: maracas.

**Forma** (92 compases del motor ≈ 4.49 min a 82): intro 8 → A 16 → B 8 → A 16 → solo 8 → B 8 → A 16 → B 8 → outro 4.

**Vibes**

- **tranqui** (76): Bolero ranchero con arpa y violines suaves. (apaga `maracas`; suma `harp`)
- **arriba** (98): Polka ranchera: guitarrón en 2, trompetas al frente. (suma `brass`)
- **de noche** (78): Trompeta con sordina sola, cuerdas. (apaga `maracas`; suma `strings`)

**Pedidos que lo activan** — es: ranchera, mariachi, ranchero, bolero ranchero, música mexicana · en: ranchera, mariachi · pt: ranchera, mariachi · artistas (sólo como palabra clave): Vicente Fernández, José Alfredo Jiménez, Pedro Infante, Jorge Negrete, Mariachi Vargas de Tecalitlán, Chavela Vargas. **Fallback:** `bolero`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Formas y formato verificados en referencias generales; grillas por práctica.

**Fuentes:** [Wikipedia — Ranchera](https://en.wikipedia.org/wiki/Ranchera) · [U. of Arizona CLAS — Exploration of Mexican music and dance forms](https://clas.arizona.edu/sites/default/files/Mexico_Music_Exploration%20of%20Music%20and%20Dance%20Forms.pdf)

**El motor necesita:** comp vihuela; bass guitarron.

---

### Tamborito
<a id="tamborito"></a>

`tamborito` · Panamá · familia `afrocaribe` · confianza **baja** · playa 2/5

Baile nacional panameño: tres tambores (caja, pujador, repicador), palmas y canto de llamada y respuesta; incluido como color, no como prioridad.

- **Compás:** 2/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 96-110, punto dulce **104** · real: ♩ ≈ 100-125.
- **Feel:** straight — Recto.

**Percusión** (definitorios: `cajaPanama`, `clap`)

```
cajaPanama  x-xx -xx- x-xx -xx-
pujador     x--- x--- x--- x---
repicador   --o- x-o- --o- xxo-
clap        x--- x--- x--- x---
```

Plantilla: caja con el patrón continuo, pujador en el tiempo, repicador improvisa, palmas en negras.

**Bajo**

```
tamborito  R~~- 5~-- R~~- 5~--
```

- `tamborito`: Opcional (tradicionalmente sin bajo).

**Armonía** — modos: major, minor · extensiones: tríadas · ritmo armónico: lento

- `I – V7` — vamp
- Música esencialmente percusiva y vocal.

**Comping**

```
piano  --x- --x- --x- --x-
```

- `piano`: Opcional.

**Melodía** — rango 1 octava · lead: `flute`, `clarinet` · adornos: llamada y respuesta. Frase de 'cantalante' y respuesta del coro (instrumental).

```
célula 1  x-x- x~~~ x-x- x~~~
```

**Instrumentación** — comp: piano · lead: flute, clarinet · bajo: upright · percusión sampleada: clap · percusión sintetizada: cajaPanama, pujador, repicador.

**Forma** (112 compases del motor ≈ 4.31 min a 104): intro 8 → A 16 → B 16 → A 16 → solo 16 → B 16 → A 16 → outro 8.

**Vibes**

- **tranqui** (98): Tambores suaves, flauta. (apaga `clap`)
- **arriba** (110): Repicador improvisando, palmas.
- **de noche** (100): Pujador y caja apagados, clarinete. (apaga `repicador`; suma `pad`)

**Pedidos que lo activan** — es: tamborito, panamá, panameño, tambor panameño · en: tamborito, panamanian · artistas (sólo como palabra clave): Lucho Azcárraga, Sammy y Sandra Sandoval (tamborera), Rómulo Castro. **Fallback:** `cumbia_colombiana`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza baja:** Tambores y roles verificados (Wikipedia, Movimiento Afrolatino, La Estrella); grillas = plantilla sin transcripción.

**Fuentes:** [Wikipedia — Tamborito](https://en.wikipedia.org/wiki/Tamborito) · [Movimiento Afrolatino — Tamborito (caja, pujador, repicador)](https://movimientoafrolatino.org/en/2022/08/18/tamborito/) · [La Estrella de Panamá — El repique del tambor de la alegría](https://www.laestrella.com.pa/cafe-estrella/cultura/151115/tambor-repique-alegria)

**El motor necesita:** lanes caja/pujador/repicador.

---

### Reggae roots (one drop)
<a id="roots-reggae"></a>

`roots_reggae` · Jamaica · familia `reggae` · confianza **alta** · playa 5/5

El one drop de Carlton Barrett: bombo y rim juntos en el 3 (el 1 vacío), skank en 2 y 4, bubble de órgano, bajo melódico con mucho aire. Se siente en half time.

- **Compás:** 4/4 (sentido en half time) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 64-80, punto dulce **72** · real: ♩ = 60-80 en half time (= 120-160 contado en 'doble').
- **Feel:** swing16 0.18 — Hats con swing de semicorchea/tresillo (ternario suave); skank recto y apenas atrasado.

**Percusión** (definitorios: `kick`, `rim`)

```
kick     ---- ---- x--- ----
rim      ---- ---- x--- ----
hat      o.o. o.o. o.o. o.o.
hatOpen  ---- ---- ---- --o-
```

One drop: kick + rim (cross-stick) SÓLO en el 3. Hats en corcheas swingueadas con ghost; hat abierto en el '&' del 4 como respiración. Fill clásico: redoble de tom/snare en semicorcheas en el 4.

Fill (último compás de sección):

```
snare  ---- ---- o-o- xoxo
tom    ---- ---- ---- x-x-
```

**Bajo**

```
one_drop_aire  --R~ 5~-- R~~- 8~5~
melodico       R~~- 3-5- 8~~~ 5~3~
espacio        R~~~ ---- 5~R~ --3~
```

- `one_drop_aire`: Deja libre el 1 (como el bombo): entra en la 'e'/'&'. Raíz-quinta-octava, notas largas.
- `melodico`: Línea cantable de 1 compás (raíz, tercera, quinta, octava).
- `espacio`: Mucho silencio: el bajo 'respira' con el one drop.

**Armonía** — modos: minor, major, dorian · extensiones: tríadas, m7, sus4 de paso · ritmo armónico: 1 acorde cada 1-2 compases

- `i – iv` — vamp roots (1-2 compases cada uno)
- `I – IV` — vamp mayor
- `I – bVII` — mixolidio
- `i – VII – VI – VII` — minor ride
- `ii – V – I` — rocksteady/lovers
- Poca armonía, mucho groove; acordes en registro medio-agudo para dejarle lugar al bajo.

**Comping**

```
skank    ---- x--- ---- x---
hammond  -x-x x-x- -x-x x-x-
piano    ---- x--- ---- x---
```

- `skank`: Skank: chop corto en 2 y 4 (guitarra muteada con la izquierda, release ~40 ms). Variante 'double chop': '----x-x-----x-x-'.
- `hammond`: Bubble: mano izquierda en la 'e' y la 'a' de 1 y 3, mano derecha en 2-& y 4-& con el skank; staccato, release 30 ms. Ver synthRecipes.hammond.
- `piano`: Piano duplicando el skank (ataque seco).

**Melodía** — rango 1-1.5 octavas, registro medio · lead: `melodica`, `trumpet`, `sax`, `flute` · adornos: frases que empiezan después del 1, melódica con vibrato, metales en unísono/terceras. Melodías tranquilas, pentatónicas, con mucho espacio; contestación de metales.

```
célula 1  --x~ x~x~ ---- x~~~
célula 2  x~~~ x-x- x~~~ ~~~~
célula 3  ---- x-x- x~~~ x~~~
```

**Instrumentación** — comp: skank, hammond, piano · lead: melodica, trumpet, sax, flute · bajo: dubBass, round · color: organ · percusión sampleada: rim, hat, hatOpen, snare · percusión sintetizada: kick.

**Forma** (80 compases del motor ≈ 4.44 min a 72): intro 4 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → outro 8.

**Vibes**

- **tranqui** (68): Sólo skank + bajo + one drop; melódica. (apaga `hatOpen`)
- **arriba** (78): Pasar a rockers en el B (kick en 1 y 3), metales. (suma `brass`)
- **de noche** (70): Dub ligero: delay en el skank, reverb de resorte en el rim, bajo más largo. (apaga `hatOpen`; suma `pad`)

**Pedidos que lo activan** — es: reggae, reggae roots, one drop, regué, rasta · en: reggae, roots reggae, one drop · pt: reggae, reggae roots · artistas (sólo como palabra clave): Bob Marley, The Wailers, Burning Spear, Gregory Isaacs, Culture, Israel Vibration. **Fallback:** `reggae_argentino`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** One drop (kick+snare en 3), skank en 2/4 y bubble en 16avos verificados (Wikipedia One drop, Soundbrenner, Bax, King Edward). Grilla del bubble = plantilla fiel a la descripción ('e' y 'a' alrededor del skank).

**Fuentes:** [Wikipedia — One drop rhythm](https://en.wikipedia.org/wiki/One_drop_rhythm) · [Wikipedia — Reggae genres](https://en.wikipedia.org/wiki/Reggae_genres) · [Soundbrenner — Reggae rhythm (one drop, rockers, steppers)](https://www.soundbrenner.com/blogs/articles/reggae-rhythm) · [Bax-shop — Reggae drumming: rhythms, sounds and cues](https://www.bax-shop.co.uk/blog/drums/reggae-drumming-rhythms-sounds-and-cues/) · [King Edward VI School — Yr 8 Reggae (skank, bubble, bass)](https://www.king-ed.suffolk.sch.uk/wp-content/uploads/2018/10/Yr-8-Summer-Term-Reggae-Music.pdf)

**El motor necesita:** comp hammond (bubble); bass dubBass.

---

### Reggae rockers
<a id="reggae-rockers"></a>

`reggae_rockers` · Jamaica (Sly & Robbie, fines de los 70) · familia `reggae` · confianza **media** · playa 4/5 · hereda de `roots_reggae`

One drop con bombo más activo: kick en 1 y 3, rim/snare anclado en el 3, hats en 16avos; más empuje.

- **Compás:** 4/4 (sentido en half time) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 70-84, punto dulce **76** · real: ♩ = 70-85 half time.
- **Feel:** swing16 0.18 — Hats con swing de semicorchea/tresillo (ternario suave); skank recto y apenas atrasado.

**Percusión** (definitorios: `kick`, `rim`)

```
kick     x--- ---- x--- ----
rim      ---- ---- x--- ----
hat      o.o. o.o. o.o. o.o.
hatOpen  ---- --o- ---- --o-
```

Las fuentes no coinciden: 'rockers' = bombo regular sumado al one drop (aquí 1 y 3) con el rim en el 3. Hats abiertos en '&'.

**Bajo**

```
rockers  R~~- R~5- R~~- 8~5-
```

- `rockers`: Más corcheas, sigue al bombo.

**Armonía** — modos: minor, major, dorian · extensiones: tríadas, m7, sus4 de paso · ritmo armónico: 1 acorde cada 1-2 compases

- `i – iv` — vamp roots (1-2 compases cada uno)
- `I – IV` — vamp mayor
- `I – bVII` — mixolidio
- `i – VII – VI – VII` — minor ride
- `ii – V – I` — rocksteady/lovers
- Poca armonía, mucho groove; acordes en registro medio-agudo para dejarle lugar al bajo.

**Comping**

```
skank    ---- x--- ---- x---
hammond  -x-x x-x- -x-x x-x-
piano    ---- x--- ---- x---
```

- `skank`: Skank: chop corto en 2 y 4 (guitarra muteada con la izquierda, release ~40 ms). Variante 'double chop': '----x-x-----x-x-'.
- `hammond`: Bubble: mano izquierda en la 'e' y la 'a' de 1 y 3, mano derecha en 2-& y 4-& con el skank; staccato, release 30 ms. Ver synthRecipes.hammond.
- `piano`: Piano duplicando el skank (ataque seco).

**Melodía** — rango 1-1.5 octavas, registro medio · lead: `melodica`, `trumpet`, `sax`, `flute` · adornos: frases que empiezan después del 1, melódica con vibrato, metales en unísono/terceras. Melodías tranquilas, pentatónicas, con mucho espacio; contestación de metales.

```
célula 1  --x~ x~x~ ---- x~~~
célula 2  x~~~ x-x- x~~~ ~~~~
célula 3  ---- x-x- x~~~ x~~~
```

**Instrumentación** — comp: skank, hammond, piano · lead: melodica, trumpet, sax, flute · bajo: dubBass, round · color: organ · percusión sampleada: rim, hat, hatOpen, snare · percusión sintetizada: kick.

**Forma** (80 compases del motor ≈ 4.21 min a 76): intro 4 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → outro 8.

**Vibes**

- **tranqui** (72): Volver al one drop en la estrofa, melódica. (apaga `hatOpen`)
- **arriba** (82): Hats en 16avos, metales. (suma `brass`)
- **de noche** (74): Delay en skank, reverb de resorte. (apaga `hatOpen`; suma `pad`)

**Pedidos que lo activan** — es: rockers, reggae rockers · en: rockers, rockers reggae, sly and robbie · artistas (sólo como palabra clave): Sly & Robbie, Black Uhuru, Peter Tosh. **Fallback:** `roots_reggae`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Definición discutida entre fuentes (Soundbrenner vs. Bax); preset elige la versión más citada.

**Fuentes:** [Soundbrenner — Reggae rhythm (one drop, rockers, steppers)](https://www.soundbrenner.com/blogs/articles/reggae-rhythm) · [Bax-shop — Reggae drumming: rhythms, sounds and cues](https://www.bax-shop.co.uk/blog/drums/reggae-drumming-rhythms-sounds-and-cues/) · [Wikipedia — Reggae genres](https://en.wikipedia.org/wiki/Reggae_genres)

**El motor necesita:** comp hammond (bubble); bass dubBass.

---

### Reggae steppers
<a id="reggae-steppers"></a>

`reggae_steppers` · Jamaica / UK (fines de los 70) · familia `reggae` · confianza **media** · playa 3/5 · hereda de `roots_reggae`

Bombo en las cuatro negras (four on the floor) bajo el rim en el 3: marcha hipnótica, base del UK dub.

- **Compás:** 4/4 (sentido en half time) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 70-84, punto dulce **76** · real: ♩ = 70-85 half time.
- **Feel:** swing16 0.18 — Hats con swing de semicorchea/tresillo (ternario suave); skank recto y apenas atrasado.

**Percusión** (definitorios: `kick`)

```
kick     x--- x--- x--- x---
rim      ---- ---- x--- ----
hat      o.o. o.o. o.o. o.o.
hatOpen  --o- --o- --o- --o-
```

One drop: kick + rim (cross-stick) SÓLO en el 3. Hats en corcheas swingueadas con ghost; hat abierto en el '&' del 4 como respiración. Fill clásico: redoble de tom/snare en semicorcheas en el 4.

**Bajo**

```
steppers  R~~~ R~5~ R~~~ 8~5~
```

- `steppers`: Bajo repetitivo e hipnótico.

**Armonía** — modos: minor, major, dorian · extensiones: tríadas, m7, sus4 de paso · ritmo armónico: 1 acorde cada 1-2 compases

- `i – iv` — vamp roots (1-2 compases cada uno)
- `I – IV` — vamp mayor
- `I – bVII` — mixolidio
- `i – VII – VI – VII` — minor ride
- `ii – V – I` — rocksteady/lovers
- Poca armonía, mucho groove; acordes en registro medio-agudo para dejarle lugar al bajo.

**Comping**

```
skank    ---- x--- ---- x---
hammond  -x-x x-x- -x-x x-x-
piano    ---- x--- ---- x---
```

- `skank`: Skank: chop corto en 2 y 4 (guitarra muteada con la izquierda, release ~40 ms). Variante 'double chop': '----x-x-----x-x-'.
- `hammond`: Bubble: mano izquierda en la 'e' y la 'a' de 1 y 3, mano derecha en 2-& y 4-& con el skank; staccato, release 30 ms. Ver synthRecipes.hammond.
- `piano`: Piano duplicando el skank (ataque seco).

**Melodía** — rango 1-1.5 octavas, registro medio · lead: `melodica`, `trumpet`, `sax`, `flute` · adornos: frases que empiezan después del 1, melódica con vibrato, metales en unísono/terceras. Melodías tranquilas, pentatónicas, con mucho espacio; contestación de metales.

```
célula 1  --x~ x~x~ ---- x~~~
célula 2  x~~~ x-x- x~~~ ~~~~
célula 3  ---- x-x- x~~~ x~~~
```

**Instrumentación** — comp: skank, hammond, piano · lead: melodica, trumpet, sax, flute · bajo: dubBass, round · color: organ · percusión sampleada: rim, hat, hatOpen, snare · percusión sintetizada: kick.

**Forma** (80 compases del motor ≈ 4.21 min a 76): intro 4 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → outro 8.

**Vibes**

- **tranqui** (72): Volver al one drop en la estrofa, melódica. (apaga `hatOpen`)
- **arriba** (82): Hats en 16avos, metales. (suma `brass`)
- **de noche** (74): Delay en skank, reverb de resorte. (apaga `hatOpen`; suma `pad`)

**Pedidos que lo activan** — es: steppers, reggae steppers · en: steppers, uk steppers · artistas (sólo como palabra clave): Augustus Pablo, Revolutionaries, Aswad. **Fallback:** `dub`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Kick en negras vs. corcheas difiere entre fuentes; se elige negras.

**Fuentes:** [Soundbrenner — Reggae rhythm (one drop, rockers, steppers)](https://www.soundbrenner.com/blogs/articles/reggae-rhythm) · [Wikipedia — Reggae genres](https://en.wikipedia.org/wiki/Reggae_genres)

**El motor necesita:** comp hammond (bubble); bass dubBass.

---

### Dub
<a id="dub"></a>

`dub` · Kingston, Jamaica (King Tubby, Lee Perry) · familia `reggae` · confianza **alta** · playa 5/5 · hereda de `roots_reggae`

Reggae remezclado como instrumento: se apagan y prenden pistas, ecos de cinta con feedback filtrado, reverbs de resorte y barridos de high-pass. Las FX SON el arreglo.

- **Compás:** 4/4 (sentido en half time) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 64-78, punto dulce **70** · real: ♩ = 60-78 half time.
- **Feel:** swing16 0.18 — Hats con swing de semicorchea/tresillo (ternario suave); skank recto y apenas atrasado.

**Percusión** (definitorios: `kick`, `rim`)

```
kick     ---- ---- x--- ----
rim      ---- ---- x--- ----
hat      o.o. o.o. o.o. o.o.
hatOpen  ---- ---- ---- --o-
```

One drop: kick + rim (cross-stick) SÓLO en el 3. Hats en corcheas swingueadas con ghost; hat abierto en el '&' del 4 como respiración. Fill clásico: redoble de tom/snare en semicorcheas en el 4.

**FX del género:**

- `delay`: Tape echo: 1/8 con punto (o 1/4), feedback 0.45-0.65, high-pass 300 Hz + low-pass 2.5 kHz DENTRO del lazo de feedback (cada repetición más oscura), saturación suave.
- `throws`: 'Throws': mandar al delay sólo la última nota/skank de una frase o un golpe de rim (envío 100% por 1 paso), y dejar que el eco llene el compás.
- `reverb`: Resorte: Reverb 2.5 s pre-delay 20 ms sobre rim/snare; 'splash' ocasional.
- `filter`: Barrido high-pass sobre toda la banda (80 Hz → 1.2 kHz → 80 Hz en 2-4 compases) en los breaks.
- `mutes`: Mezcla en vivo: por sección, apagar/prender bajo-batería-skank-órgano (drop-outs). Nunca sacar bajo y bombo a la vez más de 2 compases.
```
skankThrow  ---- ---- ---- x---
rimThrow    ---- ---- x--- ----
```

**Bajo**

```
one_drop_aire  --R~ 5~-- R~~- 8~5~
melodico       R~~- 3-5- 8~~~ 5~3~
espacio        R~~~ ---- 5~R~ --3~
```

- `one_drop_aire`: Deja libre el 1 (como el bombo): entra en la 'e'/'&'. Raíz-quinta-octava, notas largas.
- `melodico`: Línea cantable de 1 compás (raíz, tercera, quinta, octava).
- `espacio`: Mucho silencio: el bajo 'respira' con el one drop.

**Armonía** — modos: minor, major, dorian · extensiones: tríadas, m7, sus4 de paso · ritmo armónico: 1 acorde cada 1-2 compases

- `i – iv` — vamp roots (1-2 compases cada uno)
- `I – IV` — vamp mayor
- `I – bVII` — mixolidio
- `i – VII – VI – VII` — minor ride
- `ii – V – I` — rocksteady/lovers
- Poca armonía, mucho groove; acordes en registro medio-agudo para dejarle lugar al bajo.

**Comping**

```
skank    ---- x--- ---- x---
hammond  -x-x x-x- -x-x x-x-
piano    ---- x--- ---- x---
```

- `skank`: Skank: chop corto en 2 y 4 (guitarra muteada con la izquierda, release ~40 ms). Variante 'double chop': '----x-x-----x-x-'.
- `hammond`: Bubble: mano izquierda en la 'e' y la 'a' de 1 y 3, mano derecha en 2-& y 4-& con el skank; staccato, release 30 ms. Ver synthRecipes.hammond.
- `piano`: Piano duplicando el skank (ataque seco).

**Melodía** — rango 1-1.5 octavas, registro medio · lead: `melodica`, `trumpet`, `sax`, `flute` · adornos: frases que empiezan después del 1, melódica con vibrato, metales en unísono/terceras. Melodías tranquilas, pentatónicas, con mucho espacio; contestación de metales.

```
célula 1  --x~ x~x~ ---- x~~~
célula 2  x~~~ x-x- x~~~ ~~~~
célula 3  ---- x-x- x~~~ x~~~
```

**Instrumentación** — comp: skank, hammond, piano · lead: melodica, trumpet, sax, flute · bajo: dubBass, round · color: organ · percusión sampleada: rim, hat, hatOpen, snare · percusión sintetizada: kick.

**Forma** (76 compases del motor ≈ 4.34 min a 70): intro 4 → A 8 → A 8 → break 4 → B 8 → A 8 → solo 8 → break 4 → B 8 → A 8 → outro 8.

**Vibes**

- **tranqui** (68): Mucho espacio, delay largo, sólo bajo + rim + skank con throws. (apaga `hatOpen`)
- **arriba** (76): Steppers dub: kick en negras, ecos más rítmicos (1/8).
- **de noche** (66): Melódica lejana, reverb enorme, filtro cerrado. (apaga `hat`; suma `pad`)

**Pedidos que lo activan** — es: dub, dub reggae, ecos, versión dub · en: dub, dub reggae, king tubby · pt: dub · artistas (sólo como palabra clave): King Tubby, Lee 'Scratch' Perry, Scientist, Augustus Pablo, Mad Professor. **Fallback:** `roots_reggae`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Técnicas verificadas (Ableton 'studio as instrument', Textura, foros técnicos sobre EQ dentro del feedback).

**Fuentes:** [Ableton — A brief history of the studio as an instrument, part 3: Echoes from the future (dub)](https://www.ableton.com/en/blog/studio-as-an-instrument-part-3/) · [Textura — King Tubby: The Roots of Dub (review)](https://www.textura.org/archives/k/kingtubbyreview.htm) · [Wikipedia — Reggae genres](https://en.wikipedia.org/wiki/Reggae_genres)

**El motor necesita:** bus de delay con filtro en el feedback; envíos por paso (throws); mutes por sección.

---

### Lovers rock
<a id="lovers-rock"></a>

`lovers_rock` · Londres (fines de los 70) · familia `reggae` · confianza **media** · playa 5/5 · hereda de `roots_reggae`

El reggae romántico británico: one drop suave, acordes de soul (maj7, m9), bajo redondo, Rhodes y melodías dulces.

- **Compás:** 4/4 (sentido en half time) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 66-80, punto dulce **72** · real: ♩ = 66-80 half time.
- **Feel:** swing16 0.18 — Hats con swing de semicorchea/tresillo (ternario suave); skank recto y apenas atrasado.

**Percusión** (definitorios: `kick`, `rim`)

```
kick     ---- ---- x--- ----
rim      ---- ---- x--- ----
hat      o.o. o.o. o.o. o.o.
hatOpen  ---- ---- ---- --o-
```

One drop: kick + rim (cross-stick) SÓLO en el 3. Hats en corcheas swingueadas con ghost; hat abierto en el '&' del 4 como respiración. Fill clásico: redoble de tom/snare en semicorcheas en el 4.

Fill (último compás de sección):

```
snare  ---- ---- o-o- xoxo
tom    ---- ---- ---- x-x-
```

**Bajo**

```
one_drop_aire  --R~ 5~-- R~~- 8~5~
melodico       R~~- 3-5- 8~~~ 5~3~
espacio        R~~~ ---- 5~R~ --3~
```

- `one_drop_aire`: Deja libre el 1 (como el bombo): entra en la 'e'/'&'. Raíz-quinta-octava, notas largas.
- `melodico`: Línea cantable de 1 compás (raíz, tercera, quinta, octava).
- `espacio`: Mucho silencio: el bajo 'respira' con el one drop.

**Armonía** — modos: major, minor · extensiones: maj7, m9, 9, 13, sus · ritmo armónico: 1 acorde por compás

- `Imaj7 – vi9 – ii9 – V7sus` — soul
- `ii9 – V13 – Imaj7` — cadencia
- `IVmaj7 – iii7 – vi7 – V` — balada
- Influencia de baladas de soul.

**Comping**

```
skank   ---- x--- ---- x---
rhodes  X~~~ ~~~~ --x~ ~~~~
```

- `skank`: Skank suave.
- `rhodes`: Rhodes con tremolo.

**Melodía** — rango 1-1.5 octavas, registro medio · lead: `melodica`, `trumpet`, `sax`, `flute` · adornos: frases que empiezan después del 1, melódica con vibrato, metales en unísono/terceras. Melodías tranquilas, pentatónicas, con mucho espacio; contestación de metales.

```
célula 1  --x~ x~x~ ---- x~~~
célula 2  x~~~ x-x- x~~~ ~~~~
célula 3  ---- x-x- x~~~ x~~~
```

**Instrumentación** — comp: skank, rhodes, hammond · lead: sax, flute, vibes · bajo: round, dubBass · color: strings · percusión sampleada: rim, hat, shakerDown · percusión sintetizada: kick.

**Forma** (80 compases del motor ≈ 4.44 min a 72): intro 4 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → outro 8.

**Vibes**

- **tranqui** (68): Sólo skank + bajo + one drop; melódica. (apaga `hatOpen`)
- **arriba** (78): Pasar a rockers en el B (kick en 1 y 3), metales. (suma `brass`)
- **de noche** (70): Dub ligero: delay en el skank, reverb de resorte en el rim, bajo más largo. (apaga `hatOpen`; suma `pad`)

**Pedidos que lo activan** — es: lovers rock, reggae romántico, reggae suave · en: lovers rock, romantic reggae · pt: lovers rock · artistas (sólo como palabra clave): Janet Kay, Dennis Bovell, Carroll Thompson, Maxi Priest, Sugar Minott. **Fallback:** `roots_reggae`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Historia verificada (Wikipedia Lovers rock, RBMA 'Silly Games'); preset musical deducido (soul + one drop).

**Fuentes:** [Wikipedia — Lovers rock](https://en.wikipedia.org/wiki/Lovers_rock) · [RBMA Daily — Key Tracks: Janet Kay's 'Silly Games' (lovers rock)](https://daily.redbullmusicacademy.com/2014/08/key-tracks-janet-kay-silly-games)

**El motor necesita:** comp hammond (bubble); bass dubBass.

---

### Reggae argentino / en español
<a id="reggae-argentino"></a>

`reggae_argentino` · Argentina, Uruguay, Chile, Puerto Rico · familia `reggae` · confianza **media** · playa 5/5 · hereda de `roots_reggae`

El reggae rioplatense y en español: one drop/rockers luminoso, progresiones pop, vientos en sección y melodías cantables de playa.

- **Compás:** 4/4 (sentido en half time) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 70-92, punto dulce **78** · real: ♩ = 70-95 half time.
- **Feel:** swing16 0.18 — Hats con swing de semicorchea/tresillo (ternario suave); skank recto y apenas atrasado.

**Percusión** (definitorios: `kick`, `rim`)

```
kick     x--- ---- x--- ----
rim      ---- ---- x--- ----
hat      o.o. o.o. o.o. o.o.
hatOpen  ---- --o- ---- --o-
```

One drop: kick + rim (cross-stick) SÓLO en el 3. Hats en corcheas swingueadas con ghost; hat abierto en el '&' del 4 como respiración. Fill clásico: redoble de tom/snare en semicorcheas en el 4.

**Bajo**

```
one_drop_aire  --R~ 5~-- R~~- 8~5~
melodico       R~~- 3-5- 8~~~ 5~3~
espacio        R~~~ ---- 5~R~ --3~
```

- `one_drop_aire`: Deja libre el 1 (como el bombo): entra en la 'e'/'&'. Raíz-quinta-octava, notas largas.
- `melodico`: Línea cantable de 1 compás (raíz, tercera, quinta, octava).
- `espacio`: Mucho silencio: el bajo 'respira' con el one drop.

**Armonía** — modos: major, minor · extensiones: tríadas, add9, sus · ritmo armónico: 1 acorde por compás

- `I – V – vi – IV` — himno de playa
- `I – IV` — roots
- `vi – IV – I – V` — estribillo
- `i – VII – VI – VII` — menor
- Más 'canción' que el roots: puentes y estribillos claros.

**Comping**

```
skank    ---- x-x- ---- x-x-
hammond  -x-x x-x- -x-x x-x-
```

- `skank`: Double chop.
- `hammond`: Bubble.

**Melodía** — rango 1.5 octavas · lead: `trumpet`, `sax`, `melodica`, `flute` · adornos: vientos en terceras contestando, melodías vocales tocadas por trompeta/sax. Hooks cantables; sección de vientos (trompeta+saxo) al frente en el estribillo.

```
célula 1  x~x~ x~x~ x~~~ ----
célula 2  --x- x-x- x~~~ x~~~
```

**Instrumentación** — comp: skank, hammond, piano · lead: trumpet, sax, melodica, brass · bajo: dubBass, round · color: brass · percusión sampleada: rim, hat, hatOpen, snare · percusión sintetizada: kick.

**Forma** (96 compases del motor ≈ 4.92 min a 78): intro 4 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → A 16 → outro 8.

**Vibes**

- **tranqui** (72): One drop, melódica, vientos sólo en el estribillo. (apaga `hatOpen`)
- **arriba** (90): Rockers con vientos, coro de metales, key_up final. (suma `brass`)
- **de noche** (74): Dub ligero con delay en los vientos. (apaga `hatOpen`; suma `pad`)

**Pedidos que lo activan** — es: reggae argentino, reggae en español, reggae nacional, reggae playero · en: argentine reggae, spanish reggae · pt: reggae argentino · artistas (sólo como palabra clave): Los Cafres, Nonpalidece, Dread Mar I, Los Pericos, Fidel Nadal, Cultura Profética, Gondwana, Zona Ganjah, Alika. **Fallback:** `roots_reggae`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Historia y artistas verificados (Wikipedia Los Pericos, Dread Mar I; La Nación). Preset musical = roots/rockers + forma canción.

**Fuentes:** [Wikipedia — Los Pericos](https://en.wikipedia.org/wiki/Los_Pericos) · [Wikipedia — Dread Mar I](https://en.wikipedia.org/wiki/Dread_Mar_I) · [La Nación — El reggae argentino también existe](https://lanacion.com.ar/lifestyle/el-reggae-argentino-tambien-existe-nid190576) · [Wikipedia — One drop rhythm](https://en.wikipedia.org/wiki/One_drop_rhythm)

**El motor necesita:** comp hammond (bubble); bass dubBass.

---

### Ska
<a id="ska"></a>

`ska` · Jamaica (inicios de los 60) / 2-tone UK · familia `reggae` · confianza **media** · playa 2/5

El abuelo rápido: skank en cada contratiempo, walking bass en negras y vientos en sección.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 100-110, punto dulce **106** · real: ♩ = 110-140 (el motor topa en 110).
- **Feel:** swing8 0.15 — Shuffle leve (herencia del R&B).

**Percusión** (definitorios: `snare`)

```
kick   x--- ---- x--- ----
snare  ---- x--- ---- x---
hat    o-o- o-o- o-o- o-o-
```

**Bajo**

```
walking  R~~~ 3~~~ 5~~~ a~~~
```

- `walking`: Walking en negras.

**Armonía** — modos: major · extensiones: tríadas, 6 · ritmo armónico: 1 acorde por compás

- `I – vi – IV – V` — clásica
- `I – IV – V – IV` — loop
- Simple.

**Comping**

```
skank  --x- --x- --x- --x-
piano  --x- --x- --x- --x-
```

- `skank`: Skank en cada '&'.
- `piano`: Piano en contratiempo.

**Melodía** — rango 1.5 octavas · lead: `trumpet`, `sax`, `brass` · adornos: vientos en unísono, shakes. Melodías de vientos.

```
célula 1  x-x- x-x- x~~~ ----
```

**Instrumentación** — comp: skank, piano · lead: trumpet, sax, brass · bajo: upright, round · color: organ · percusión sampleada: snare, hat · percusión sintetizada: kick.

**Forma** (120 compases del motor ≈ 4.53 min a 106): intro 4 → A 16 → B 16 → solo 16 → A 16 → B 16 → A 16 → B 16 → outro 4.

**Vibes**

- **tranqui** (100): Ska lento/jazz ska, saxo suave.
- **arriba** (110): Vientos completos, double_time en el solo. (suma `brass`)
- **de noche** (100): Organ + trompeta con sordina. (apaga `hat`; suma `organ`)

**Pedidos que lo activan** — es: ska, ska punk (tranqui), skatalites · en: ska, 2 tone · pt: ska · artistas (sólo como palabra clave): The Skatalites, Los Fabulosos Cadillacs, Desmond Dekker, The Specials, Los Auténticos Decadentes. **Fallback:** `rocksteady`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Convenciones estándar; no verificado en detalle en esta sesión.

**Fuentes:** [Wikipedia — Ska](https://en.wikipedia.org/wiki/Ska) · [Wikipedia — Reggae genres](https://en.wikipedia.org/wiki/Reggae_genres)

---

### Rocksteady
<a id="rocksteady"></a>

`rocksteady` · Jamaica (1966-1968) · familia `reggae` · confianza **media** · playa 4/5 · hereda de `roots_reggae`

Entre el ska y el reggae: más lento, bajo melódico y sincopado al frente, skank en 2 y 4, armonía de soul.

- **Compás:** 4/4 (sentido en half time) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 76-92, punto dulce **84** · real: ♩ = 76-95.
- **Feel:** swing16 0.12 — Leve.

**Percusión** (definitorios: `kick`, `rim`)

```
kick     x--- ---- x--- ----
rim      ---- x--- ---- x---
hat      o-o- o-o- o-o- o-o-
hatOpen  ---- ---- ---- ----
```

One drop: kick + rim (cross-stick) SÓLO en el 3. Hats en corcheas swingueadas con ghost; hat abierto en el '&' del 4 como respiración. Fill clásico: redoble de tom/snare en semicorcheas en el 4.

**Bajo**

```
rocksteady  R~-5 R~-3 8~-5 R~-a
```

- `rocksteady`: Bajo sincopado y melódico protagonista.

**Armonía** — modos: major, minor · extensiones: 6, 7, m7 · ritmo armónico: 1 acorde por compás

- `I – vi – ii – V` — soul
- `I – IV – V` — base
- Soul americano en clave jamaiquina.

**Comping**

```
skank    ---- x--- ---- x---
hammond  -x-x x-x- -x-x x-x-
piano    ---- x--- ---- x---
```

- `skank`: Skank: chop corto en 2 y 4 (guitarra muteada con la izquierda, release ~40 ms). Variante 'double chop': '----x-x-----x-x-'.
- `hammond`: Bubble: mano izquierda en la 'e' y la 'a' de 1 y 3, mano derecha en 2-& y 4-& con el skank; staccato, release 30 ms. Ver synthRecipes.hammond.
- `piano`: Piano duplicando el skank (ataque seco).

**Melodía** — rango 1-1.5 octavas, registro medio · lead: `melodica`, `trumpet`, `sax`, `flute` · adornos: frases que empiezan después del 1, melódica con vibrato, metales en unísono/terceras. Melodías tranquilas, pentatónicas, con mucho espacio; contestación de metales.

```
célula 1  --x~ x~x~ ---- x~~~
célula 2  x~~~ x-x- x~~~ ~~~~
célula 3  ---- x-x- x~~~ x~~~
```

**Instrumentación** — comp: skank, hammond, piano · lead: melodica, trumpet, sax, flute · bajo: dubBass, round · color: organ · percusión sampleada: rim, hat, hatOpen, snare · percusión sintetizada: kick.

**Forma** (96 compases del motor ≈ 4.57 min a 84): intro 4 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → A 16 → outro 8.

**Vibes**

- **tranqui** (78): Bajo melódico al frente, skank suave.
- **arriba** (90): Más vientos, kick más presente. (suma `brass`)
- **de noche** (80): Órgano y reverb. (apaga `hat`; suma `organ`)

**Pedidos que lo activan** — es: rocksteady, rock steady · en: rocksteady · artistas (sólo como palabra clave): Alton Ellis, The Paragons, Phyllis Dillon, The Techniques. **Fallback:** `roots_reggae`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Convenciones estándar; no verificado en detalle.

**Fuentes:** [Wikipedia — Rocksteady](https://en.wikipedia.org/wiki/Rocksteady) · [Wikipedia — Reggae genres](https://en.wikipedia.org/wiki/Reggae_genres)

**El motor necesita:** comp hammond (bubble); bass dubBass.

---

### Lofi
<a id="lofi-hiphop"></a>

`lofi_hiphop` · Global (internet, 2010s-) · familia `lofi` · confianza **alta** · playa 5/5

Boom bap lento con swing de MPC, acordes de jazz en Rhodes, vinilo, cinta y filtro: la base de la radio.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 68-90, punto dulce **78** · real: ♩ = 68-90.
- **Feel:** swing16 0.26 — Swing de 16avos ~ 56-62% (MPC); snare un pelo tarde ('lazy').

**Percusión** (definitorios: `kick`, `snare`)

```
kick     x--- ---- x-x- ----
snare    ---- x--- ---- x---
hat      o.o. o.o. o.o. o.o.
crackle  o--- o--- o--- o---
```

Kick en 1 y 3-&, snare en 2 y 4 con ghosts, hats en corcheas swingueadas con velocidad variable. Crujido de vinilo siempre.

**Bajo**

```
lofi  R~~~ ~~-- --5~ R~--
```

- `lofi`: Sine/upright, notas largas.

**Armonía** — modos: major, dorian, minor · extensiones: maj7, maj9, m9, 13, sus · ritmo armónico: 1 acorde por compás

- `ii9 – V13 – Imaj9 – vi9` — clásica
- `IVmaj7 – iii7 – vi9 – V7sus` — bajada
- `i9 – iv9` — vamp dórico
- `Imaj7 – bIIImaj7 – bVImaj7 – bIImaj7` — noche
- Voicings de jazz con 9nas; loops de 4.

**Comping**

```
rhodes  X~~~ ~~~~ --x~ ~~~~
```

- `rhodes`: Rhodes con tremolo + wow de cinta (Vibrato 0.5 Hz depth 0.02).

**Melodía** — rango 1 octava · lead: `kalimba`, `flute`, `vibes`, `sax` · adornos: pocas notas, repetición con variación mínima. Motivo corto y nostálgico.

```
célula 1  --x~ x~x~ ---- x~~~
célula 2  x~~~ ---- x~x~ ----
```

**Instrumentación** — comp: rhodes, piano, vibes, harp · lead: flute, vibes, kalimba, clarinet, sax · bajo: upright, round · color: pad · percusión sampleada: snare, hat · percusión sintetizada: kick, crackle.

**Forma** (92 compases del motor ≈ 4.72 min a 78): intro 4 → A 16 → B 16 → break 4 → A 16 → B 16 → A 16 → outro 4.

**Vibes**

- **tranqui** (78): Base.
- **arriba** (88): Jazzhop: hats más llenos, bajo más activo.
- **de noche** (70): Filtro más cerrado, reverb, acordes bVImaj7. (suma `pad`)

**Pedidos que lo activan** — es: lofi, lo-fi, para estudiar, chill · en: lofi, lo-fi hip hop, chillhop, study beats · pt: lofi · artistas (sólo como palabra clave): Nujabes, J Dilla, ChilledCow/Lofi Girl, Jinsang, Idealism. **Fallback:** `latin_lofi`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Convenciones ampliamente documentadas; coincide con los grooves actuales del motor.

**Fuentes:** [Wikipedia — Lo-fi music (lo-fi hip hop)](https://en.wikipedia.org/wiki/Lo-fi_music)

---

### Electrónica chill (deep/chill house)
<a id="chill-house"></a>

`chill_house` · Global · familia `electronic` · confianza **alta** · playa 4/5

Four on the floor suave, bajo en contratiempo, hats abiertos en el '&', pads con sidechain y arpegios pluck.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 100-110, punto dulce **106** · real: ♩ = 100-124 (el motor topa en 110: chill house/tropical).
- **Feel:** swing16 0.04 — Casi recto, leve swing en hats.

**Percusión** (definitorios: `kick`, `hatOpen`)

```
kick     x--- x--- x--- x---
clap     ---- x--- ---- x---
hatOpen  --o- --o- --o- --o-
hat      -.-. -.-. -.-. -.-.
```

Kick en negras, clap en 2 y 4, hat abierto en cada '&'.

**Bajo**

```
offbeat  --R- --R- --R- --R-
deep     R~-R ~--5 ~-R~ --8-
```

- `offbeat`: Bajo en el contratiempo con sidechain.
- `deep`: Deep house sincopado.

**Armonía** — modos: minor, dorian · extensiones: m7, m9, maj7, sus · ritmo armónico: 1 acorde cada 1-2 compases

- `i7 – iv9` — vamp deep
- `vi – IV – I – V` — tropical
- `i9 – VImaj7 – III – VII` — emotivo
- Acordes de stab con 9 y 11.

**Comping**

```
pad    X~~~ ~~~~ ~~~~ ~~~~
stabs  --x~ --x~ --x~ --x~
```

- `pad`: Pad con sidechain (bus 'pumped').
- `stabs`: Stabs de acorde deep.

**Melodía** — rango 1 octava · lead: `pluck`, `kalimba`, `marimba`, `vibes` · adornos: arpegio, delay 1/8 con punto. Arpegios y motivos cortos repetitivos.

```
célula 1  x-x- x-x- x-x- x-x-
célula 2  --x- --x- --x- x-x-
```

**Instrumentación** — comp: pad, piano, marimba, kalimba · lead: pluck, kalimba, marimba, vibes · bajo: synth · color: flute · percusión sampleada: clap, hat, hatOpen · percusión sintetizada: kick.

**Forma** (120 compases del motor ≈ 4.53 min a 106): intro 16 → A 16 → B 16 → break 8 → B 16 → A 16 → A 16 → outro 16.

**Vibes**

- **tranqui** (104): Sin clap, pad y kalimba. (apaga `clap`)
- **arriba** (110): Hats completos, arpegio.
- **de noche** (104): Deep: bajo sincopado, filtro. (apaga `hat`; suma `pad`)

**Pedidos que lo activan** — es: electrónica, electronica, house, chill house, deep house · en: electronic, chill house, deep house, downtempo · pt: eletrônica, house · artistas (sólo como palabra clave): Bonobo, Kerala Dust, Lane 8, Nicola Cruz, Rodriguez Jr.. **Fallback:** `tropical_house`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Convenciones de house documentadas; coinciden con los grooves 'electronic' del motor.

**Fuentes:** [Wikipedia — Deep house](https://en.wikipedia.org/wiki/Deep_house) · [Wikipedia — Tropical house](https://en.wikipedia.org/wiki/Tropical_house)

---

### Jazz (swing/cool/lounge)
<a id="jazz-lounge"></a>

`jazz_lounge` · EE.UU. / global · familia `jazz` · confianza **alta** · playa 4/5

Swing de corcheas en tresillo, ride 'ding ding-a ding', hi-hat en 2 y 4, walking bass y comping de piano en Charleston; cool y relajado.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 72-110, punto dulce **90** · real: ♩ = 70-140 (balada 60-72 = half time).
- **Feel:** swing8 0.667 — Corcheas en tresillo: el '&' cae a 2/3 del tiempo (en el motor: paso 2 de cada negra +2/3 de semicorchea).

**Percusión** (definitorios: `ride`, `hatPedal`)

```
ride        x--- x-o- x--- x-o-
hatPedal    ---- x--- ---- x---
kick        o--- o--- o--- o---
snareGhost  ---- --o- ---- --o-
```

Ride: 1, 2, 2-&(swing), 3, 4, 4-&; hi-hat de pie en 2 y 4; bombo 'feathering' muy suave en negras.

**Bajo**

```
walking   R~~~ 3~~~ 5~~~ a~~~
two_feel  R~~~ ~~~~ 5~~~ ~~~~
```

- `walking`: Walking en negras: raíz, tono del acorde, tono del acorde, aproximación cromática al próximo.
- `two_feel`: 'En 2' para la primera vuelta.

**Armonía** — modos: major, minor, dorian · extensiones: 7, 9, 13, b9, #11, m7b5, 6/9 · ritmo armónico: 1-2 acordes por compás

- `ii7 – V7 – Imaj7` — la cadencia
- `Imaj7 – vi7 – ii7 – V7` — turnaround
- `iii7 – VI7 – ii7 – V7` — turnaround extendido
- `ii7b5 – V7b9 – i6` — menor
- `Imaj7 – bII7 – Imaj7` — sustituto tritonal
- Guide tones (3ra y 7ma) por grado conjunto.

**Comping**

```
piano  x--- --x- ---- ----
piano  --x- ---- --x- x---
```

- `piano`: Charleston (1 y 2-&) con voicings sin raíz.
- `piano`: Comping anticipado.

**Melodía** — rango 2 octavas · lead: `sax`, `trumpet`, `vibes`, `piano` · adornos: notas de aproximación, enclosures, blue notes. Head de 8 compases + solos sobre la forma.

```
célula 1  x-x- x-x- x~~~ ----
célula 2  --x- x-x- x-x~ ~~~~
```

**Instrumentación** — comp: piano, rhodes, vibes · lead: sax, trumpet, vibes, clarinet, piano · bajo: upright · percusión sampleada: ride, hatPedal, snareGhost, brush · percusión sintetizada: kick.

**Forma** (96 compases del motor ≈ 4.27 min a 90): intro 4 → A 8 → A 8 → B 8 → A 8 → solo 32 → A 8 → B 8 → A 8 → outro 4.

**Vibes**

- **tranqui** (84): Escobillas (brush) en vez de ride, two-feel. (apaga `snareGhost`; suma `brush`)
- **arriba** (108): Walking todo el tema, ride pleno, solos.
- **de noche** (72): Balada: half time, Rhodes, sax con reverb. (apaga `kick`; suma `rhodes`)

**Pedidos que lo activan** — es: jazz, jazzy, swing, lounge · en: jazz, cool jazz, lounge, swing · pt: jazz · artistas (sólo como palabra clave): Miles Davis, Chet Baker, Bill Evans, Dave Brubeck, Stan Getz. **Fallback:** `bossa_nova`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Convenciones estándar de swing; coinciden con los grooves 'jazz' del motor.

**Fuentes:** [Wikipedia — Swing (jazz performance style)](https://en.wikipedia.org/wiki/Swing_(jazz_performance_style)) · [Wikipedia — Cool jazz](https://en.wikipedia.org/wiki/Cool_jazz)

---

### Latin lofi
<a id="latin-lofi"></a>

`latin_lofi` · Global / Latinoamérica · familia `lofi` · confianza **media** · playa 5/5 · hereda de `lofi_hiphop`

Lofi con alma latina: nylon, Rhodes, shaker y conga suaves, bombo en tresillo y algún güiro; nostalgia de verano.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 70-90, punto dulce **80** · real: ♩ = 70-90.
- **Feel:** swing16 0.26 — Swing de 16avos ~ 56-62% (MPC); snare un pelo tarde ('lazy').

**Percusión** (definitorios: `kick`, `shakerDown`)

```
kick        x--- --x- --x- ----
rim         ---- x--- ---- x---
hat         o.o. o.o. o.o. o.o.
shakerDown  o.o. o.o. o.o. o.o.
conga       ---- ---- --o- o-o-
guiroShort  ---- ---- ---- oo--
crackle     o--- o--- o--- o---
```

Bombo en tresillo (0, 6, 10 = 3-3-2 latino) con rim en 2 y 4; conga y güiro como color.

**Bajo**

```
lofi  R~~~ ~~-- --5~ R~--
```

- `lofi`: Sine/upright, notas largas.

**Armonía** — modos: major, dorian, minor · extensiones: maj7, maj9, m9, 13, sus · ritmo armónico: 1 acorde por compás

- `ii9 – V13 – Imaj9 – vi9` — clásica
- `IVmaj7 – iii7 – vi9 – V7sus` — bajada
- `i9 – iv9` — vamp dórico
- `Imaj7 – bIIImaj7 – bVImaj7 – bIImaj7` — noche
- Voicings de jazz con 9nas; loops de 4.

**Comping**

```
nylon   X~~~ ~~x~ ~~x~ ~~~~
rhodes  X~~~ ~~~~ --x~ ~~~~
```

- `nylon`: Nylon en tresillo.
- `rhodes`: Rhodes.

**Melodía** — rango 1 octava · lead: `kalimba`, `flute`, `vibes`, `sax` · adornos: pocas notas, repetición con variación mínima. Motivo corto y nostálgico.

```
célula 1  --x~ x~x~ ---- x~~~
célula 2  x~~~ ---- x~x~ ----
```

**Instrumentación** — comp: nylon, rhodes, harp · lead: flute, vibes, kalimba, marimba · bajo: upright, round · color: pad · percusión sampleada: rim, hat, shakerDown, conga, guiroShort · percusión sintetizada: kick, crackle.

**Forma** (92 compases del motor ≈ 4.6 min a 80): intro 4 → A 16 → B 16 → break 4 → A 16 → B 16 → A 16 → outro 4.

**Vibes**

- **tranqui** (78): Base.
- **arriba** (88): Jazzhop: hats más llenos, bajo más activo.
- **de noche** (70): Filtro más cerrado, reverb, acordes bVImaj7. (suma `pad`)

**Pedidos que lo activan** — es: latin lofi, lofi latino, lofi con guitarra · en: latin lofi, latin chillhop · pt: lofi latino · artistas (sólo como palabra clave): Lofi latino (playlists), Nicola Cruz, Bebel Gilberto (remixes). **Fallback:** `lofi_hiphop`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Estilo de playlist (no tradición): combinación de lofi + células latinas documentadas (tresillo).

**Fuentes:** [Wikipedia — Lo-fi music (lo-fi hip hop)](https://en.wikipedia.org/wiki/Lo-fi_music) · [Wikipedia — Clave (rhythm)](https://en.wikipedia.org/wiki/Clave_(rhythm))

**El motor necesita:** comp nylon en paleta lofi.

---

### Cumbia chill
<a id="chill-cumbia"></a>

`chill_cumbia` · Argentina / Latinoamérica · familia `cumbia` · confianza **media** · playa 5/5 · hereda de `cumbia_argentina`

La cumbia bajada de revoluciones para la arena: güiro suave, marimba o vibráfono, Rhodes en contratiempo, pad y bajo redondo.

- **Compás:** 2/4 (escrito también en 4/4) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 80-92, punto dulce **86** · real: ♩ = 80-92.
- **Feel:** straight — Recto. El güiro va levemente adelantado en la 'a' (empuja).

**Percusión** (definitorios: `guiroLong`, `guiroShort`)

```
kick          x--- ---- x--- ----
guiroLong     x--- x--- x--- x---
guiroShort    --o- --o- --o- --o-
tumba         ---- --o- ---- --o-
shakerDown    o.o. o.o. o.o. o.o.
congaSlap     ---- ---- ---- ----
timbaleHigh   ---- ---- ---- ----
cowbellMuted  ---- ---- ---- ----
```

El 'ch-chiki' del güiro (largo en el tiempo + dos cortos en '&-a') es la firma; las tumbadoras abren en '&' y 'a' del 2 y del 4. Timbal sólo en fills/remates.

**Bajo**

```
chill      R~~~ ~~~~ 5~~~ ~~~~
chill_mov  R~~~ --5- R~~~ --5-
```

- `chill`: Redondo y largo.
- `chill_mov`: Cumbia básica, suave.

**Armonía** — modos: minor, major, harmonic_minor · extensiones: tríadas, V7, a lo sumo m7 en el i · ritmo armónico: 1 acorde cada 1-2 compases de 4/4

- `i – iv – V7 – i` — la más típica en menor
- `I – IV – V7 – I` — mayor, alegre
- `i – VII – VI – V7` — cadencia andaluza, estribillos
- `i – VII – III – V7` — variante de puente
- Armonía simple; el color está en el ritmo y el acordeón/teclado.

**Comping**

```
rhodes  --x- --x- --x- --x-
pad     X~~~ ~~~~ ~~~~ ~~~~
```

- `rhodes`: Rhodes en contratiempo.
- `pad`: Pad.

**Melodía** — rango 1.5 octavas (G4-C6) · lead: `accordion`, `keytar`, `clarinet`, `flute` · adornos: terceras paralelas (acordeón), mordentes, arrastre cromático a la nota larga. Frases de 2 compases pregunta/respuesta, muchas corcheas y notas repetidas; terceras paralelas.

```
célula 1  x~~- x-x- x~~- x-x-
célula 2  x-x- x~~~ x-x- x~~~
célula 3  -x-x -x~~ -x-x -x~~
```

**Instrumentación** — comp: rhodes, marimba, nylon, pad · lead: marimba, vibes, flute, accordion · bajo: round, upright · color: kalimba · percusión sampleada: guiroLong, guiroShort, tumba, shakerDown.

**Forma** (100 compases del motor ≈ 4.65 min a 86): intro 8 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → A 16 → outro 8.

**Vibes**

- **tranqui** (84): Base.
- **arriba** (92): Vuelven los cortos del güiro 'chiki' y el congaSlap. (suma `congaSlap`)
- **de noche** (82): Delay en marimba, filtro. (apaga `shakerDown`)

**Pedidos que lo activan** — es: cumbia chill, cumbia tranqui, cumbia lenta, cumbia para la playa · en: chill cumbia, slow cumbia · artistas (sólo como palabra clave): Kumbia Queers (versiones tranquis), Chancha Vía Circuito, Nicola Cruz. **Fallback:** `cumbia_argentina`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Variante de producción sobre cumbia argentina.

**Fuentes:** [Music Will / Jamzone — Cumbia lesson (güiro 'and-a', bombo en negras)](https://jamzone.musicwill.org/wp-content/uploads/2021/04/Cumbia-Print-Lessons-2.pdf) · [Sounds and Colours — The story of ZZK Records, Argentina's home of digital cumbia](https://soundsandcolours.com/articles/argentina/the-story-of-zzk-records-argentinas-home-of-digital-cumbia-1281/)

**El motor necesita:** comp rhodes en paleta cumbia.

---

### Cumbia digital / nu-cumbia
<a id="nu-cumbia"></a>

`nu_cumbia` · Buenos Aires (ZZK, Zizek) y región andina · familia `cumbia` · confianza **media** · playa 5/5 · hereda de `cumbia_argentina`

El sonido ZZK: cumbia con downtempo, dub y folklore andino; bajo sinte, güiro digital, flautas, charango y ecos.

- **Compás:** 2/4 (escrito también en 4/4) · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 86-104, punto dulce **94** · real: ♩ = 86-104 (a veces medio tiempo).
- **Feel:** straight — Recto. El güiro va levemente adelantado en la 'a' (empuja).

**Percusión** (definitorios: `guiroLong`, `guiroShort`)

```
kick          x--- ---- x-x- ----
guiroLong     x--- x--- x--- x---
guiroShort    --oo --oo --oo --oo
rim           ---- x--- ---- x---
tumba         ---- --o- ---- --oo
hat           -.-. -.-. -.-. -.-.
congaSlap     ---- ---- ---- ----
timbaleHigh   ---- ---- ---- ----
cowbellMuted  ---- ---- ---- ----
```

El 'ch-chiki' del güiro (largo en el tiempo + dos cortos en '&-a') es la firma; las tumbadoras abren en '&' y 'a' del 2 y del 4. Timbal sólo en fills/remates.

**FX del género:**

- `leadDelay`: 1/8 con punto, feedback 0.4, filtrado
- `note`: Herencia dub.

**Bajo**

```
digital  R~~~ --5- 5~~~ --R~
dub      R~~~ ~~~~ --5~ R~--
```

- `digital`: Sub sinte con glide.
- `dub`: Más espacio.

**Armonía** — modos: minor, major, harmonic_minor · extensiones: tríadas, V7, a lo sumo m7 en el i · ritmo armónico: 1 acorde cada 1-2 compases de 4/4

- `i – iv – V7 – i` — la más típica en menor
- `I – IV – V7 – I` — mayor, alegre
- `i – VII – VI – V7` — cadencia andaluza, estribillos
- `i – VII – III – V7` — variante de puente
- Armonía simple; el color está en el ritmo y el acordeón/teclado.

**Comping**

```
charango  --xx --xx --xx --xx
pad       X~~~ ~~~~ ~~~~ ~~~~
```

- `charango`: Charango picado.
- `pad`: Pad.

**Melodía** — rango 1 octava pentatónica · lead: `flute`, `charango`, `kalimba`, `pluck` · adornos: delay 1/8 con punto, flauta con soplo. Motivos andinos cortos con eco.

```
célula 1  x~xx ~~x~ ---- x~~~
célula 2  x-xx -x~~ x~~~ ----
```

**Instrumentación** — comp: charango, pad, marimba · lead: flute, charango, kalimba, pluck · bajo: synth, sub808 · color: kalimba · percusión sampleada: guiroLong, guiroShort, rim, tumba, hat · percusión sintetizada: kick.

**Forma** (100 compases del motor ≈ 4.26 min a 94): intro 8 → A 16 → B 8 → A 16 → break 4 → solo 16 → B 8 → A 16 → outro 8.

**Vibes**

- **tranqui** (90): Medio tiempo, charango y flauta con eco. (apaga `hat`)
- **arriba** (102): Hats y bajo más activo.
- **de noche** (92): Dub: delays largos, filtro cerrado. (apaga `guiroShort`; suma `pad`)

**Pedidos que lo activan** — es: cumbia digital, nu cumbia, cumbia electrónica, zzk, folktrónica · en: digital cumbia, nu-cumbia, electro cumbia, folktronica · pt: cúmbia digital · artistas (sólo como palabra clave): Chancha Vía Circuito, El Remolón, Frikstailers, Nicola Cruz, Tremor, Dengue Dengue Dengue. **Fallback:** `chill_cumbia`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Escena y sonido verificados (Sounds and Colours, WOMEX, Remezcla).

**Fuentes:** [Sounds and Colours — The story of ZZK Records, Argentina's home of digital cumbia](https://soundsandcolours.com/articles/argentina/the-story-of-zzk-records-argentinas-home-of-digital-cumbia-1281/) · [Sounds and Colours — Classic, yet modern: ZZK Records and digital cumbia](https://soundsandcolours.com/articles/argentina/classic-yet-modern-zzk-records-and-digital-cumbia-10942/) · [WOMEX — Chancha Vía Circuito](https://www.womex.com/virtual/zzk_records/chancha_via_circuito) · [Remezcla — ZZK Records documentary](https://remezcla.com/features/film/zzk-records-a-musical-journey-documentary/)

**El motor necesita:** comp charango; delay de lead.

---

### Tropical house
<a id="tropical-house"></a>

`tropical_house` · Global (2013-) · familia `electronic` · confianza **alta** · playa 5/5 · hereda de `chill_house`

House lento y soleado: marimba, flauta/pan flute y steel-like plucks sobre four on the floor suave y pads con sidechain.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 100-110, punto dulce **104** · real: ♩ = 100-115.
- **Feel:** swing16 0.04 — Casi recto, leve swing en hats.

**Percusión** (definitorios: `kick`, `hatOpen`)

```
kick     x--- x--- x--- x---
clap     ---- x--- ---- x---
hatOpen  --o- --o- --o- --o-
hat      -.-. -.-. -.-. -.-.
```

Kick en negras, clap en 2 y 4, hat abierto en cada '&'.

**Bajo**

```
offbeat  --R- --R- --R- --R-
deep     R~-R ~--5 ~-R~ --8-
```

- `offbeat`: Bajo en el contratiempo con sidechain.
- `deep`: Deep house sincopado.

**Armonía** — modos: major · extensiones: add9, sus2, maj7 · ritmo armónico: 1 acorde por compás

- `vi – IV – I – V` — clásica
- `I – V – vi – IV` — pop
- `IV – V – iii – vi` — emotiva
- Mayor y brillante (sin pasar de 5 kHz).

**Comping**

```
pad    X~~~ ~~~~ ~~~~ ~~~~
stabs  --x~ --x~ --x~ --x~
```

- `pad`: Pad con sidechain (bus 'pumped').
- `stabs`: Stabs de acorde deep.

**Melodía** — rango 1 octava · lead: `marimba`, `flute`, `kalimba`, `pluck`, `sax` · adornos: marimba con delay, pitch-down de pluck. Hooks cortos de marimba o flauta (originales).

```
célula 1  x-xx -x-x x~~~ ----
célula 2  --x- x-x~ x~~~ ----
```

**Instrumentación** — comp: pad, nylon, marimba · lead: marimba, flute, kalimba, sax · bajo: synth, round · color: steelGuitar · percusión sampleada: clap, hat, hatOpen, shakerDown · percusión sintetizada: kick.

**Forma** (120 compases del motor ≈ 4.62 min a 104): intro 16 → A 16 → B 16 → break 8 → B 16 → A 16 → A 16 → outro 16.

**Vibes**

- **tranqui** (104): Sin clap, pad y kalimba. (apaga `clap`)
- **arriba** (110): Hats completos, arpegio.
- **de noche** (104): Deep: bajo sincopado, filtro. (apaga `hat`; suma `pad`)

**Pedidos que lo activan** — es: tropical house, house tropical, electrónica de playa · en: tropical house, trop house · pt: tropical house · artistas (sólo como palabra clave): Kygo, Thomas Jack, Klangkarussell, Robin Schulz, Lost Frequencies. **Fallback:** `chill_house`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza alta:** Tempo e instrumentación verificados (Wikipedia, eMastered).

**Fuentes:** [Wikipedia — Tropical house](https://en.wikipedia.org/wiki/Tropical_house) · [eMastered — Tropical house music guide (100-115 BPM, marimba, steel drums)](https://emastered.com/blog/tropical-house-music)

---

### Bossa lofi
<a id="bossa-lofi"></a>

`bossa_lofi` · Global · familia `lofi` · confianza **media** · playa 5/5 · hereda de `bossa_nova`

Bossa en medio tiempo con estética lofi: batida de nylon, rim en clave, Rhodes, vinilo y swing de MPC. Equivale a los grooves actuales de 'bossa' del motor.

- **Compás:** 4/4 (bossa en half time) · 16 pasos por compás del motor (16n), el bpm cuenta la negra · 16 pasos = 1 compás de 4/4; la clave bossa ocupa 32.
- **Tempo motor:** 74-88, punto dulce **80** · real: ♩ = 74-88 (bossa a mitad de velocidad).
- **Feel:** swing16 0.18 — Swing de MPC suave.

**Percusión** (definitorios: `rim`)

```
rim         x--- --x- ---- x--- | ---- x--- --x- ----
kick        x--- --x- x--- --x-
shakerDown  o.o. o.o. o.o. o.o.
crackle     o--- o--- o--- o---
hatPedal    ---- ---- ---- ----
```

Clave bossa 3-2 en 32 pasos (semicorcheas): 0, 6, 12 | 20, 26. Bombo de surdo en semicorcheas: 1, 2-&, 3, 4-&.

**Bajo**

```
bossa_lofi  R~~~ ~~5~ 5~~~ ~~R~
```

- `bossa_lofi`: Surdo a medio tiempo.

**Armonía** — modos: major, minor, dorian, lydian · extensiones: maj7, 9, 6/9, m7, 7b9, 13, m7b5, #11 · ritmo armónico: 1 acorde cada compás de 2/2 (a veces 2)

- `Imaj7 – II7 – ii7 – V7` — clásica (II7 = V/V)
- `ii7 – V7 – Imaj7 – VI7` — turnaround
- `i7 – iv7 – bVII7 – bIIImaj7 – ii7b5 – V7b9` — menor
- `Imaj7 – bIIdim7 – ii7 – V7` — cromática de paso
- Voice leading cromático en voces internas; bajo a veces pedal.

**Comping**

```
nylon   X~~~ ~~x~ ~~~~ x~~~ | ~~~~ x~~~ ~~x~ ~~~~
rhodes  X~~~ ~~~~ ~~~~ ~~~~
```

- `nylon`: Dedos en la clave (32 pasos).
- `rhodes`: Rhodes largo.

**Melodía** — rango 1.5 octavas (registro medio, sin gritos) · lead: `flute`, `sax`, `vibes`, `clarinet`, `piano` · adornos: notas largas sobre tensiones (9, 11#, 13), anticipaciones de corchea, cromatismos descendentes. Melodías cantabiles, mucho movimiento por grado y saltos a tensiones.

```
célula 1  x~~x ~~x~ ~~x~ x~~~
célula 2  --x~ x~x~ x~~~ ~~~~
célula 3  x-x- x~~~ --x- x~~~
```

**Instrumentación** — comp: nylon, rhodes, vibes · lead: flute, vibes, sax, kalimba · bajo: upright, round · color: pad · percusión sampleada: rim, shakerDown · percusión sintetizada: kick, crackle.

**Forma** (88 compases del motor ≈ 4.4 min a 80): intro 4 → A 8 → A 8 → B 8 → A 8 → solo 16 → B 8 → A 8 → A 8 → A 8 → outro 4.

**Vibes**

- **tranqui** (78): Base.
- **arriba** (88): Shaker en 16avos, bajo más activo.
- **de noche** (76): Rhodes, filtro cerrado, reverb. (apaga `shakerDown`; suma `pad`)

**Pedidos que lo activan** — es: bossa lofi, bossa chill, bossa para estudiar · en: bossa lofi, lofi bossa, bossa chillhop · pt: bossa lofi · artistas (sólo como palabra clave): (playlists de bossa lofi), Bebel Gilberto (remixes). **Fallback:** `bossa_nova`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Estilo de playlist; bossa (fuentes de bossa) a medio tiempo.

**Fuentes:** [Premier Guitar — Rhythm Rules: Brazilian Guitar 101](https://www.premierguitar.com/rhythm-rules-brazilian-guitar-101) · [Wikipedia — Lo-fi music (lo-fi hip hop)](https://en.wikipedia.org/wiki/Lo-fi_music)

---

### Pop electrónico
<a id="pop-electro"></a>

`pop_electro` · Argentina (2000s-2010s) / global · familia `pop` · confianza **media** · playa 2/5

Electropop bailable: bombo en negras, bajo sinte en corcheas, palmas en 2 y 4, sintes brillantes y estribillos que levantan.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 96-110, punto dulce **106** · real: ♩ = 110-128 (el motor topa en 110).
- **Feel:** straight — Cuantizado.

**Percusión** (definitorios: `kick`, `clap`)

```
kick     x--- x--- x--- x---
clap     ---- x--- ---- x---
hat      -.o. -.o. -.o. -.o.
hatOpen  --o- --o- --o- --o-
```

Four on the floor con palmas en 2 y 4; hats abiertos en el '&'.

**Bajo**

```
octavas  R-8- R-8- R-8- R-8-
pulso    R-R- R-R- R-R- R-R-
```

- `octavas`: Bajo sinte en corcheas con octava (disco/electro).
- `pulso`: Corcheas en la raíz.

**Armonía** — modos: major, minor · extensiones: tríadas, add9, sus2 · ritmo armónico: 1 acorde por compás

- `vi – IV – I – V` — estribillo
- `I – V – vi – IV` — pop
- `i – VI – III – VII` — menor dramático
- Diatónica, foco en el gancho.

**Comping**

```
stabs  --x- --x- --x- --x-
pad    X~~~ ~~~~ ~~~~ ~~~~
```

- `stabs`: Sinte corto en contratiempo.
- `pad`: Pad brillante (sin pasar 5 kHz).

**Melodía** — rango 1 octava · lead: `pluck`, `keytar`, `marimba` · adornos: arpegios de sinte, pitch-up en el pre-estribillo. Motivos cortos repetidos (originales).

```
célula 1  x-x- x-x- x~~~ ----
célula 2  --x- x-x~ x-x- x~~~
```

**Instrumentación** — comp: stabs, pad, piano · lead: pluck, keytar, marimba · bajo: synth · color: electricGuitar · percusión sampleada: clap, hat, hatOpen · percusión sintetizada: kick.

**Forma** (112 compases del motor ≈ 4.23 min a 106): intro 8 → A 16 → B 8 → A 16 → B 8 → break 8 → B 16 → A 16 → B 8 → outro 8.

**Vibes**

- **tranqui** (98): Sin palmas, pad y pluck suave, bajo en negras. (apaga `clap`, `hatOpen`)
- **arriba** (110): Completo, key_up final.
- **de noche** (100): Filtro, delay en el lead, menor. (apaga `hat`)

**Pedidos que lo activan** — es: pop electrónico, electropop, pop bailable · en: electropop, synth pop · pt: pop eletrônico · artistas (sólo como palabra clave): Miranda!, Tan Biónica, Virus. **Fallback:** `chill_house`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Convenciones de producción de electropop.

**Fuentes:** [Wikipedia — Electropop](https://en.wikipedia.org/wiki/Electropop)

---

### Pop latino
<a id="latin-pop"></a>

`latin_pop` · Latinoamérica (2010s-2020s) · familia `pop` · confianza **media** · playa 3/5

Pop latino actual: base de dembow liviano o pop en 4/4, guitarra nylon o sintes, estribillo grande y producción limpia.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 86-106, punto dulce **94** · real: ♩ = 86-106.
- **Feel:** straight — Cuantizado.

**Percusión** (definitorios: `kick`)

```
kick        x--- x--- x--- x---
snareClap   ---x --x- ---x --x-
hat         o-o- o-o- o-o- o-o-
shakerDown  o.o. o.o. o.o. o.o.
```

Dembow suave (snare 3+3+2) o kick en negras con snare en 2 y 4 según la sección.

En la sección `A`:

```
snareClap  ---- x--- ---- x---
```

**Bajo**

```
pop_latino  R~~~ ~~R~ R~~~ ~~R~
balada      R~~~ ~~~~ 5~~~ ~~~~
```

- `pop_latino`: Sub en 3-3-2.
- `balada`: Largo para baladas.

**Armonía** — modos: minor, major · extensiones: add9, m7 · ritmo armónico: 1 acorde por compás

- `i – VI – III – VII` — loop
- `vi – IV – I – V` — estribillo
- `i – iv – VII – III` — loop
- Loops de 4.

**Comping**

```
nylon  X~~~ ~~x~ ~~x~ ~~~~
pad    X~~~ ~~~~ ~~~~ ~~~~
```

- `nylon`: Nylon en tresillo.
- `pad`: Pad.

**Melodía** — rango 1 octava · lead: `marimba`, `pluck`, `flute`, `nylon` · adornos: notas repetidas, slides cortos. Hook corto de 2 compases (original).

```
célula 1  --x- x-x~ --x- x~~~
célula 2  x~~x ~~x~ x-x- x~~~
```

**Instrumentación** — comp: nylon, pad, piano · lead: marimba, pluck, flute · bajo: sub808, synth · color: brass · percusión sampleada: hat, shakerDown · percusión sintetizada: kick, snareClap.

**Forma** (100 compases del motor ≈ 4.26 min a 94): intro 4 → A 16 → B 8 → A 16 → B 8 → break 4 → B 16 → A 16 → B 8 → outro 4.

**Vibes**

- **tranqui** (88): Balada pop: snare en 2 y 4 suave, nylon. (apaga `snareClap`)
- **arriba** (102): Dembow pleno, brass en el estribillo. (suma `brass`)
- **de noche** (90): Filtrado, sub largo. (apaga `hat`)

**Pedidos que lo activan** — es: pop latino, pop, pop en español · en: latin pop · pt: pop latino · artistas (sólo como palabra clave): Shakira, Lali, Tini, Karol G, Emilia. **Fallback:** `reggaeton`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Convenciones de producción actuales.

**Fuentes:** [Wikipedia — Latin pop](https://en.wikipedia.org/wiki/Latin_pop) · [Wikipedia — Dembow beat](https://en.wikipedia.org/wiki/Dembow_beat)

**El motor necesita:** lane snareClap; bass sub808.

---

### Trap argentino
<a id="trap-argentino"></a>

`trap_argentino` · Argentina (2017-) · familia `urbano` · confianza **media** · playa 2/5

Trap en half time: 808 largo con glides, snare/clap en el 3, hats en semicorcheas con redobles, pads oscuros.

- **Compás:** 4/4 (half time) · 16 pasos por compás del motor (16n), el bpm cuenta la negra · 16 pasos = 1 compás en half time.
- **Tempo motor:** 64-80, punto dulce **70** · real: ♩ = 130-160 contado en doble (half time 65-80).
- **Feel:** straight — Cuantizado; redobles de hat en tresillos de 16avo.

**Percusión** (definitorios: `kick808`, `snareClap`, `hat`)

```
kick808    x--- ---x --x- ----
snareClap  ---- ---- x--- ----
hat        oooo oooo .ooo oooo
hatOpen    ---- ---- ---- --o-
```

Snare/clap en el 3 (half time). Hats en 16avos con un hueco y redobles (el motor puede subdividir un paso en 3).

**Bajo**

```
808  R~~~ ~~~R ~~R~ ~~~~
```

- `808`: 808 siguiendo al bombo, glide a la octava en el último.

**Armonía** — modos: minor, harmonic_minor, phrygian · extensiones: m7, m9 · ritmo armónico: 1 acorde cada 1-2 compases

- `i – VI` — loop
- `i – iv – VI – V` — loop menor armónico
- `i – bII` — frigio oscuro
- Loops de 2-4 compases, oscuros.

**Comping**

```
pad    X~~~ ~~~~ ~~~~ ~~~~
piano  X~~~ ---- x~~~ ----
```

- `pad`: Pad oscuro.
- `piano`: Piano/campana melancólico.

**Melodía** — rango 1 octava · lead: `pluck`, `flute`, `vibes`, `kalimba` · adornos: notas largas con vibrato, pitch slides. Melodía de 'loop' minimal (original).

```
célula 1  x~x~ x~x~ ---- x~~~
célula 2  x-x- x~~~ x-x- x~~~
```

**Instrumentación** — comp: pad, piano · lead: pluck, flute, vibes · bajo: sub808 · color: kalimba · percusión sampleada: hat, hatOpen · percusión sintetizada: kick808, snareClap.

**Forma** (84 compases del motor ≈ 4.8 min a 70): intro 4 → A 16 → B 8 → A 16 → break 4 → B 8 → A 8 → A 16 → outro 4.

**Vibes**

- **tranqui** (66): Hats menos densos, piano, sin redobles. (apaga `hatOpen`)
- **arriba** (78): Redobles de hat, 808 más saturado.
- **de noche** (68): Pad y reverb, piano filtrado.

**Pedidos que lo activan** — es: trap, trap argentino, trapero · en: trap, latin trap · pt: trap · artistas (sólo como palabra clave): Duki, YSY A, Cazzu, Khea. **Fallback:** `reggaeton`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Convenciones de trap ampliamente documentadas.

**Fuentes:** [Wikipedia — Latin trap](https://en.wikipedia.org/wiki/Latin_trap) · [Wikipedia — Trap music](https://en.wikipedia.org/wiki/Trap_music)

**El motor necesita:** lanes kick808/snareClap; bass sub808; subdivisión de pasos para redobles de hat.

---

### Hip hop argentino (boom bap / freestyle)
<a id="hip-hop-argentino"></a>

`hip_hop_argentino` · Argentina (escena de batallas, 2010s-) · familia `urbano` · confianza **media** · playa 3/5 · hereda de `lofi_hiphop`

Boom bap de batalla y freestyle: bombo y redoblante secos, samples de soul/jazz (aquí, Rhodes y piano), bajo gordo.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 82-98, punto dulce **90** · real: ♩ = 82-98.
- **Feel:** swing16 0.2 — Swing de MPC.

**Percusión** (definitorios: `kick`, `snare`)

```
kick     x--- ---- x-x- -x--
snare    ---- x--- ---- x---
hat      o.o. o.o. o.o. o.o.
crackle  ---- ---- ---- ----
```

Kick en 1 y 3-&, snare en 2 y 4 con ghosts, hats en corcheas swingueadas con velocidad variable. Crujido de vinilo siempre.

**Bajo**

```
boom_bap  R~~~ ~~~~ R~R~ -5~-
```

- `boom_bap`: Sigue al bombo.

**Armonía** — modos: major, dorian, minor · extensiones: maj7, maj9, m9, 13, sus · ritmo armónico: 1 acorde por compás

- `ii9 – V13 – Imaj9 – vi9` — clásica
- `IVmaj7 – iii7 – vi9 – V7sus` — bajada
- `i9 – iv9` — vamp dórico
- `Imaj7 – bIIImaj7 – bVImaj7 – bIImaj7` — noche
- Voicings de jazz con 9nas; loops de 4.

**Comping**

```
rhodes  X~~~ ~~~~ --x~ ~~~~
```

- `rhodes`: Rhodes con tremolo + wow de cinta (Vibrato 0.5 Hz depth 0.02).

**Melodía** — rango 1 octava · lead: `kalimba`, `flute`, `vibes`, `sax` · adornos: pocas notas, repetición con variación mínima. Motivo corto y nostálgico.

```
célula 1  --x~ x~x~ ---- x~~~
célula 2  x~~~ ---- x~x~ ----
```

**Instrumentación** — comp: rhodes, piano, vibes, harp · lead: flute, vibes, kalimba, clarinet, sax · bajo: upright, round · color: pad · percusión sampleada: snare, hat · percusión sintetizada: kick, crackle.

**Forma** (108 compases del motor ≈ 4.8 min a 90): intro 4 → A 16 → B 16 → break 4 → A 16 → B 16 → A 16 → B 16 → outro 4.

**Vibes**

- **tranqui** (84): Rhodes y piano, hats suaves.
- **arriba** (96): Bombo más lleno, scratch-like stabs.
- **de noche** (86): Filtrado, reverb. (suma `pad`)

**Pedidos que lo activan** — es: hip hop, rap, freestyle, boom bap, batalla · en: hip hop, rap, boom bap · pt: rap, hip hop · artistas (sólo como palabra clave): Wos, Trueno, Acru, Paulo Londra. **Fallback:** `lofi_hiphop`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Convenciones de boom bap.

**Fuentes:** [Wikipedia — Boom bap](https://en.wikipedia.org/wiki/Boom_bap) · [Wikipedia — Freestyle Master Series (escena de batallas en español)](https://es.wikipedia.org/wiki/Freestyle_Master_Series)

---

### Rock barrial (rock chabón)
<a id="rock-barrial"></a>

`rock_barrial` · Conurbano bonaerense, Argentina (90s-) · familia `rock` · confianza **media** · playa 1/5 · hereda de `rock_nacional`

Rock and roll de estadio y bandera: batería stone en corcheas, guitarras con crunch, bajo en corcheas, coros de cancha (aquí, unísonos de guitarra o vientos).

- **Compás:** 4/4 · 16 pasos por compás del motor (8n), el bpm cuenta la blanca · 16 pasos = 2 compases de 4/4 en corcheas.
- **Tempo motor:** 60-76, punto dulce **66** · real: ♩ = 120-152 (el motor cuenta blancas).
- **Feel:** shuffle 0.1 — Corcheas apenas arrastradas (stone).

**Percusión** (definitorios: `snare`)

```
kick     x--- xx-- x--- xx--
snare    --x- --x- --x- --x-
hat      oooo oooo oooo oooo
hatOpen  ---- ---- ---- ----
```

Kick 1, 3, 3& y snare 2 y 4, hats en corcheas (en el grid de corcheas: 16 pasos = 2 compases).

**Bajo**

```
corcheas  RRRR RRRR RRRR 5555
```

- `corcheas`: Corcheas en la raíz, cambio con quintas.

**Armonía** — modos: major, mixolydian, minor · extensiones: power chords, sus4, 7 · ritmo armónico: 1 acorde por compás

- `I – IV – I – V` — rock and roll
- `I – bVII – IV – I` — mixolidio
- `i – bVI – bVII` — épica menor
- Power chords y préstamos modales.

**Comping**

```
electricGuitar  X~x~ X~x~ X~x~ X~x~
piano           --x- --x- --x- --x-
```

- `electricGuitar`: Guitarra rítmica con crunch (Distortion 0.25, lowpass 3 kHz).
- `piano`: Piano rock and roll (opcional).

**Melodía** — rango 1 octava · lead: `electricGuitar`, `sax`, `brass` · adornos: bends, unísonos de guitarra, coro en terceras. Melodías de canto de cancha llevadas por guitarra o vientos.

```
célula 1  x~x~ x~x~ x~~~ ----
célula 2  x-x- x~~~ x-x- x~~~
```

**Instrumentación** — comp: electricGuitar, piano · lead: electricGuitar, sax, brass · bajo: punch · color: organ · percusión sampleada: snare, hat · percusión sintetizada: kick.

**Forma** (92 compases del motor ≈ 5.58 min a 66): intro 8 → A 16 → B 8 → A 16 → B 8 → solo 16 → break 4 → B 8 → outro 8.

**Vibes**

- **tranqui** (62): Balada barrial: guitarras limpias, armónica-like (melodica), half time. (apaga `hatOpen`)
- **arriba** (76): Rock and roll pleno, vientos. (suma `brass`)
- **de noche** (64): Guitarras con delay, reverb. (suma `pad`)

**Pedidos que lo activan** — es: rock barrial, rock chabón, rock de estadio, ricotero · en: argentine stadium rock · artistas (sólo como palabra clave): Los Redondos, La Renga, Los Piojos, Callejeros, Ciro y los Persas. **Fallback:** `rock_nacional`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Etiqueta sociocultural más que rítmica; grillas de rock stone estándar.

**Fuentes:** [Wikipedia — Rock barrial](https://es.wikipedia.org/wiki/Rock_barrial) · [Wikipedia — Argentine rock](https://en.wikipedia.org/wiki/Argentine_rock)

**El motor necesita:** engineBeat half; comp electricGuitar.

---

### Pop-rock latino
<a id="pop-rock-latino"></a>

`pop_rock_latino` · Latinoamérica (80s-2000s) · familia `rock` · confianza **media** · playa 3/5 · hereda de `rock_nacional`

Pop-rock radial latino: backbeat, guitarra acústica + eléctrica limpia, percusión latina de color (congas, shaker) y estribillos cantables.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 76-106, punto dulce **92** · real: ♩ = 76-120.
- **Feel:** straight — Recto; baladas con leve swing de 16avos.

**Percusión** (definitorios: `snare`)

```
kick        x--- --x- x--- ----
snare       ---- x--- ---- x---
hat         o-o- o-o- o-o- o-o-
conga       ---- ---- --o- o---
shakerDown  o.o. o.o. o.o. o.o.
hatOpen     ---- ---- ---- ----
```

Backbeat 2 y 4, bombo con la 'a' del 2; en baladas, cross-stick (rim) en vez de redoblante.

**Bajo**

```
rock_melodico  R~R~ R~5~ R~R~ 3~a~
balada         R~~~ ~~~~ 5~~~ 3~~~
```

- `rock_melodico`: Corcheas con notas de paso.
- `balada`: Blancas y negras.

**Armonía** — modos: major, minor, mixolydian · extensiones: add9, maj7, sus4, iv menor prestado · ritmo armónico: 1 acorde por compás

- `I – V – vi – IV` — himno
- `I – iii – IV – iv` — toque spinetteano
- `vi – IV – I – V` — estribillo
- `I – bVII – IV – I` — mixolidio
- Préstamos modales (iv, bVII) y bajos en movimiento son el sello melódico.

**Comping**

```
nylon           x-x- xmx- x-x- xmx-
electricGuitar  X~~~ ~~~~ X~~~ ~~~~
```

- `nylon`: Acústica rasgueada con chasquido.
- `electricGuitar`: Eléctrica limpia con chorus.

**Melodía** — rango 1.5 octavas · lead: `electricGuitar`, `piano`, `sax`, `flute` · adornos: notas largas con vibrato, frases que empiezan anacrúsicas. Melodías vocales tocadas por guitarra o sax; motivos de 2 compases.

```
célula 1  x~x~ x~x~ x~~~ ----
célula 2  --x- x-x~ x~~~ x~~~
```

**Instrumentación** — comp: nylon, electricGuitar, piano · lead: electricGuitar, sax, flute · bajo: punch, round · color: organ, strings · percusión sampleada: snare, hat, conga, shakerDown · percusión sintetizada: kick.

**Forma** (108 compases del motor ≈ 4.7 min a 92): intro 8 → A 16 → B 8 → A 16 → B 8 → solo 16 → break 4 → B 8 → A 16 → outro 8.

**Vibes**

- **tranqui** (80): Balada: rim en vez de redoblante, Rhodes, guitarra arpegiada. (apaga `hatOpen`; suma `rhodes`)
- **arriba** (106): Pop-rock: hat en corcheas, guitarra con crunch suave (sin pasar de 5 kHz). (suma `organ`)
- **de noche** (86): Dream-pop: guitarras con delay, pad, bajo largo. (apaga `hatOpen`; suma `pad`)

**Pedidos que lo activan** — es: pop rock, rock latino, rock en español · en: latin pop rock · pt: pop rock latino · artistas (sólo como palabra clave): Maná, Juanes, Enanitos Verdes, Diego Torres. **Fallback:** `rock_nacional`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Plantilla de producción.

**Fuentes:** [Wikipedia — Rock en español / rock argentino](https://en.wikipedia.org/wiki/Rock_en_espa%C3%B1ol)

**El motor necesita:** comp electricGuitar.

---

### Murga uruguaya
<a id="murga-uruguaya"></a>

`murga_uruguaya` · Montevideo, Uruguay (Carnaval) · familia `afro_rioplatense` · confianza **baja** · playa 2/5

La batería de murga (bombo, platillo y redoblante) en marcha camión, con coro polifónico (aquí, vientos/cuerdas en bloque) y retirada.

- **Compás:** 2/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra · 16 pasos = 2 compases de 2/4.
- **Tempo motor:** 90-110, punto dulce **100** · real: ♩ ≈ 95-120.
- **Feel:** swing16 0.08 — Leve.

**Percusión** (definitorios: `kick`, `snare`)

```
kick        x--x --x- x--x --x-
snare       x.o. o.x. x.o. o.x.
tambourine  --x- --x- --x- --x-
```

Plantilla: bombo (con platillo encima) en 3-3-2 por compás de 2/4 y redoblante en semicorcheas acentuadas ('marcha camión'). Validar con transcripción.

**Bajo**

```
murga  R~~5 ~~R~ R~~5 ~~R~
```

- `murga`: Opcional (la murga no usa bajo).

**Armonía** — modos: major, minor · extensiones: tríadas, 7 · ritmo armónico: 1 acorde por compás

- `I – IV – V7 – I` — cuplé
- `i – iv – V7 – i` — retirada
- Coro a 3-4 voces.

**Comping**

```
strings  X~~~ ~~~~ X~~~ ~~~~
nylon    x-xx -x-x x-xx -x-x
```

- `strings`: Bloque coral.
- `nylon`: Guitarra opcional.

**Melodía** — rango 1 octava · lead: `brass`, `accordion`, `strings` · adornos: voces en bloque (terceras/sextas), remates del bombo. Melodías corales homofónicas.

```
célula 1  x-x- x-x- x~~~ x~~~
célula 2  x~~x ~~x~ x~~~ ----
```

**Instrumentación** — comp: strings, nylon · lead: brass, accordion, strings · bajo: upright · percusión sampleada: snare, tambourine · percusión sintetizada: kick.

**Forma** (116 compases del motor ≈ 4.64 min a 100): intro 8 → A 16 → B 16 → A 16 → break 4 → B 16 → A 16 → B 16 → outro 8.

**Vibes**

- **tranqui** (92): Retirada: coro lento, redoblante con escobillas. (apaga `tambourine`)
- **arriba** (108): Marcha camión completa.
- **de noche** (94): Coro con reverb, bombo suave. (apaga `tambourine`; suma `pad`)

**Pedidos que lo activan** — es: murga, murga uruguaya, carnaval uruguayo, retirada, marcha camión · en: uruguayan murga · pt: murga · artistas (sólo como palabra clave): Agarrate Catalina, Falta y Resto, Curtidores de Hongos, La Mojigata. **Fallback:** `candombe`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza baja:** Instrumentación verificada en referencias generales; grilla de marcha camión sin transcripción.

**Fuentes:** [Wikipedia — Murga uruguaya](https://es.wikipedia.org/wiki/Murga_uruguaya)

---

### Flamenco pop / rumba
<a id="flamenco-pop"></a>

`flamenco_pop` · España (con mucha llegada en Argentina) · familia `flamenco` · confianza **media** · playa 3/5

Rumba flamenca y pop aflamencado: rasgueo de nylon 'ventilador', palmas en contratiempo, cajón y cadencia andaluza.

- **Compás:** 4/4 · 16 pasos por compás del motor (16n), el bpm cuenta la negra.
- **Tempo motor:** 90-110, punto dulce **100** · real: ♩ = 95-120.
- **Feel:** straight — Recto, con empuje.

**Percusión** (definitorios: `clap`)

```
clap       --x- --x- --x- --x-
cajonBass  x--- --x- x--- ----
cajonSlap  ---- x--- ---- x---
```

Palmas en cada contratiempo (sordas en estrofa, claras en estribillo) y cajón con bombo en tresillo.

**Bajo**

```
rumba  R~~~ ~~5~ R~~~ ~~5~
```

- `rumba`: Tresillo.

**Armonía** — modos: phrygian_dominant, minor, major · extensiones: tríadas, 7, b9 en el V · ritmo armónico: 1 acorde por compás

- `i – VII – VI – V` — cadencia andaluza
- `vi – IV – I – V` — pop
- `I – bII – I` — frigio flamenco
- La cadencia andaluza manda.

**Comping**

```
nylon  xmxx xmxx xmxx xmxx
piano  --x- --x- --x- --x-
```

- `nylon`: Rasgueo de rumba con golpe (m).
- `piano`: Piano opcional.

**Melodía** — rango 1.5 octavas · lead: `nylon`, `flute`, `trumpet` · adornos: melismas, falsetas de guitarra, 2da menor descendente. Falsetas de guitarra entre frases.

```
célula 1  x-xx -x-x -xx- x~~~
célula 2  x~x~ x~x~ x~~~ ----
```

**Instrumentación** — comp: nylon, piano · lead: nylon, flute, trumpet · bajo: upright, round · color: strings · percusión sampleada: clap, cajonBass, cajonSlap.

**Forma** (112 compases del motor ≈ 4.48 min a 100): intro 4 → A 16 → B 8 → A 16 → solo 8 → B 16 → A 16 → B 8 → A 16 → outro 4.

**Vibes**

- **tranqui** (92): Guitarra sola + palmas sordas. (apaga `cajonSlap`)
- **arriba** (108): Rumba completa.
- **de noche** (94): Frigio, reverb, flauta. (suma `pad`)

**Pedidos que lo activan** — es: flamenco, rumba, rumba flamenca, flamenquito · en: flamenco pop, rumba flamenca · pt: flamenco · artistas (sólo como palabra clave): Rosalía, Bebe, Gipsy Kings, Alejandro Sanz. **Fallback:** `bossa_nova`.

**Licencia:** Los ritmos, formas y géneros no son protegibles por sí mismos; lo protegible es la melodía y la letra (y, en litigios recientes como el del dembow, se discute si un riddim concreto lo es). Nunca citar melodías, letras, riffs ni hooks famosos; motivos siempre originales.

**Confianza media:** Rumba flamenca: convenciones estándar (palmas, rasgueo, andaluza).

**Fuentes:** [Wikipedia — Rumba flamenca](https://es.wikipedia.org/wiki/Rumba_flamenca)

---
