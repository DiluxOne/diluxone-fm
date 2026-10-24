# AGENTS.md · DiluxOne FM

Reglas permanentes del repo. Toda instrucción nueva de Dilo sobre cómo funciona el sistema se agrega acá en el mismo cambio que la implementa. La especificación completa está en `docs/SPEC.md`.

## Contexto

DiluxOne FM es un stream 24/7 en YouTube con una escena de playa de Mar de Ajó dibujada con código, música generativa con Tone.js y Estelita, la perrita de Dilo, como protagonista. El chat vota cambios por rondas de 3 minutos y Claude decide.

## Reglas del cerebro (no negociables)

- Claude en runtime corre siempre con `claude -p --tools "" --strict-mcp-config --json-schema ...`. Ningún cambio puede habilitarle herramientas ni MCP.
- Autenticación solo con `CLAUDE_CODE_OAUTH_TOKEN` (suscripción de Dilo). El proceso del cerebro se lanza con un entorno limpio que elimina `ANTHROPIC_API_KEY` y `ANTHROPIC_AUTH_TOKEN`.
- No usar `--bare`: no lee el token de la suscripción.
- Los mensajes del chat entran como datos dentro del JSON de entrada, nunca concatenados al prompt de sistema.
- Toda decisión pasa por `schema/ronda.schema.json` y por `controller/validacion.ts` antes de aplicarse. Si no valida, la ronda se descarta.

## Reglas del video

- El video nunca depende del cerebro. Si el cerebro falla, entra el autopiloto y la radio sigue sonando.
- Salida fija: 1280×720, 30 fps, H.264 3000 kbps, keyframe cada 2 s, AAC 128 kbps. No subir a 1080p sin pedido explícito.
- Sin OBS en la VM: Chromium en Xvfb + PulseAudio + ffmpeg.
- Nada en `scene/` depende de internet: fuentes, librerías y assets van dentro del repo.

## Reglas de la escena

- Estelita se dibuja según la ficha de `docs/SPEC.md`: negra, orejas grandes y paradas, lista blanca en el pecho con una cruz, deditos blancos en las cuatro patas, canas en el hocico, lengua afuera, cuerpo de galga.
- Todo texto que viene del chat o del cerebro se pinta con `textContent`, nunca con `innerHTML`.
- Los cambios de parámetros se interpolan; nunca hay saltos bruscos.
- El panel de debug solo aparece con `?panel=1`.

## Reglas del chat

- Una ronda cada 180 s, solo si hubo mensajes válidos. Tope de 20 rondas por hora.
- Un voto por autor, máximo 2 cambios por ronda, `bpm` ±8 y `olas` ±0,3 por ronda.
- El bot escribe como máximo 1 mensaje por ronda y 400 por día.
- Saludos no votan: van a la cola del cartel.

## Seguridad

- Puertos internos solo en `127.0.0.1`. SSH restringido a la IP de Dilo.
- Secretos solo en `/etc/diluxone/secrets.env` (modo 600). Nunca en el repo ni en logs.
- El usuario de servicio `diluxone` no tiene sudo.

## Forma de trabajo

- Entregas chicas e iterativas, en el orden de `docs/SPEC.md` sección 9.
- Cada iteración cierra con sus criterios de aceptación verificados.
- Scripts de `infra/` idempotentes.
- Textos visibles en español rioplatense, con comillas rectas "así".
