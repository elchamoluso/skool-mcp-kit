#!/usr/bin/env node
// skool-session.js — gestiona la sesión de Skool del server MCP (paso humano, fuera de la superficie de tools).
//
//   node bin/skool-session.js seed --from <storageState.json> [--community <slug>]
//   node bin/skool-session.js status
//   node bin/skool-session.js login [--community <slug>]     # abre agent-browser headed, login manual, guarda estado
//   node bin/skool-session.js refresh [--community <slug>]   # re-siembra del perfil ya logueado, sin navegador
//   node bin/skool-session.js login --auto --email <dir>     # login DESATENDIDO (contraseña en fichero)
//   node bin/skool-session.js logout
//
// NUNCA imprime valores de cookies.

import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import {
  SESSION_DIR, SESSION_FILE, DEFAULT_COMMUNITY,
  loadSession, seedFromStorageState, seedFromCookieArray, tokenExpiry,
} from '../lib/session.js';
import { getStatus } from '../lib/read.js';
import { autoLogin, readPassword } from '../lib/autologin.js';

const BROWSER_PROFILE = join(SESSION_DIR, 'browser-profile');

function arg(name, fallback = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

/**
 * Lee las cookies del perfil del navegador y devuelve el array crudo.
 *
 * Dos vías, en este orden, porque la salida de `agent-browser` ha cambiado de forma entre versiones:
 *   1. `--json cookies get`. Sin `--json` la CLI (≥0.33) imprime `name=value` en texto plano, que no
 *      trae dominio y por tanto no sirve para sembrar. Y con `--json` el sobre es
 *      `{success, data:{cookies:[…]}}`, no un array pelado: por eso se aceptan las tres formas.
 *   2. `state save <fichero>` → storageState de Playwright (`{cookies, origins}`). Es la vía
 *      documentada del `seed`, así que si la primera falla o no trae `auth_token`, se cae aquí.
 *
 * OJO al fallo silencioso que obliga a este orden (agent-browser 0.33.2, comprobado 2026-09-04):
 * con el navegador CERRADO, `cookies get --json` responde `{"success":true,"data":{"cookies":[]}}` —
 * éxito con lista vacía, sin error. Por eso la condición de aceptación no es «¿parseó?» sino
 * «¿trae auth_token?»: si no, se cae a `state save`, que sí lee el perfil persistido en disco.
 *
 * Nunca imprime valores de cookies, y el fichero temporal se borra siempre.
 */
function readCookiesFromProfile() {
  const pick = (j) => (Array.isArray(j) ? j : j?.cookies || j?.data?.cookies || null);
  const hasAuth = (arr) => Array.isArray(arr) && arr.some((c) => c && c.name === 'auth_token');

  let viaJson = null;
  try {
    const out = execFileSync('agent-browser', ['--json', '--profile', BROWSER_PROFILE, 'cookies', 'get'],
      { encoding: 'utf-8' });
    viaJson = pick(JSON.parse(out));
  } catch { /* CLI vieja, salida en texto plano o error: se prueba la vía 2 */ }
  if (hasAuth(viaJson)) return viaJson;

  const tmp = join(SESSION_DIR, 'state-capture.json');
  try {
    execFileSync('agent-browser', ['--profile', BROWSER_PROFILE, 'state', 'save', tmp], { stdio: 'ignore' });
    const state = JSON.parse(readFileSync(tmp, 'utf-8'));
    const viaState = pick(state);
    if (hasAuth(viaState)) return viaState;
    if (viaJson || viaState) {
      throw new Error('El navegador no tiene la cookie auth_token: el login no llegó a completarse.');
    }
    throw new Error('No pude leer las cookies del perfil ni por `cookies get --json` ni por `state save`.');
  } finally {
    if (existsSync(tmp)) rmSync(tmp, { force: true });
  }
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
      const { community, savedAt, cookies } = loadSession();
      console.log(`Sesión: ${SESSION_FILE} · comunidad ${community} · guardada ${savedAt || '?'}`);
      const exp = tokenExpiry(cookies);
      if (exp) {
        const fecha = exp.expiresAt.toISOString().slice(0, 10);
        if (exp.expired) console.error(`✗ El auth_token caducó el ${fecha}. Renueva con: skool-session.js login`);
        else if (exp.daysLeft <= 30) console.warn(`⚠ El auth_token caduca el ${fecha} — quedan ${exp.daysLeft} días. Renueva con: skool-session.js login`);
        else console.log(`  auth_token: válido hasta ${fecha} (${exp.daysLeft} días).`);
      }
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

      // --auto: sin humano. Abre el navegador headless, rellena el formulario real por CDP y re-siembra.
      // La contraseña se lee de fichero y viaja por el socket CDP: nunca por argv ni por el entorno.
      if (process.argv.includes('--auto')) {
        const email = arg('email', process.env.SKOOL_EMAIL);
        if (!email) throw new Error('Falta el correo: --email <dir> o la variable SKOOL_EMAIL.');
        const pwFile = arg('password-file', process.env.SKOOL_PASSWORD_FILE || join(homedir(), 'secrets', 'skool.password'));
        const password = readPassword(pwFile);
        const codeCommand = process.env.SKOOL_CODE_COMMAND || null;

        console.log('Abriendo navegador headless…');
        execFileSync('agent-browser', ['--profile', BROWSER_PROFILE, 'open', 'https://www.skool.com/'], { stdio: 'ignore' });
        // Un perfil que YA tiene sesión redirige /login al feed y entonces no hay formulario que
        // rellenar. Y `--auto` existe justo para renovar, o sea que casi siempre se ejecuta con la
        // sesión vieja todavía viva. Se limpian las cookies del perfil para entrar de verdad y que
        // el token que salga sea nuevo. La sesión guardada en session.json no se toca hasta que el
        // login funciona: si falla, se conserva la que ya había.
        execFileSync('agent-browser', ['--profile', BROWSER_PROFILE, 'cookies', 'clear'], { stdio: 'ignore' });
        execFileSync('agent-browser', ['--profile', BROWSER_PROFILE, 'open', 'https://www.skool.com/login'], { stdio: 'ignore' });
        const cdpUrl = execFileSync('agent-browser', ['--profile', BROWSER_PROFILE, 'get', 'cdp-url'], { encoding: 'utf-8' }).trim();

        let cookiesNuevas = null;
        try {
          const r = await autoLogin({ cdpUrl, email, password, codeCommand, log: (m) => console.log(`  · ${m}`) });
          console.log(`✓ Login completado${r.usedCode ? ' (con código del correo)' : ''} — la app quedó en ${r.path}`);
          cookiesNuevas = readCookiesFromProfile();      // con el navegador aún vivo
        } finally {
          // `close` sin `--all`: cerrar todas las sesiones se llevaría por delante cualquier otra
          // automatización de navegador de la máquina. Y va envuelto para no tapar el error real.
          try { execFileSync('agent-browser', ['--profile', BROWSER_PROFILE, 'close'], { stdio: 'ignore' }); } catch { /* da igual */ }
        }
        // Sembrar SOLO si el login fue bien; si esto revienta, que se vea, y no un «✓» mentiroso.
        const names = seedFromCookieArray(cookiesNuevas, community);
        console.log(`✓ Sesión sembrada (cookies: ${names.join(', ')}).`);
        const exp = tokenExpiry(loadSession().cookies);
        if (exp) console.log(`  auth_token: válido hasta ${exp.expiresAt.toISOString().slice(0,10)} (${exp.daysLeft} días).`);
        break;
      }

      // Perfil persistente: el navegador acuña un aws-waf-token fresco y mantiene la sesión.
      console.log('Abriendo navegador (headed) para login manual de Skool…');
      execFileSync('agent-browser', ['--headed', '--profile', BROWSER_PROFILE,
        'open', `https://www.skool.com/${community}`], { stdio: 'inherit' });
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      await rl.question('  → Inicia sesión en la ventana. Cuando veas la comunidad cargada, pulsa Enter aquí… ');
      rl.close();
      // CDP lee también las httpOnly: auth_token y aws-waf-token.
      const names = seedFromCookieArray(readCookiesFromProfile(), community);
      execFileSync('agent-browser', ['close', '--all'], { stdio: 'ignore' });
      console.log(`✓ Sesión re-sembrada desde el login (cookies: ${names.join(', ')}).`);
      if (!names.includes('aws-waf-token')) console.warn('  AVISO: no capturé aws-waf-token; reintenta el login.');
      break;
    }
    case 'refresh': {
      // El auth_token dura ~1 año y el aws-waf-token ~3 días: si solo caducó el segundo y el perfil
      // del navegador sigue logueado, esto re-siembra sin login interactivo.
      const community = arg('community', DEFAULT_COMMUNITY);
      if (!existsSync(BROWSER_PROFILE)) {
        throw new Error(`No hay perfil de navegador en ${BROWSER_PROFILE}. Usa \`login\` la primera vez.`);
      }
      const names = seedFromCookieArray(readCookiesFromProfile(), community);
      console.log(`✓ Sesión re-sembrada desde el perfil (cookies: ${names.join(', ')}).`);
      if (!names.includes('aws-waf-token')) {
        console.warn('  AVISO: no hay aws-waf-token; hace falta un `login` headed para que el navegador acuñe uno.');
      }
      break;
    }
    case 'logout': {
      if (existsSync(SESSION_FILE)) rmSync(SESSION_FILE, { force: true });
      console.log(`✓ Sesión borrada (${SESSION_FILE}).`);
      break;
    }
    default:
      console.error('Uso: skool-session.js <seed|status|login [--auto --email X]|refresh|logout> [--from f] [--community slug]');
      process.exit(2);
  }
}

main().catch((err) => { console.error(`Error: ${err.message}`); process.exit(1); });
