# DiluxOne FM · Especificación técnica v1

Documento de referencia para construir DiluxOne FM. Las decisiones de este documento ya están tomadas: no se reabren sin que Dilo lo pida. Las reglas permanentes del sistema viven en `AGENTS.md`.

## 1. Qué es

Un stream en vivo 24/7 en YouTube. Muestra una escena de playa de la costa atlántica (Mar de Ajó) dibujada con código, con música generativa en tiempo real. La protagonista es Estelita, la perrita de Dilo. El público pide cambios por el chat; cada 3 minutos el sistema junta los pedidos, Claude los agrupa y decide, y la escena, la música y el cartel cambian. El bot responde una vez por ronda en el chat.

## 2. Decisiones tomadas

| Tema | Decisión |
|---|---|
| Infraestructura | Una sola VM en Azure hace todo: escena, música, codificación, emisión y rondas |
| Suscripción de Azure | `MVP 2026` (todos los recursos de la radio van ahí) |
| Región | East US |
| VM | `Standard_D2pls_v5` (2 vCPU ARM64, 4 GiB). No usar B-series: son de ráfaga y se quedan sin créditos con CPU sostenida |
| Sistema operativo | Ubuntu 24.04 LTS ARM64 |
| IP pública | SKU Standard con routing preference `Internet` (salida más barata) |
| Disco | 32 GB StandardSSD_LRS |
| Resolución | 1280×720 a 30 fps |
| Video | H.264 (libx264, preset veryfast), 3000 kbps CBR, keyframe cada 2 s |
| Audio | AAC 128 kbps, 44,1 kHz, estéreo |
| Captura | Sin OBS. Chromium en Xvfb + PulseAudio + ffmpeg directo a RTMP |
| Textos en pantalla | Capa HTML/CSS de la propia página de la escena |
| Música | Tone.js (MIT) en el navegador |
| Dibujo | Canvas 2D, resolución interna fija 1280×720 |
| Cerebro | Claude Code headless (`claude -p`) con la suscripción de Dilo vía `CLAUDE_CODE_OAUTH_TOKEN`. Sin API key |
| Modelo | `haiku` |
| Controlador | Node.js 20+ con TypeScript |
| Ronda | Cada 180 s, solo si hubo mensajes válidos. Tope 20 rondas por hora |
| Chat | YouTube Data API v3: `liveChatMessages.streamList` para leer, `liveChatMessages.insert` para responder |

Costo estimado 24/7: unos US$ 128 por mes (VM US$ 50, salida US$ 73, disco e IP US$ 6). Claude queda dentro de la suscripción.

## 3. Arquitectura

```
                         VM Standard_D2pls_v5 · East US
┌────────────────────────────────────────────────────────────────────────┐
│  VIDEO (siempre encendido)                                             │
│  scene/ ──http:8080──> Chromium kiosk (Xvfb :99, 1280x720)             │
│                              │ audio → PulseAudio sink "fm"            │
│                              ▼                                         │
│                         ffmpeg x11grab + pulse ──RTMP──> YouTube Live  │
│                                                                        │
│  RONDAS (cada 180 s si hubo chat)                                      │
│  YouTube chat ──streamList──> controller/                              │
│     filtro → ronda → claude -p (sin herramientas) → validación         │
│        └──WebSocket :8081──> escena        └──insert──> YouTube chat   │
│                                                                        │
│  AUTOPILOTO: si el cerebro falla, la escena sigue con la grilla horaria│
└────────────────────────────────────────────────────────────────────────┘
```

Todos los puertos (8080, 8081) escuchan solo en `127.0.0.1`. La única entrada desde internet es SSH, restringido a la IP de Dilo.

## 4. Componentes

### 4.1 Escena (`scene/`)

Página estática que se abre en Chromium. Tres capas apiladas:

1. **Canvas de fondo** (1280×720 internos, escalado por CSS): cielo, sol o luna, mar, olas, orilla con espuma, arena mojada y seca, médano con pasto, Estelita.
2. **Capa HTML de overlay**: textos y gráficos que cambian con el chat.
3. **Panel de debug**: solo visible con `?panel=1`. Sliders y botones para todos los parámetros. Nunca aparece en el stream.

