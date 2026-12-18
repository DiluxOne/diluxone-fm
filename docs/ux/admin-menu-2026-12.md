# Administración's menu by what an admin tunes (December 2026)

Issue #526, the first proposal of the December review ([admin-review-2026-12.md](admin-review-2026-12.md), findings A1, A4, A5, A10, A14 and A25). The menu groups the pages by what an admin tunes while watching the stream; every control keeps its id and what it does, and the old routes lead to the page that now holds their control.

## The menu

- **Inicio** (`#/inicio`): how the radio is now.
- **Monitor** (`#/monitor`): what goes on air and the chat.
- **Al aire** (`#/al-aire`): what of the audience shows on screen (the former En pantalla) and the strip's messages (the former Mensajes en pantalla), on one page. The place for the Estelita, beach and vote panel settings to come.
- **Música**: Bloques y sonido (`#/musica`: the blocks, the pass and the vote, how Claude composes with its Repertorio, Calidad de audio) and Sala de escucha (`#/escucha`). The place for Piloto automático.
- **Chat** (`#/chat`): the bot's replies per day and Moderación. The place for Respuestas del bot.
- **Claude** (`#/claude`): on or off with its exceptions, the schedule, today's use, the budget (moved from Costos) and the account.
- **Reportes**: Resumen, Costos, Registros, Seguridad and Pedidos sin cubrir, each its own page as before.
- **Datos y retención** (`#/datos`): the former Configuración.

| Old route | Opens |
| --- | --- |
| `#/pantalla` | `#/al-aire` |
| `#/mensajes` | `#/al-aire`, at the strip's messages |
| `#/moderacion` | `#/chat`, at Moderación |
| `#/configuracion` | `#/datos` |
| `#/claude` | `#/claude` (its blocks, music and audio are in `#/musica`, its replies per day in `#/chat`) |
| `#/costos` | `#/costos` (its budget is in `#/claude`) |

Every page speaks plainly: an environment variable, a command or a port shows only under a collapsed "Detalles técnicos", next to the plain sentence, and a pass is always a "pasada", never a "ronda".

## Screenshots

Taken by `e2e/admin-menu.spec.ts` in production mode (`FM_ADMIN_SCREENSHOTS=1 npx playwright test e2e/admin-menu.spec.ts` writes them here).

### The menu

![The menu at 1366 px](admin-menu-2026-12/menu-1366.png)

![The menu at 390 px, opened with Menú](admin-menu-2026-12/menu-390.png)

### Al aire

![Al aire at 1366 px](admin-menu-2026-12/al-aire-1366.png)

![Al aire at 390 px](admin-menu-2026-12/al-aire-390.png)

### Música

![Música at 1366 px](admin-menu-2026-12/musica-1366.png)

![Música at 390 px](admin-menu-2026-12/musica-390.png)
