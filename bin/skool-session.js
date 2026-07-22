#!/usr/bin/env node
// skool-session.js — gestiona la sesión de Skool del server MCP (paso humano, fuera de la superficie de tools).
//
//   node bin/skool-session.js seed --from <storageState.json> [--community <slug>]
//   node bin/skool-session.js status
//   node bin/skool-session.js login [--community <slug>]     # abre agent-browser headed, login manual, guarda estado
//   node bin/skool-session.js logout
//
// NUNCA imprime valores de cookies.

import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { join } from 'node:path';
import {
  SESSION_DIR, SESSION_FILE, DEFAULT_COMMUNITY,
  loadSession, seedFromStorageState, seedFromCookieArray,
} from '../lib/session.js';
import { getStatus } from '../lib/read.js';

const BROWSER_PROFILE = join(SESSION_DIR, 'browser-profile');

function arg(name, fallback = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const cmd = process.argv[2];

async function main() {
  switch (cmd) {
    case 'seed': {
      const from = arg('from');
      if (!from) throw new Error('Falta --from <storageState.json>');
      const community = arg('community', DEFAULT_COMMUNITY);
      const names = seedFromStorageState(from, community);
      console.log(`✓ Sesión sembrada en ${SESSION_FILE} (comunidad: ${community}).`);
      console.log(`  Cookies guardadas: ${names.join(', ')}`);
      if (!names.includes('aws-waf-token')) {
        console.warn('  AVISO: no hay aws-waf-token; el WAF podría bloquear lecturas HTTP hasta un login headed.');
      }
      break;
    }
    case 'status': {
      const { community, savedAt } = loadSession();
      console.log(`Sesión: ${SESSION_FILE} · comunidad ${community} · guardada ${savedAt || '?'}`);
      // Validez real de sesión = SSR con `self` poblado (api2 tiene quirks de permiso por endpoint).
      const st = await getStatus(community);
      if (st.authenticated) {
        console.log(`✓ token_valid: true — sesión activa como ${st.self?.name || st.self?.id} en ${community}.`);
      } else {
        console.error('✗ token_valid: false — la sesión no está autenticada (self=null).');
        console.error('  Re-autentica con: node bin/skool-session.js login');
        process.exit(1);
      }
      break;
    }
    case 'login': {
      const community = arg('community', DEFAULT_COMMUNITY);
      // Perfil persistente: el navegador acuña un aws-waf-token fresco y mantiene la sesión.
      console.log('Abriendo navegador (headed) para login manual de Skool…');
      execFileSync('agent-browser', ['--headed', '--profile', BROWSER_PROFILE,
        'open', `https://www.skool.com/${community}`], { stdio: 'inherit' });
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      await rl.question('  → Inicia sesión en la ventana. Cuando veas la comunidad cargada, pulsa Enter aquí… ');
      rl.close();
      // cookies get (CDP lee también httpOnly: auth_token, aws-waf-token).
      const out = execFileSync('agent-browser', ['--profile', BROWSER_PROFILE, 'cookies', 'get'], { encoding: 'utf-8' });
      let arr;
      try { const j = JSON.parse(out); arr = Array.isArray(j) ? j : j.cookies; }
      catch { throw new Error('No pude parsear la salida de `agent-browser cookies get`.'); }
      const names = seedFromCookieArray(arr, community);
      execFileSync('agent-browser', ['close', '--all'], { stdio: 'ignore' });
      console.log(`✓ Sesión re-sembrada desde el login (cookies: ${names.join(', ')}).`);
      if (!names.includes('aws-waf-token')) console.warn('  AVISO: no capturé aws-waf-token; reintenta el login.');
      break;
    }
    case 'logout': {
      if (existsSync(SESSION_FILE)) rmSync(SESSION_FILE, { force: true });
      console.log(`✓ Sesión borrada (${SESSION_FILE}).`);
      break;
    }
    default:
      console.error('Uso: skool-session.js <seed|status|login|logout> [--from f] [--community slug]');
      process.exit(2);
  }
}

main().catch((err) => { console.error(`Error: ${err.message}`); process.exit(1); });