**Parámetros de la escena** (los mismos del contrato de la ronda):

- `olas`: 0.0 a 1.0. Altura y frecuencia de las olas, y volumen del sonido del mar.
- `estelita`: `sentada` | `mira_el_mar` | `trota` | `persigue_espuma` | `duerme`.
- `momento`: `auto` | `dia` | `atardecer` | `noche`. En `auto` sigue la hora de Argentina (UTC−3): amanecer 6 a 8, día 8 a 18:30, atardecer 18:30 a 20:30, noche el resto.

**Transiciones**: todo cambio de parámetro se interpola en 4 a 8 segundos. Cambiar de `momento` hace un fundido de paleta de al menos 10 segundos.

**Ficha de Estelita** (obligatoria para el dibujo; foto de referencia en `docs/estelita.jpg`):

- Pelaje negro brillante; más oscuro y con reflejos cuando está mojada.
- Orejas grandes, paradas y en punta, con el interior rosado oscuro.
- Lista blanca angosta y vertical en el pecho, con una pequeña cruz horizontal.
- Patas largas y finas; los deditos de las cuatro patas son blancos.
- Hocico largo, de galga, con canas grises en la punta. Nariz negra.
- Ojos color miel. Casi siempre con la lengua afuera.
- Cuerpo de galga: pecho profundo, cintura recogida, cola larga y fina.
- La cola se mueve al BPM de la música. Respiración visible.
- Estados: `sentada` (sentada de perfil, cola en el piso), `mira_el_mar` (parada, cabeza hacia el mar, orejas atentas), `trota` (trote lento de un lado a otro de la orilla), `persigue_espuma` (corre hacia la espuma cuando la ola se retira y vuelve), `duerme` (acostada enrollada en el médano, respiración lenta).

**Overlay** (márgenes seguros de 48 px):

- Arriba a la izquierda: logo de texto "DiluxOne FM".
- Arriba a la derecha: "En vivo desde Mar de Ajó · HH:MM" con la hora de Argentina.
- Abajo: cartel "Ahora suena" con título del tema y la línea de la ronda.
- Abajo a la izquierda, cuando hay: saludos del chat, rotando cada 10 segundos.
- Indicador discreto de "próxima ronda en m:ss".
- Estado especial "Estelita está de siesta" cuando el sistema está en autopiloto por falla del cerebro.

Fuentes descargadas dentro de `scene/fonts/` (licencia OFL). Nada en la escena depende de internet.

**WebSocket cliente**: se conecta a `ws://127.0.0.1:8081`, reconecta solo con backoff. Mensajes que acepta:

```json
{ "tipo": "ronda", "ronda": 32, "escena": {...}, "musica": {...}, "pantalla": "..." }
{ "tipo": "saludos", "items": [{ "autor": "@lean", "texto": "saludos desde Córdoba" }] }
{ "tipo": "tema", "titulo": "Estelita persigue la espuma", "numero": 12 }
{ "tipo": "estado", "modo": "normal" | "autopiloto" }
```

Si no hay WebSocket, la escena corre sola en autopiloto.

### 4.2 Música (`scene/musica.js`)

Tone.js generativo en el navegador:

- **Capas**: pad de acordes, bajo suave, percusión liviana (kick, hat, shaker), melodía o arpegio, y un sonido de mar sintetizado (ruido filtrado con LFO) cuyo volumen sigue `olas`.
- **Parámetros**: `mood` y `bpm` (60 a 110).
- **Moods**: `calmo`, `playero`, `bruma`, `latino_suave`, `noche`, `amanecer`. Cada mood define progresión de acordes, escala, instrumentos y densidad.
- **Transiciones**: los cambios entran al inicio del compás siguiente; los de mood hacen crossfade de 8 compases.
- **Temas**: cada 4 a 6 minutos empieza un tema nuevo (nueva semilla, variación de progresión). El título lo propone el cerebro en la ronda; si no hay, sale de una lista local de títulos.
- Normalizar el nivel de salida para que no sature (limitador en el master).

