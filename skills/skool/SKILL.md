---
name: skool
description: Operar y analizar TU comunidad de Skool (por defecto AILINK VIP / ailinkvip) a través del servidor MCP `skool` (mcp__skool__*). Úsala cuando el usuario quiera ver el CALENDARIO de eventos/reuniones (próximas sesiones, agenda, directos, Q&A), leer el feed o un post con sus comentarios, consultar la info de la comunidad, ver el classroom/cursos, listar o buscar miembros, o —con confirmación explícita— publicar un post o comentar en su nombre. Keywords: Skool, comunidad, calendario, calendar, eventos, event, reunión, meeting, directo, live, agenda, próximas sesiones, Q&A, feed, post, publicación, publicar, comentar, comentario, miembros, members, classroom, curso, lección, buscar, engagement, AILINK, ailinkvip.
---

# Skool — operar y analizar tu comunidad

Esta skill compone el servidor MCP `skool` (Node stdio, sesión de navegador del usuario contra la API interna de Skool) y le añade una capa de análisis (agenda del calendario, analítica del feed) y **guardrails de seguridad**. Las herramientas aparecen como `mcp__skool__<tool>`. La comunidad por defecto es `ailinkvip`; casi todas las tools aceptan `community` para operar otra donde el usuario sea miembro.

## ⚠️ SEGURIDAD — reglas innegociables (leer SIEMPRE antes de actuar)

La sesión es la **cuenta personal real** del usuario en Skool. Automatizar Skool va contra su ToS y **un baneo caería sobre esa cuenta**. Las acciones de **escritura** (`skool_create_post`, `skool_create_comment`) son el mayor disparador. Por tanto:

1. **Confirmación previa por cada escritura.** Antes de CUALQUIER `skool_create_post` / `skool_create_comment`, muestra al usuario el **destino exacto** (comunidad y, para comentar, qué post) y el **texto exacto**, y espera su "sí" para ESA acción concreta. Nunca asumas consentimiento de una acción anterior. La tool exige `confirm:true` y el server además la rechaza sin él.
2. **Nada de bulk.** Prohibido iterar escrituras sobre una lista. Una a una, cada una confirmada. Si el usuario pide "comenta en estos 20", explícale el riesgo y hazlo de una en una con su OK, o rechaza el volumen.
3. **Ritmo humano.** No dispares lecturas masivas en ráfaga. Para recorrer muchas páginas (feed/miembros), espacia y avisa.
4. **Topes diarios conservadores** (ajústalos a la baja, nunca al alza): **≤ 3–5 posts/día**, **≤ 10–15 comentarios/día**, siempre espaciados. Si el usuario quiere más, adviértele que sube el riesgo de restricción.
5. **La lectura es preferible a la escritura.** Cuando una tarea se pueda resolver leyendo/analizando, no escribas.
6. **Stop-on-checkpoint:** si una tool devuelve error de sesión, redirect a login, bloqueo del WAF o CAPTCHA, **PARA** y dile al usuario que re-autentique (`node ~/dev/skool-mcp-kit/bin/skool-session.js login`). No intentes rodearlo.
7. **Privacidad/GDPR:** `skool_members` **omite el email por defecto**; pídelo con `include_email:true` solo si el usuario lo necesita explícitamente, y recuérdale el deber de protección de datos si es uso comercial. No guardes datos personales de terceros en la Drive fuera de la carpeta del proyecto que corresponda.

## Puesta en marcha (una vez por máquina — paso humano)

El server usa la sesión de navegador del usuario (cookies de Skool, incl. `auth_token` y `aws-waf-token`) guardada en `~/.skool-mcp/session.json`.

```bash
# Sembrar desde un storageState existente (agent-browser/Playwright):
node ~/dev/skool-mcp-kit/bin/skool-session.js seed --from <storageState.json>
# Verificar la sesión:
node ~/dev/skool-mcp-kit/bin/skool-session.js status
# Si solo caducó el aws-waf-token y el perfil del navegador sigue logueado (no abre ventana):
node ~/dev/skool-mcp-kit/bin/skool-session.js refresh
# Re-login cuando caduque de verdad (abre navegador headed, acuña un aws-waf-token fresco y re-siembra):
node ~/dev/skool-mcp-kit/bin/skool-session.js login
# Y si está configurado el login desatendido (contraseña en ~/secrets), sin humano:
node ~/dev/skool-mcp-kit/bin/skool-session.js login --auto --email <correo>
```

**Cuánto dura:** `skool_status` devuelve `sesionCaduca` y `diasRestantes` — el `auth_token` es un JWT
de **un año**, y con él solo ya autentica (medido el 2026-09-04: las lecturas van sin `aws-waf-token`).
Ante un **403** hay que **navegar** para acuñar un `aws-waf-token` nuevo: `login` o `login --auto`.
`refresh` NO sirve para eso — solo recopia al session.json las cookies que ya están en el perfil.
Tras (re)sembrar, **reinicia la sesión de Claude Code** para que cargue el server.

## Herramientas MCP (11) — mapa

**Comunidad / lectura:**
- `skool_status` — valida la sesión y devuelve tu identidad + comunidad.
- `skool_community_info` — nombre, descripción, dueño, totales (miembros/posts/cursos), pestañas, enlaces.

