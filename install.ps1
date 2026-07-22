# install.ps1 — instala el kit Skool MCP (Claude Code) en Windows.
# Idempotente. Requiere Node >= 18.
$ErrorActionPreference = "Stop"
$RepoDir = Split-Path -Parent $MyInvocation.MyCommand.Path

# 1) Node >= 18
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Write-Host "AVISO: instala Node >= 18 y re-ejecuta." -ForegroundColor Yellow; exit 1 }
$major = (& node -p "process.versions.node.split('.')[0]")
if ([int]$major -lt 18) { Write-Host "AVISO: se requiere Node >= 18." -ForegroundColor Yellow; exit 1 }
Write-Host "==> node: $(& node -v)" -ForegroundColor Cyan

# 2) Skill de Claude Code
$SkillDst = Join-Path $env:USERPROFILE ".claude\skills\skool"
New-Item -ItemType Directory -Force -Path (Split-Path $SkillDst) | Out-Null
if (Test-Path $SkillDst) { Remove-Item -Recurse -Force $SkillDst }
Copy-Item -Recurse (Join-Path $RepoDir "skills\skool") $SkillDst
Write-Host "==> Skill instalada en $SkillDst" -ForegroundColor Cyan

# 3) Registrar el server MCP
$claude = Get-Command claude -ErrorAction SilentlyContinue
if ($claude) {
  $server = Join-Path $RepoDir "skool-mcp-server.js"
  $community = if ($env:SKOOL_COMMUNITY) { $env:SKOOL_COMMUNITY } else { "ailinkvip" }
  & claude mcp add skool --scope user --transport stdio --env "SKOOL_COMMUNITY=$community" -- node "$server" 2>$null
  Write-Host "==> MCP 'skool' registrado (verifica con: claude mcp list)" -ForegroundColor Cyan
} else {
  Write-Host "AVISO: CLI 'claude' no encontrada. Usa configs/claude-code.mcp.json." -ForegroundColor Yellow
}

# 4) Paso humano
Write-Host ""
Write-Host "==> Falta el paso humano (una vez por máquina):" -ForegroundColor Cyan
Write-Host "    node `"$RepoDir\bin\skool-session.js`" login"
Write-Host "    node `"$RepoDir\bin\skool-session.js`" status"
Write-Host "Después reinicia Claude Code."
