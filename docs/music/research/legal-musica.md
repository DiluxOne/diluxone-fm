# DiluxOne FM: música, licencias y políticas de plataforma

Relevamiento hecho el 2026-10-25 contra fuentes oficiales. **No es asesoramiento legal.** Donde dice "confirmar", lo tiene que validar un abogado de propiedad intelectual o la entidad de gestión que corresponda.

Leyenda: ✔ se puede · ⚠ con condiciones · ✖ no se puede

Fuentes que no pude leer en vivo:
- **sadaic.org.ar** estaba "en mantenimiento" (lo bajé con curl el 2026-10-25). Usé la copia de Wayback Machine del PDF oficial (snapshot del 2024-06-08).
- **aadicapif.org.ar** no respondió.
- Los Términos generales de Epidemic Sound se renderizan con JS y no se pudieron extraer. Usé los artículos del Help Center oficial, que traje por su API pública de Zendesk con fecha de actualización.

---

## 0. Epidemic Sound (plan Creator que ya pagás): ¿sirve para DiluxOne FM?

### 0.1 ¿El Creator cubre un live 24/7 monetizado en tu canal? Veredicto: ✖ como música de fondo continua (es decir, como "la radio")

**Lo que sí cubre el Creator.** Fuente: https://www.epidemicsoundhelp.com/hc/en-us/articles/26247405706386-Creator-Plan (actualizado 2026-10-24).
> "The Creator Plan is for non-commercial users who want to publish videos using Epidemic Sound's catalog … on platforms like YouTube, Facebook, Instagram, TikTok*, Twitch…"
> "Yes, you can monetize videos on your YouTube channels with no limits on views or followers."
> "The plan allows linking one account for YouTube, Facebook, Instagram, TikTok, Twitch, and one podcast RSS feed."

Hay una ambigüedad en ese texto: dice "non-commercial users" y a la vez permite monetizar. La lectura conservadora es que te cubre como creador individual que monetiza su propio canal, sin clientes ni ads pagos. Eso calza con tu caso.

**La cláusula que lo frena (aplica a todos los planes).** Fuente: https://www.epidemicsoundhelp.com/hc/en-us/articles/26254496789266-Can-Epidemic-Sound-music-be-used-for-compilations-or-music-listening-content (actualizado 2026-10-22).
> "No. Epidemic Sound music is licensed to enhance original video or audio productions—not for standalone listening experiences. Using the music on its own (or where visuals/narration are secondary to the music) is not permitted under any license type. This includes: Lyrics videos · Uploading all or part of a track against still or minimal visuals … · Music compilations · Music Playlists · **Online radio stations**"
> "Epidemic Sound reserves the right to monetize or take action against any content that uses its music in this way on YouTube or other platforms."