**Calendario (headline):**
- `skool_calendar` — eventos/reuniones. Por defecto SOLO las **próximas** (desde ahora), ordenadas. `from`/`to` (YYYY-MM-DD) para un rango; `next`/`limit` para acotar.
- `skool_event` — detalle de un evento por `event_id` (+ `occurrence_id` si es recurrente).

**Feed / posts:**
- `skool_feed` — feed de la comunidad; `page`, `sort` (newest-cm | newest), `label`, `pinned_only`.
- `skool_post` — un post por su `post_slug` (campo `slug` del feed), con su hilo de comentarios.

**Miembros:**
- `skool_members` — directorio paginado (email omitido salvo `include_email:true`).
- `skool_search` — busca miembros por nombre.

**Classroom:**
- `skool_classroom` — lista de cursos; con `course_id` (id o slug), resumen del curso.

**Escritura (⚠️ requieren confirmación — ver SEGURIDAD):**
- `skool_create_post` — publica un post (`content`, `title?`, `label?`, `confirm:true`).
- `skool_create_comment` — comenta un post (`post_slug`|`post_id`, `content`, `confirm:true`).

## Flujo A — Calendario / próximas reuniones (headline)

1. `skool_calendar` — si el usuario pide "próximas reuniones/directos", úsalo tal cual (ya filtra a futuras). Para un mes/semana, pasa `from`/`to`.
2. Para una agenda legible, vuelca los eventos a un JSON en la carpeta del proyecto y usa el helper:
   ```bash
   python3 "$CLAUDE_SKILL_DIR/scripts/format_calendar.py" skool_events.json --next 5
   python3 "$CLAUDE_SKILL_DIR/scripts/format_calendar.py" skool_events.json --from 2026-08-01 --to 2026-08-31
   ```
   (`$CLAUDE_SKILL_DIR` = la carpeta de esta skill; si no existe la variable, usa la ruta absoluta a `scripts/`.)
3. Para el detalle/enlace de una sesión concreta, `skool_event`. **Nunca inventes horarios**: si no hay eventos próximos, dilo.

## Flujo B — Digest y analítica del feed

1. `skool_feed` (pagina con `page` si piden más). Para "qué rinde mejor", vuelca los posts a `skool_feed.json` en la carpeta del proyecto y analiza:
   ```bash
   python3 "$CLAUDE_SKILL_DIR/scripts/analyze_feed.py" skool_feed.json --rank engagement --top 5
   python3 "$CLAUDE_SKILL_DIR/scripts/analyze_feed.py" skool_feed.json --keyword "cliente"
   ```
2. Para leer un post concreto con su conversación, `skool_post` (trae los comentarios de primer nivel).

## Flujo C — Miembros y búsqueda

`skool_members` (paginado) o `skool_search {query}` con ritmo humano. Presenta compacto (nombre, rol, nivel, online). Email omitido salvo petición explícita; aplica la nota GDPR si es uso comercial.

## Flujo D — Classroom

`skool_classroom` para el árbol de cursos (título, módulos, acceso). Con `course_id`, resumen del curso. El contenido de las lecciones (vídeos/transcripciones) vive en el espejo local de AILINK / NotebookLM; para transcribir vídeos Loom en vivo, usa el protocolo `skool-loom-extraction` (agent-browser + yt-dlp).

## Flujo E — Publicar / comentar (ESCRITURA)

1. **Redacta el texto** (post o comentario).
2. **Muéstraselo al usuario** junto al destino exacto (comunidad / post).
3. Solo tras el **"sí" explícito**, ejecuta `skool_create_post` / `skool_create_comment` con `confirm:true`.
4. Lleva mentalmente la cuenta del día contra los topes de SEGURIDAD; si te acercas, avisa y detente.

## Ahorro de tokens

Acota `limit`/`next` a lo que se pida; no traigas comentarios (`with_comments:false`) si no hacen falta; pagina bajo demanda en vez de barrer todo el feed/miembros.

## Solución de problemas

- **"Sesión inválida" / redirect a login / status token_valid:false:** re-autentica con `bin/skool-session.js login`, luego `status`.
- **Bloqueo del WAF (403):** corre `bin/skool-session.js login --auto` (o `login`): solo navegando con un navegador real se acuña un `aws-waf-token` nuevo. `refresh` no navega y no lo arregla.
- **`buildId` cambió (deploy de Skool):** el server lo re-scrapea solo; si algo da 404 puntual, reintenta.
- **api2 "action not permitted":** eres miembro (no admin) — algunas rutas de api2 son de admin; las lecturas van por SSR y funcionan.

## Créditos

Servidor y skill propios (Node, cero deps; molde de plumbing `nt-mcp-server`). Conocimiento de la API interna de Skool (rutas `_next/data`, `api2.skool.com`, cuerpos de post/comentario) documentado a partir de la investigación de [`louiewoof2026/skool-mcp`](https://github.com/louiewoof2026/skool-mcp) (su `API-DISCOVERY.md`), **reimplementado como código propio, sin copiar**. No afiliado a Skool; uso bajo tu responsabilidad (ver ToS de Skool).
