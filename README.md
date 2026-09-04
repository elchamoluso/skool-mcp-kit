# skool-mcp-kit

Servidor **MCP** + **skill** de Claude Code para operar y analizar tu comunidad de **Skool** con tu propia sesión: ver el **calendario de reuniones/eventos**, leer el feed y los posts, consultar la comunidad, el classroom y los miembros, buscar, y **publicar/comentar** en tu nombre (con confirmación). Espejo del patrón del kit de LinkedIn del autor. **Cero dependencias npm** (Node ≥ 18, `fetch` global).

> ⚠️ Skool no tiene API pública: esto usa su API interna vía tu sesión autenticada. Va contra el ToS de Skool; úsalo solo con **tu** cuenta, a **ritmo humano**, asumiendo el riesgo. No afiliado a Skool.

## Arquitectura

- **Lectura (primaria):** rutas SSR de Next.js `www.skool.com/_next/data/{buildId}/…json` con las cookies de sesión (`self` poblado = autenticado). El `buildId` se scrapea en vivo.
- **api2.skool.com:** búsqueda de miembros, comentarios de un post, metadata pública y las **escrituras** (`POST /posts`, `POST /comments`).
- **Auth:** cookies de Skool en `~/.skool-mcp/session.json` (chmod 600), nunca en el repo. La que
  autentica es **`auth_token`**, un JWT que **dura un año** (su claim `exp`; medido el 2026-09-04,
  exactamente 365 días desde el login). `client_id` y `aws-waf-token` acompañan.
  **Medido el 2026-09-04:** las lecturas SSR funcionan con **`auth_token` a secas** — sin
  `aws-waf-token` y sin `client_id`. O sea que la sesión es tan estable como la de un token de API:
  se siembra una vez y aguanta el año. El `aws-waf-token` solo importa si el WAF llega a plantar un
  challenge, y entonces hace falta un navegador para acuñar uno nuevo.

## Instalación

```bash
git clone https://github.com/elchamoluso/skool-mcp-kit.git && cd skool-mcp-kit
bash install.sh            # copia la skill + registra el MCP (scope user)
# Sesión (una vez por máquina):
node bin/skool-session.js seed --from <storageState.json>   # desde un state de agent-browser/Playwright
#   o:  node bin/skool-session.js login                     # login interactivo en navegador
node bin/skool-session.js status                            # verifica token_valid
# Reinicia Claude Code para cargar el server MCP.
```

Registro manual (si no usas el installer): copia `configs/claude-code.mcp.json` a tu `.mcp.json`, o:
```bash
claude mcp add skool --scope user --transport stdio --env SKOOL_COMMUNITY=ailinkvip -- node "$PWD/skool-mcp-server.js"
```

## Herramientas (`mcp__skool__*`)

| Tool | Qué hace |
|---|---|
| `skool_status` | Valida la sesión y devuelve tu identidad + comunidad. |
| `skool_community_info` | Nombre, descripción, dueño, totales, pestañas, enlaces. |
| `skool_calendar` | **Calendario de eventos/reuniones** (por defecto próximas). `from`/`to`/`next`/`limit`. |
| `skool_event` | Detalle de un evento por `event_id` (+ `occurrence_id`). |
| `skool_feed` | Feed de posts (`page`, `sort`, `label`, `pinned_only`). |
| `skool_post` | Un post por `post_slug` + su hilo de comentarios. |
| `skool_members` | Directorio paginado (email omitido salvo `include_email:true`). |
| `skool_search` | Busca miembros por nombre. |
| `skool_classroom` | Cursos; con `course_id`, resumen del curso. |
| `skool_create_post` ⚠️ | Publica un post (`content`, `title?`, `label?`, `confirm:true`). |
| `skool_create_comment` ⚠️ | Comenta un post (`post_slug`\|`post_id`, `content`, `confirm:true`). |

Las **escrituras exigen `confirm:true`** (gate en el server) además de los guardrails de la skill (confirmación por acción, sin bulk, topes diarios, ritmo humano, stop-on-checkpoint).

## CLI de sesión (`bin/skool-session.js`)

`seed --from <state>` · `status` · `login` (navegador headed → re-siembra y refresca el `aws-waf-token`) ·
`refresh` (re-siembra desde el perfil ya logueado, **sin abrir navegador**) · `logout`.

> La captura de cookies prueba `cookies get --json` y, si no trae `auth_token`, cae a `state save`.
> Hace falta: con el navegador cerrado, `agent-browser 0.33.2` devuelve `success:true` con **cero
> cookies**, y sin `--json` imprime texto plano sin dominio. `refresh` sirve cuando solo caducó el
> `aws-waf-token` y el perfil sigue logueado; si tampoco eso basta, `login`.

## Sesión caducada / bloqueo del WAF

`status` y la tool `skool_status` dicen **hasta qué día vale la sesión** (`sesionCaduca`,
`diasRestantes`), leyendo el `exp` del JWT sin salir a la red, y avisan solos por debajo de 30 días.
No hay que adivinar cuándo toca renovar.

| Síntoma | Qué es | Qué hacer |
|---|---|---|
| `status` avisa de que quedan pocos días, o `token_valid:false` | El JWT llegó a su año | `login` (navegador headed, login manual) |
| Una lectura devuelve **403** | El WAF plantó un challenge | `refresh` primero (headless, sin ventana); si sigue, `login` |
| Redirect a `/login` en una ruta SSR | La sesión no vale para esa comunidad | `status` para confirmar, y `login` |

`refresh` no abre ventana: relee el perfil persistente de `~/.skool-mcp/browser-profile`, que
conserva la sesión entre reinicios. Solo hace falta `login` cuando ese perfil también ha caducado.

## Créditos

Código propio (molde de plumbing MCP: `nt-mcp-server`). Conocimiento de la API interna de Skool documentado a partir de [`louiewoof2026/skool-mcp`](https://github.com/louiewoof2026/skool-mcp) (`API-DISCOVERY.md`), reimplementado sin copiar código. Licencia **MIT**. Ver `README.en.md` para la versión en inglés.