Esto se refuerza en el artículo sobre Content ID (https://www.epidemicsoundhelp.com/hc/en-us/articles/26253712691730-Why-was-a-Content-ID-claim-received-from-Epidemic-Sound), que entre las condiciones para disputar un reclamo pide:
> "The content is not published as a listening experience"

**Cómo se lee contra DiluxOne FM.** El producto se llama "FM", es un stream 24/7 donde lo que se consume es la música, y tiene una escena animada (playa más Estelita) que, para la cláusula, es "visual secundario". Que el chat pida temas no cambia nada: sigue siendo una "online radio station". La lectura conservadora es que **está prohibido en cualquier plan**. El riesgo concreto no es un strike: Epidemic puede reclamar el live y quedarse con los ingresos, o "take action".

**Qué sí podés hacer con Epidemic en el stream (⚠, mientras la música no sea lo principal):**
- SFX: olas, gaviotas, ladridos, transiciones.
- Stingers, jingles cortos o cortinas de segmento.
- Música en VODs o Shorts editados (recaps, clips de Estelita), que son "producción original".
- Voiceovers de locutor/DJ generados con Voices (ver 0.4).

### 0.2 Creator vs Pro vs Pro Plus. Veredicto: para este proyecto no cambia nada

Pro (https://www.epidemicsoundhelp.com/hc/en-us/articles/26247236323858-Pro-Plan):
> "You can monetize up to 3 channels per platform and create digital ads … covers content created for third parties."
> "What's not covered? … Video on Demand (VOD), Streaming VOD, Pay-per-View, virtual fitness classes, or local radio, TV shows, TV ads and cinema."

Pro agrega ads, trabajo para clientes y más canales. Ninguno de los tres planes levanta la prohibición de "listening experience / online radio", porque esa regla es "under any license type". Según los precios que pasaste (Creator US$2,99, Pro US$5,99, Pro Plus US$13,99 por mes anual), **quedate en Creator**. Pro solo sirve si querés comprar top-ups de créditos: el artículo de Créditos dice "If you are on a Creator Plan, you need to upgrade to a Pro Plan to get more credits". Si algún día querés que Epidemic sea la radio, la única vía sería una licencia Enterprise a medida, y hay que pedirla por escrito.

### 0.3 Safelisting y Content ID en lives. Veredicto: ⚠

Safelisting (https://www.epidemicsoundhelp.com/hc/en-us/articles/26248340314258-Safelisting):
> "Safelisting … is the process of connecting your channel(s) or video(s) to your Epidemic Sound account … it's crucial to safelist the channel(s) or video(s) using Epidemic Sound before posting."

Con el Creator conectás 1 canal de YouTube.

YouTube avisa que un live puede cortarse aunque tengas licencia (https://support.google.com/youtube/answer/3367684):
> "your live stream can be interrupted even if you've licensed the third-party content"

La recomendación de YouTube es pedirle al dueño que te ponga en su allowlist de Content ID, que es justamente el safelisting. Para el uso permitido (SFX, stingers) alcanza con safelistear el canal.

### 0.4 Créditos (250.000 por mes): qué compran

Fuente: https://www.epidemicsoundhelp.com/hc/en-us/articles/33426588551314-Credits (actualizado 2026-10-24).
> "The Credits allows you to use some of our tools and features, such as Studio, Voices and Adapt."
> "Studio: Generating one soundtracked video uses 5000 credits." · "Voices: 1 credit = 1 character … 15 credits = 1 second of voiceover audio" (ElevenLabs: 3 créditos/carácter) · "1 Adapt = 1000 Credits"
> "Credits … automatically renew on your billing date each month." (en Creator no hay top-ups)

Qué es cada herramienta:
- **Adapt**: re-corte de un tema del catálogo a una duración exacta, que mantiene builds y drops, con stems si hace falta. En https://www.epidemicsound.com/tools/mcp/ dice "Real recuts that keep builds and drops intact, with stems if you need them". Sirve para hacer loops y transiciones prolijas. **No genera música "en el estilo de".**
- **Studio** (https://www.epidemicsoundhelp.com/hc/en-us/articles/34512608203666-Studio): analiza un video y le arma la banda sonora con temas del catálogo. Aclara: "the music and Sound Effects are not AI generated. All our music is human made." Sirve para VODs, no para el live.
- **Voices** (https://www.epidemicsoundhelp.com/hc/en-us/articles/26546678795666-Voices): TTS con voces de locutores y 1 réplica de tu voz, alrededor de 5 h por mes en Creator. **Es lo más aprovechable para DiluxOne FM**: locuciones de DJ en rioplatense, presentaciones de pedidos, dedicatorias. Una voz es "narración" y no cae en la prohibición de música.
- Ninguna herramienta de Epidemic hace covers ni imita estilos de artistas de terceros. Su postura (https://www.epidemicsoundhelp.com/hc/en-us/articles/34158407065490-Origin-of-our-music) es: "We only have human-created music on our platform. We do not have any Ai-generated music."

### 0.5 MCP server y API

**MCP** (https://www.epidemicsound.com/tools/mcp/ y https://www.epidemicsound.com/blog/mcp-server/):
- Endpoint `https://www.epidemicsound.com/a/mcp-service/mcp`, autenticación por OAuth o por API key (en Claude Code va como variable de entorno). Está en beta / public preview.
- Capacidades que se anuncian: "Search by mood, BPM, genre, key, instrument, or a reference track", cortar a una duración exacta, stems y voiceovers. No publican nombres de tools ni rate limits: hay que conectarlo y listar las tools.
- Sobre licencia dice: "The MCP Server is a new way to reach your Epidemic Sound account, **not a new license**." y "Whatever your active subscription already covers … stays exactly the same."
- Acepta automatización: "Run it once, every time a new brief lands, or through your customized agentic workflow."
- Veredicto: ⚠. Es una vía técnica válida para que el agente busque y baje SFX o stingers, o arme voiceovers. **No habilita usar la música como radio**, porque rige la misma licencia del plan.

**Partner API** (https://www.epidemicsoundhelp.com/hc/en-us/articles/35854988839570-Getting-Started-with-the-API y https://developers.epidemicsound.com/docs/):
- Tiene free tier autoservicio: "50 downloads … 100 streams … lifetime limits" y "content cannot be published or distributed using a free tier integration".
- Para producción hay planes pagos ("Scale plans are priced on download volume, and Enterprise is contract-based") que se negocian con Ventas.
- Rate limits y caché están en un Acceptable Use Policy que solo se ve dentro del portal.
- No hace falta para tu caso: el MCP con tu suscripción alcanza para lo que te permite la licencia.

**Bajar temas a una librería local y reproducirlos desde tu server.** Técnicamente es lo que hace cualquier editor (descarga ilimitada). Lo que la licencia limita es el **uso**, no el método de reproducción. Para el live como radio sigue siendo ✖.

### 0.6 Recomendación Epidemic y próximos pasos
1. Mantené el **Creator**.
2. Usalo para **Voices** (locutor IA), **SFX**, **stingers y transiciones** (Adapt) y **VODs/Shorts**. No lo uses como cama musical 24/7.
3. Safelisteá el canal: https://www.epidemicsound.com/account/ (sección Safelisting).
4. Si querés certeza, pedile a Epidemic una confirmación escrita del caso y, si hace falta, cotización Enterprise: https://www.epidemicsoundhelp.com/hc/en-us/requests/new
5. Conectá el MCP (https://www.epidemicsound.com/tools/mcp/) y listá las tools reales antes de diseñar la integración.

---

## A. Covers e interpretaciones IA de canciones conocidas

### A.1 ¿Es infracción hacer covers IA sin licencias? Veredicto: ✖ sin licencias (y no se arregla del todo con licencias)

En una canción hay varias capas de derechos:

| Capa | Quién la tiene | Cuándo la tocás |
|---|---|---|
| **Obra** (melodía + letra) | Autores y compositores, editoriales. En Argentina gestiona SADAIC; en Uruguay, AGADU | Siempre que la melodía o la letra sean reconocibles, aunque sea instrumental |
| **Fonograma** (la grabación) | Productor (sello), vía CAPIF | Solo si usás la grabación original o samples de ella |
| **Interpretación** (derechos conexos) | Intérpretes, vía AADI | Solo si usás la grabación original |
| **Voz e imagen** | La persona | Si la voz IA imita a un artista identificable |

Ley 11.723 (https://servicios.infoleg.gob.ar/infolegInternet/anexos/40000-44999/42755/texact.htm):
- Art. 2: el derecho de autor "comprende para su autor la facultad de disponer de ella, de publicarla, de ejecutarla…", e incluye adaptarla.
- Art. 36: los autores de obras musicales "gozan del derecho exclusivo de autorizar" la ejecución y la transmisión pública.
- Art. 25: quien "adapte, transporte, modifique o parodie una obra" necesita autorización del autor.

Un cover IA de Miranda!, Tiro de Gracia o Mano Arriba reproduce la obra. Es **ejecución/comunicación pública + adaptación**: hace falta licencia. Si sale con voz que imita al cantante, se suma la capa de voz (A.5).

### A.2 Vía SADAIC para un stream web. Veredicto: ⚠ existe un régimen, pero no te protege en YouTube y prohíbe alterar las obras

Régimen oficial "Régimen Autoral y Licencia para el uso del repertorio de SADAIC en Internet o redes análogas". URL oficial: https://www.sadaic.org.ar/shared/cdrw/pdf-Regimen_y_Aranceles_Internet.pdf (el sitio estaba caído; leí la copia https://web.archive.org/web/20240608234620/https://www.sadaic.org.ar/shared/cdrw/pdf-Regimen_y_Aranceles_Internet.pdf).

- **Define webcasting** como "Servicio de transmisión de programación tipo radiofónica –sonora o con imágenes- exclusivamente por redes digitales tipo Internet". Es tu caso.
- **El licenciatario** es el "responsable legal del sitio web … con domicilio legal en el territorio de la República Argentina". Está pensado para tu propio sitio, no para un canal dentro de YouTube.
- **Arancel webcasting con imagen** (Anexo I, 3.b): según qué porcentaje del tiempo de transmisión usa repertorio, hasta 30% paga 1,50%, de 30% a 70% paga 3,75% y más de 70% paga **6%** de los ingresos "por todo concepto … abonos y/o canjes y/o servicios y/o publicidad". Hay mínimos mensuales en pesos históricos de 2005 (hoy desactualizados; **confirmar la tarifa vigente con SADAIC**).
- **Condiciones**: "incorpore … el sistema estándar establecido por SADAIC a fin de que se consigne en tiempo real la Declaración Jurada por cada obra", liquidación mensual y créditos visibles de "autores y compositores … título de las obras y sus editores".
- **Derecho moral, Art. 9. Esta es la clave para la IA:**
  > "en ningún caso se podrá alterar ni la música ni la letra de las creaciones … excepto autorización previa y específica a tal efecto del autor y del compositor, gestionada a través de SADAIC y que deberá ser otorgada por escrito."
  > "Será considerada alteración … todo acto o procedimiento … que importe un cambio, una mutilación, una deformación o una desnaturalización. Asimismo será considerada alteración el menoscabo ostensible en la calidad sonora de la obra."

  Lectura conservadora: una "reinterpretación IA" (otro género, letra modificada, cumbia → lo-fi) es **alteración** y necesita autorización escrita de cada autor. La licencia general no la cubre.
- **AGADU (Uruguay, Mano Arriba)**: su sitio (https://www.agadu.org/) no publica régimen para internet. SADAIC dice representar el repertorio extranjero vía "contratos de representación recíproca". Que eso incluya obras de AGADU para webcasting lo tiene que confirmar SADAIC.
- **AADI-CAPIF**: solo aplica si pasás grabaciones originales. Para covers generados no corresponde. Su sitio no respondió; confirmar con ellos si alguna vez usás fonogramas.

### A.3 YouTube: covers en vivo y Content ID. Veredicto: ✖ como estrategia

- "All live streams are scanned for matches to third-party content." Puede pasar que "a placeholder image may replace your live stream" o que "your live stream will be temporarily interrupted or terminated", y además "your live stream can be interrupted **even if you've licensed** the third-party content". Fuente: https://support.google.com/youtube/answer/3367684
- Los acuerdos de YouTube con editoriales para covers (https://support.google.com/youtube/answer/3301938) funcionan "once music publisher owners claim those videos" y comparten ingresos. La página habla de videos y **no menciona lives**. Creator Music excluye lives de forma explícita: "Rights clearance adjustments only apply to long-form videos, not live streams or Shorts" (https://support.google.com/youtube/answer/12496325). La lectura conservadora es que **no hay un acuerdo de covers que te cubra en un live**.
- **¿Una licencia SADAIC de webcasting te protege de Content ID?** No. Content ID lo maneja el titular que registró la obra o el fonograma en YouTube, y la propia YouTube dice que te pueden interrumpir aunque tengas licencia. La licencia SADAIC te pone en regla ante SADAIC, no ante el algoritmo.
- Además, el Content ID de melodías detecta covers. Pedido a pedido, sería una ruleta de interrupciones.

### A.4 "En el estilo de" sin copiar melodía ni letra. Veredicto: ⚠ razonablemente seguro

- Ley 11.723, Art. 1: la protección cubre la expresión "pero no esas ideas, procedimientos…". El estilo, el género o el "sonido cumbia uruguaya" no son de nadie.
- Condiciones:
  - Nada de melodías, hooks o letras reconocibles, ni frases características.
  - Nada de samples de las grabaciones.
  - Nada de voz que imite a un artista concreto.
  - Que el modelo no reconstruya el tema. Tu compositor sintetiza desde código: pedile "cumbia villera estilo años 2000", no "Mano Arriba – tema X".
- Se puede reclamar por similitud sustancial si el resultado se parece demasiado. Lo conveniente es tener un filtro que rechace pedidos de "tocá el tema X".

### A.5 Voces IA que imitan al artista. Veredicto: ✖

- Código Civil y Comercial, Art. 53 (https://servicios.infoleg.gob.ar/infolegInternet/anexos/235000-239999/235975/norma.htm): "Para captar o reproducir la imagen o la voz de una persona, de cualquier modo que se haga, es necesario su consentimiento".
- YouTube: los socios musicales pueden pedir la baja de música IA que imita la voz cantada o rapeada de un artista, y las personas pueden pedir la baja por privacidad (https://blog.youtube/inside-youtube/our-approach-to-responsible-ai-innovation/). También hay que **declarar contenido sintético realista**, y el ejemplo que dan incluye música IA (https://support.google.com/youtube/answer/14328491). Si no lo declarás, te arriesgás a etiquetado forzado, remoción o suspensión del YPP.

### A.6 Usar nombres de artistas como keywords de pedido. Veredicto: ⚠

- Usarlos como referencia interna ("pedí algo tipo Miranda!") para que el compositor elija género está bien.
- **Evitá** mostrarlos en pantalla o en títulos como "Miranda! en DiluxOne FM", "nuevo tema de Tiro de Gracia" o "feat.". Eso sugiere afiliación o respaldo, puede chocar con marcas registradas y con la política de suplantación de YouTube (https://support.google.com/youtube/answer/2801947), y además hace que Content ID y los reportes te encuentren.
- Lo más seguro en pantalla es mostrar el género o la vibra ("pop bailable 2000s", "cumbia uruguaya") y no el artista. Para usos más allá de lo descriptivo, que lo confirme un abogado.

---

## B. Librerías licenciadas para un live 24/7

| Fuente | Lives | Monetización | ¿Sirve como radio 24/7? |
|---|---|---|---|
| **YouTube Audio Library** | No lo dice expresamente | ✔ | ⚠/✖ por la política de "reused content" |
| **Epidemic Sound** | Sí (Twitch/YouTube con safelisting) | ✔ 1 canal (Creator) | ✖ "Online radio stations" prohibido en cualquier plan (ver §0) |
| **Artlist** | Live con video sí | ✔ | ✖ playlists o escucha pasiva excluidas |
| **Soundstripe y similares** | No verificado en esta pasada | — | Confirmar por escrito antes de usar |

- **YouTube Audio Library** (https://support.google.com/youtube/answer/3376882): "Music and sound effects from the YouTube Audio Library are copyright-safe." · "If you're in the YouTube Partner Program, you can monetize videos with music … from the Audio Library." · "won't be claimed by a rights holder through the Content ID system." · Los temas Creative Commons piden crédito en la descripción. La página no menciona lives ni contenido solo de música.
- **Artlist** (Help Center, https://help.artlist.io/hc/en-us/articles/29490991524253-Understanding-Artlist-s-license): no permite videos tipo playlist para escucha pasiva ni compilaciones solo de música. La Social License (https://artlist.io/media/g2tebxpm/current-ver-social-license-permitting-assets-in-ai-clean-04012026.pdf) prohíbe "a video loop animation combined with Artlist music in the background". Es exactamente una escena animada en loop con música, así que ✖.
- **Políticas de YouTube para monetizar** (https://support.google.com/youtube/answer/1311392). La política se renombró a "inauthentic content" en julio de 2025. No se puede monetizar:
  > "Collections of songs from different artists (even if you have their permission)"
  > "AI-generated content made with generic or unoriginal templates giving the impression of mass production"
  > "Image slideshows, templated storylines, or scrolling text with minimal or no narrative, commentary, or educational value"

  Lectura para DiluxOne FM: una radio 24/7 con música de librería es "colección de canciones de distintos artistas", y **pone en riesgo el YPP aunque tengas licencia**. Lo tuyo zafa mejor si la música es **original (tu compositor)**, hay interacción en vivo (pedidos y dedicatorias), hay narrativa (Estelita, segmentos) y hay locución. Eso es lo que hay que mostrar en una revisión del YPP.
- **Duración de lives**: "If your stream exceeds 12 hours, it may not be captured at all" (https://support.google.com/youtube/answer/6247592). Un 24/7 no queda archivado. Si querés VODs, recortalos aparte.

---

## C. Temas IA pagos con Super Chat o membresías

### C.1 Elegibilidad. Veredicto: ✔ en Argentina, una vez en el YPP

- Requisitos de fan funding (https://support.google.com/youtube/answer/13195878): "Channel is in the YouTube Partner Program", "at least 18 years old" y vivir en un país habilitado.
- Super Chat y Super Stickers (https://support.google.com/youtube/answer/9277801): **Argentina figura** en la lista. "Super Chat and Super Stickers aren't crowdfunding or donation tools." · "You're responsible for understanding and fully complying with all applicable laws." No están disponibles en contenido "Made for kids".
- YPP (https://support.google.com/youtube/answer/72851): "1,000 subscribers with 4,000 qualified watch hours in the last 12 months" o 10 M de vistas de Shorts en 90 días. La página no mostró el umbral reducido de 500 para fan funding; confirmalo en Studio.
- Membresías (https://support.google.com/youtube/answer/7636690): Argentina habilitada.

### C.2 ¿Se puede "vender" un tema dedicado? Veredicto: ⚠

- Con **Super Chat**: "Super Chats and Super Stickers are for your personal interaction with the creator" (https://support.google.com/youtube/answer/7277005). Lectura conservadora:
  - ✔ Reaccionar a un Super Chat tocando una dedicatoria en vivo, con el nombre en pantalla y prioridad en la cola. Es interacción.
  - ⚠ No lo publicites como venta garantizada ("pagá $X y recibís un tema exclusivo de tu propiedad"). No son una herramienta de compra, y "Moderated or removed Super Chats … will not generate a refund" (https://support.google.com/youtube/answer/9178363). Si prometés algo, cumplilo siempre y dejá reglas claras en pantalla.
  - ✖ Nada de sorteos ni de "un ganador al azar".
- Con **membresías**, los perks prohibidos incluyen: "Downloads of content, including music, available on YouTube" y "Anything one or some members are randomly chosen to receive". Así que ✖ ofrecer la descarga del tema como perk. ✔ prioridad en la cola, insignias o un "segmento de dedicatorias para miembros".
- **No prometas "exclusividad" ni "propiedad" del tema** (ver C.5).

### C.3 API: leer Super Chats. Veredicto: ✔

`liveChatMessages`, cuando `snippet.type = superChatEvent` o `superStickerEvent` (https://developers.google.com/youtube/v3/live/docs/liveChatMessages):
- `superChatDetails.amountMicros` ("The purchase amount, in micros of the purchase currency")
- `currency` (ISO 4217)
- `userComment` (el texto de la dedicatoria; los Super Stickers no lo traen)
- `tier`

Para que el compositor arranque solo, alcanza con leer `userComment` y `tier`. Moderá el texto antes de mostrarlo en pantalla.

### C.4 Claude/Anthropic para esto. Veredicto: ✔

Commercial Terms (https://www.anthropic.com/legal/commercial-terms):
- "Anthropic gives Customer permission to use the Services, including to power products and services"
- "Customer … owns its Outputs" y "Anthropic hereby assigns to Customer its right, title and interest (if any) in and to Outputs."
- Tenés que cumplir la Usage Policy (D.2).
- La indemnidad por propiedad intelectual (K.1) **se pierde** si usás los outputs "in a manner that Customer knows or reasonably should know … violates or infringes the rights of others" (K.3.d). Pedirle a Claude que reconstruya un tema de Miranda! anula la cobertura. Otro motivo para quedarse en "estilo" (A.4).

### C.5 ¿Quién es dueño del tema IA? Veredicto: ⚠ zona gris

- **US Copyright Office**, Part 2 (https://www.copyright.gov/ai/Copyright-and-Artificial-Intelligence-Part-2-Copyrightability-Report.pdf): "in many circumstances these outputs will be copyrightable in whole or in part—where AI is used as a tool, and where a human has been able to determine the expressive elements they contain. **Prompts alone, however, at this stage are unlikely to satisfy those requirements.**"
- **Argentina**: la Ley 11.723 protege obras de autores personas y no tiene una regla específica para IA. Lectura conservadora: un tema generado automáticamente desde la dedicatoria de un viewer puede **no tener derecho de autor**. Lo que sí es tuyo con más claridad es tu código y sistema compositor (Art. 1 cubre software) y lo que selecciones, edites o arregles a mano. Confirmalo con un abogado.
- En la práctica: decí "tema creado para vos en DiluxOne FM", no "tu tema, con todos los derechos". No lo registres en Content ID, porque las obras sin autoría humana clara traen problemas.

### C.6 Impuestos y consumidor (Argentina, nivel alto)
- Lo que cobrás de YouTube (AdSense, Super Chat) es ingreso gravado. Encuadralo con tu contador en monotributo o ganancias, ingreso del exterior y liquidación de divisas ante ARCA (ex AFIP). Confirmalo con el contador.
- Si presentás la dedicatoria como un servicio prometido, aplican deberes de información y cumplimiento de la Ley 24.240 de Defensa del Consumidor. Lo más seguro es dejarla como interacción (C.2), con reglas visibles.

---

## D. Recomendación

**El camino más seguro para una radio que suene bien:**
1. **La música 24/7 sale de tu propio compositor IA** (código + samples CC0 + Claude), con prompts de **género y estilo, nunca de temas o artistas concretos**. Es la única opción que no choca con Content ID, ni con la prohibición de "radio" de Epidemic y Artlist, ni con SADAIC, y es la que mejor defiende el YPP como contenido original.
2. **Subí la calidad con assets licenciados que no son "la música":**
   - Locuciones de DJ con **Epidemic Voices** (5 h por mes ya pagas).
   - SFX ambientales y stingers o transiciones de Epidemic (Adapt para cortarlos exactos). Safelisteá el canal.
   - Si necesitás más calidad de samples, sumá packs CC0 o royalty-free cuya licencia **permita redistribuir el sample dentro de una obra nueva** (leé cada licencia).
3. **Pedidos del chat**: mapear "artista" a "género/vibra" de forma interna. En pantalla mostrar solo el género. Rechazar o reinterpretar "tocá X de Y" con un mensaje tipo "te hago algo con esa onda".
4. **Sin voces que imiten artistas.** Si usás voces IA, que sean genéricas o la tuya, y declará el contenido sintético en Studio.
5. **Dedicatorias pagas**: como reacción a Super Chat (nombre en pantalla, prioridad), con reglas visibles. Nada de descargas como perk de membresía ni de sorteos.
6. **Covers reales**: dejalos para otro momento. Si algún día querés hacerlos, la vía es un VOD (no un live), un tema por vez, sin alterar la obra (Art. 9 de SADAIC) y aceptando el reclamo de la editorial que comparte ingresos (https://support.google.com/youtube/answer/3301938). Nunca en el live.

**Próximos pasos:**
- Safelistear el canal en Epidemic: https://www.epidemicsound.com/account/
- Conectar el MCP de Epidemic y listar las tools: https://www.epidemicsound.com/tools/mcp/
- Pedirle a Epidemic la confirmación escrita del uso (SFX, stingers, Voices en un live 24/7 con música propia): https://www.epidemicsoundhelp.com/hc/en-us/requests/new
- Pedirle a SADAIC la tarifa vigente de webcasting y si ve tu stream de YouTube como uso propio (cuando vuelva el sitio): https://www.sadaic.org.ar/ (Lavalle 1547, CABA)
- Revisar los requisitos de YPP y fan funding en tu canal: https://support.google.com/youtube/answer/72851 y https://support.google.com/youtube/answer/13195878
- Configurar la declaración de contenido sintético en Studio: https://support.google.com/youtube/answer/14328491
- Implementar la lectura de `superChatEvent`: https://developers.google.com/youtube/v3/live/docs/liveChatMessages
- Consulta puntual con un abogado de PI sobre la autoría de los temas IA y el uso de nombres de artistas, y con tu contador sobre el encuadre de los ingresos de YouTube.