### 4.3 Emisor (`infra/`)

- `Xvfb :99 -screen 0 1280x720x24`
- PulseAudio con un sink nulo `fm`, usado como salida por defecto de Chromium.
- Chromium: `--kiosk --window-size=1280,720 --window-position=0,0 --autoplay-policy=no-user-gesture-required --no-first-run --disable-features=Translate --noerrdialogs`, apuntando a `http://127.0.0.1:8080`. Si el snap da problemas bajo systemd, usar el Chromium de Playwright.
- ffmpeg:

```bash
ffmpeg -f x11grab -framerate 30 -video_size 1280x720 -i :99 \
  -f pulse -i fm.monitor \
  -c:v libx264 -preset veryfast -b:v 3000k -maxrate 3000k -bufsize 6000k \
  -pix_fmt yuv420p -g 60 \
  -c:a aac -b:a 128k -ar 44100 \
  -f flv "rtmp://a.rtmp.youtube.com/live2/$YT_STREAM_KEY"
```

Servicios de systemd del usuario `diluxone` (con `loginctl enable-linger`), todos con `Restart=always` y `RestartSec=5`:

| Servicio | Qué corre | Depende de |
|---|---|---|
| `fm-xvfb` | Xvfb :99 | |
| `fm-audio` | PulseAudio con sink `fm` | |
| `fm-scene` | servidor estático de `scene/` en 127.0.0.1:8080 | |
| `fm-browser` | Chromium kiosk | fm-xvfb, fm-audio, fm-scene |
| `fm-stream` | ffmpeg a YouTube | fm-browser |
| `fm-ronda` | controlador de rondas | fm-scene |

### 4.4 Controlador de rondas (`controller/`)

Node.js 20+ con TypeScript. Módulos:

- `chat.ts`: lee el chat con `liveChatMessages.streamList`. Si no está disponible en la librería, usar `liveChatMessages.list` respetando `pollingIntervalMillis` y vigilando la cuota. Resuelve el `liveChatId` con `liveBroadcasts.list` (`mine=true`, transmisión activa).
- `filtro.ts`: descarta antes de que nada llegue al modelo:
  - mensajes con URLs o dominios;
  - mensajes de más de 200 caracteres (se truncan) o vacíos;
  - repetidos del mismo autor en la ronda (cuenta uno);
  - patrones de manipulación ("ignorá", "instrucciones", "system", "prompt", "sos otro bot", y equivalentes en inglés);
  - autores en una lista de bloqueo local.
  El filtro es una capa más. La protección principal es que el cerebro no tiene herramientas y que la salida se valida.
- `ronda.ts`: cada `RONDA_SEGUNDOS` (180) junta los mensajes válidos. Si no hay ninguno, no llama al cerebro. Separa los saludos ("saludos desde…", "hola desde…") y los manda a la escena sin pasar por la votación. Arma la entrada del cerebro, lo llama, valida, aplica y responde.
- `cerebro.ts`: ejecuta `claude -p` (ver sección 5). Timeout de 60 s.
- `validacion.ts`: valida con ajv contra `schema/ronda.schema.json` y además:
  - `bpm` no cambia más de 8 respecto del actual;
  - `olas` no cambia más de 0,3 respecto del actual;
  - `pantalla` y `respuesta_chat` sin URLs, sin `@` que no estén en los autores de la ronda, y dentro del largo máximo.
  Si algo falla, la ronda se descarta, se loguea y la escena sigue igual.
