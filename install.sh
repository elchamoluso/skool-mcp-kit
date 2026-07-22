#!/usr/bin/env bash
# install.sh — instala el kit Skool MCP (Claude Code) en macOS/Linux.
# Idempotente: re-ejecutar actualiza la skill y no duplica el registro del server.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
info() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mAVISO:\033[0m %s\n' "$*"; }

# 1) Node ≥ 18 (el server usa fetch global, cero deps npm)
if ! command -v node >/dev/null 2>&1; then
  warn "Node no está instalado. Instala Node ≥ 18 y re-ejecuta."; exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || { warn "Se requiere Node ≥ 18 (tienes $(node -v))."; exit 1; }
info "node: $(node -v)"

# 2) Skill de Claude Code (por usuario). ~/.claude/skills puede ser un symlink (p.ej. a la Drive): se escribe a través de él.
SKILL_DST="$HOME/.claude/skills/skool"
mkdir -p "$HOME/.claude/skills"
rm -rf "$SKILL_DST"
cp -r "$REPO_DIR/skills/skool" "$SKILL_DST"
info "Skill instalada en $SKILL_DST"

# 3) Registrar el server MCP en Claude Code (scope user; auth por sesión, sin secretos en el registro)
if command -v claude >/dev/null 2>&1; then
  if claude mcp add skool --scope user --transport stdio \
      --env SKOOL_COMMUNITY="${SKOOL_COMMUNITY:-ailinkvip}" \
      -- node "$REPO_DIR/skool-mcp-server.js" >/dev/null 2>&1; then
    info "MCP 'skool' registrado en Claude Code (scope user)."
  else
    info "MCP 'skool' ya estaba registrado (o el registro falló) — verifica con: claude mcp list"
  fi
else
  warn "CLI 'claude' no encontrada. Añade a tu .mcp.json la entrada de configs/claude-code.mcp.json."
fi

# 4) Paso HUMANO: sembrar/renovar la sesión de Skool (una vez por máquina; la sesión NUNCA se copia al repo)
echo
info "Instalación completada. Falta el paso humano (una vez por máquina):"
echo "    # Si tienes un storageState (agent-browser/Playwright) con la sesión de Skool:"
echo "    node \"$REPO_DIR/bin/skool-session.js\" seed --from <storageState.json>"
echo "    # O login interactivo (abre navegador; inicia sesión a mano):"
echo "    node \"$REPO_DIR/bin/skool-session.js\" login"
echo "    node \"$REPO_DIR/bin/skool-session.js\" status   # verifica"
echo "Después reinicia Claude Code para que cargue el server."