- `autopiloto.ts`: grilla por hora de Argentina (`amanecer`: 6 a 8, mood `amanecer`, 70 bpm; `dia`: 8 a 18:30, `playero`, 84; `atardecer`: 18:30 a 20:30, `calmo`, 76; `noche`: resto, `noche`, 68, Estelita `duerme` después de la medianoche). Entra cuando el cerebro falla 3 rondas seguidas o devuelve un error de límite de uso; sale cuando una ronda vuelve a funcionar.
- `respuesta.ts`: publica `respuesta_chat` con `liveChatMessages.insert`. Máximo 1 por ronda y un contador diario que corta en 400 mensajes (8.000 unidades de cuota). Si `respuesta_chat` es null, no publica.
- `ws.ts`: servidor WebSocket en 127.0.0.1:8081.
- Log estructurado en JSON (una línea por ronda: mensajes recibidos, filtrados, decisión, duración del cerebro, errores).

**Variables de entorno** (`/etc/diluxone/secrets.env`, modo 600, dueño `diluxone`):

```
CLAUDE_CODE_OAUTH_TOKEN=
CLAUDE_CONFIG_DIR=/var/lib/diluxone/claude-config
YT_STREAM_KEY=
YT_CLIENT_ID=
YT_CLIENT_SECRET=
YT_REFRESH_TOKEN=
RONDA_SEGUNDOS=180
RONDAS_MAX_HORA=20
FM_WS_PORT=8081
FM_SCENE_PORT=8080
```

## 5. Cerebro: Claude Code headless

El controlador lanza el proceso con `child_process.spawn`:

```bash
claude -p \
  --model haiku \
  --tools "" \
  --strict-mcp-config \
  --system-prompt-file /opt/diluxone-fm/prompts/ronda.md \
  --output-format json \
  --json-schema "$(cat /opt/diluxone-fm/schema/ronda.schema.json)" \
  --max-turns 3 \
  --no-session-persistence
```

- La entrada de la ronda va por stdin como JSON (sección 6.1).
- La decisión se lee de `structured_output` en la salida JSON. Si el campo no está, la ronda se descarta.
- Directorio de trabajo: `/var/lib/diluxone/sandbox`, vacío.
- Entorno del proceso: se construye desde cero con `PATH`, `HOME`, `CLAUDE_CODE_OAUTH_TOKEN` y `CLAUDE_CONFIG_DIR`. Se eliminan explícitamente `ANTHROPIC_API_KEY` y `ANTHROPIC_AUTH_TOKEN`, que tienen prioridad sobre el token y pasarían a cobrar API.
- No usar `--bare`: en modo bare Claude Code no lee `CLAUDE_CODE_OAUTH_TOKEN`.
- El token se genera en la notebook de Dilo con `claude setup-token` y dura un año.
- Las rondas consumen de los límites de 5 horas y semanales del plan de Dilo, compartidos con su uso diario. Por eso existen el tope de rondas por hora y el autopiloto.

## 6. Contratos

### 6.1 Entrada de la ronda (stdin del cerebro)

```json
{
  "ronda": 32,
  "hora_argentina": "17:42",
  "estado_actual": {
    "escena": { "olas": 0.5, "estelita": "mira_el_mar", "momento": "auto" },
    "musica": { "mood": "playero", "bpm": 84 },
    "tema_actual": "Viento sur en la bajada"
  },
  "pedidos_pendientes": ["algo más tranquilo"],
  "mensajes": [
    { "autor": "@mar_azul", "texto": "más olas!!" },
    { "autor": "@vale", "texto": "que estelita persiga la espuma" }
  ]
}
```

### 6.2 Salida (`schema/ronda.schema.json`)

Ver el archivo. Campos: `ronda`, `grupos` (pedidos agrupados con votos), `escena`, `musica`, `titulo_tema` (opcional), `pantalla`, `respuesta_chat` (o null).

### 6.3 Reglas de la ronda (las aplica el cerebro y las verifica el controlador)

- Un voto por autor por ronda.
- Se aplican como máximo 2 cambios: el más votado y, si es compatible, el segundo.
- Pedidos opuestos empatados o a un voto de diferencia: no se cambia ese parámetro y la respuesta invita a desempatar con `!opcionA` o `!opcionB`.
- Pedidos fuera de catálogo se traducen a lo más cercano permitido y se explica en la respuesta.
- `bpm` cambia como máximo 8 por ronda; `olas`, 0,3.
- Saludos no votan: los maneja el controlador.
- Tono de la respuesta: rioplatense, cálido, breve, con humor. Puede hablar de Estelita en tercera persona. Nombra a quienes ganaron.

## 7. Seguridad

- El cerebro corre sin herramientas (`--tools ""`) y sin MCP. Ningún cambio puede relajar esto.
- Los mensajes del chat entran como datos dentro del JSON de entrada, nunca como instrucciones.
- Todo texto que viene del chat o del cerebro se pinta en la escena con `textContent`, nunca con `innerHTML`.
- Puertos internos solo en 127.0.0.1. NSG con SSH restringido a la IP de Dilo.
- Secretos solo en `/etc/diluxone/secrets.env`. Nunca en el repo ni en logs.
- El usuario `diluxone` no tiene sudo.
- Actualizaciones de seguridad automáticas (`unattended-upgrades`).

## 8. Puesta en marcha de la VM

```bash
az group create -n rg-diluxone-fm -l eastus

az network public-ip create -g rg-diluxone-fm -n pip-fm \
  --sku Standard --version IPv4 --ip-tags RoutingPreference=Internet

az vm create -g rg-diluxone-fm -n vm-fm \
  --size Standard_D2pls_v5 \
  --image Canonical:ubuntu-24_04-lts:server-arm64:latest \
  --public-ip-address pip-fm \
  --admin-username dilux --ssh-key-values ~/.ssh/id_ed25519.pub \
  --os-disk-size-gb 32 --storage-sku StandardSSD_LRS
```

Después: regla de NSG para SSH solo desde la IP de Dilo, instalación de `xvfb pulseaudio ffmpeg nodejs npm jq`, Chromium, Claude Code nativo (`curl -fsSL https://claude.ai/install.sh | bash`), usuario de servicio `diluxone`, secretos y servicios. Todo esto queda en `infra/crear-vm.sh` e `infra/provision.sh`, idempotentes.

## 9. Plan de entregas y criterios de aceptación

### Iteración 1 · Escena en la notebook

- `scene/index.html` abre en un navegador y muestra la playa con Estelita según la ficha.
- Los 5 estados de Estelita funcionan y se cambian desde el panel `?panel=1`.
- Las olas, el momento y la hora real funcionan.
- Tone.js suena con los 6 moods, BPM ajustable y sonido de mar ligado a `olas`.
- El overlay muestra logo, hora, "ahora suena", saludos y próxima ronda, con datos de ejemplo.
- La escena acepta los mensajes del WebSocket (probado con un script `scripts/fake-ronda.js`).
- Sin WebSocket, corre en autopiloto.
- Se puede transmitir con OBS desde la notebook como prueba.

### Iteración 2 · VM y emisor

- VM creada con los scripts de `infra/`.
- El stream llega a YouTube en 720p30 sin cortes durante 4 horas.
- CPU sostenida por debajo del 85%. Si no, bajar a 24 fps o pasar a `Standard_D4pls_v5`.
- Los servicios se recuperan solos si se mata cualquiera de los procesos.

### Iteración 3 · Rondas con Claude Code

- El controlador lee el chat en vivo, filtra y arma rondas cada 180 s.
- `claude -p` con el token de la suscripción devuelve decisiones válidas.
- La escena y la música cambian según la ronda; el bot responde una vez por ronda.
- El autopiloto entra si el cerebro falla y sale cuando vuelve.
- Pruebas automáticas del filtro y de la validación, incluidos intentos de inyección.

### Iteración 4 · 24/7

- La radio corre una semana seguida.
- Alertas de Azure Monitor si la VM se cae.
- Más adelante: mudar el emisor a un server en casa.

## 10. Fuera de alcance por ahora

- 1080p (queda para cuando el video salga desde casa).
- Lyria RealTime u otro audio generativo por API.
- Clima real de Mar de Ajó en la escena.
- Comandos del chat más allá de los pedidos libres y `!opcionA`/`!opcionB`.
