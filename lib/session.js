// session.js — carga/persiste la sesión de Skool (cookies del navegador) para el server MCP.
//
// La sesión vive en ~/.skool-mcp/session.json (fuera del repo, chmod 600). Formato:
//   { "cookies": [ { "name": "...", "value": "...", "domain": ".skool.com", "path": "/" }, ... ],
//     "savedAt": "ISO", "community": "ailinkvip" }
//
// Se siembra desde un storageState de Playwright/agent-browser (bin/skool-session.js seed).
// NUNCA imprime valores de cookies.

import { readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export const SESSION_DIR = join(homedir(), '.skool-mcp');
export const SESSION_FILE = process.env.SKOOL_SESSION_FILE || join(SESSION_DIR, 'session.json');
export const DEFAULT_COMMUNITY = process.env.SKOOL_COMMUNITY || 'ailinkvip';

// Solo cookies del dominio de Skool (se descartan Stripe m.stripe.com, etc.).
function isSkoolCookie(c) {
  const d = (c.domain || '').replace(/^\./, '');
  return d === 'skool.com' || d.endsWith('.skool.com');
}

/**
 * Lee la sesión de disco. Devuelve { cookieHeader, cookies, community, savedAt }.
 * Lanza un Error con instrucción de re-seed si falta el fichero o no hay auth_token.
 */
export function loadSession() {
  let raw;
  try {
    raw = readFileSync(SESSION_FILE, 'utf-8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new Error(
        `No hay sesión en ${SESSION_FILE}. Siémbrala con:\n` +
        `  node ${join(import.meta.dirname, '..', 'bin', 'skool-session.js')} seed --from <storageState.json>`
      );
    }
    throw new Error(`No pude leer la sesión: ${err.message}`);
  }
  const data = JSON.parse(raw);
  const cookies = (data.cookies || []).filter(isSkoolCookie);
  if (!cookies.some((c) => c.name === 'auth_token')) {
    throw new Error(`La sesión en ${SESSION_FILE} no tiene auth_token. Re-siembra o re-login.`);
  }
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  return {
    cookieHeader,
    cookies,
    community: data.community || DEFAULT_COMMUNITY,
    savedAt: data.savedAt || null,
  };
}

/**
 * Guarda un array crudo de cookies (de un storageState o de `agent-browser cookies get`)
 * filtrado a Skool. Devuelve los nombres guardados (sin valores).
 */
export function seedFromCookieArray(cookieArray, community = DEFAULT_COMMUNITY) {
  const cookies = (cookieArray || [])
    .filter(isSkoolCookie)
    .map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path || '/' }));
  if (!cookies.some((c) => c.name === 'auth_token')) {
    throw new Error('El origen no contiene la cookie auth_token de Skool (¿login incompleto?).');
  }
  writeSession(cookies, community);
  return cookies.map((c) => c.name);
}

/** Siembra desde un storageState de Playwright/agent-browser (fichero con {cookies:[...]}). */
export function seedFromStorageState(storageStatePath, community = DEFAULT_COMMUNITY) {
  const state = JSON.parse(readFileSync(storageStatePath, 'utf-8'));
  return seedFromCookieArray(Array.isArray(state) ? state : state.cookies, community);
}

/** Persiste el array de cookies a session.json con permisos restrictivos. */
export function writeSession(cookies, community = DEFAULT_COMMUNITY) {
  mkdirSync(SESSION_DIR, { recursive: true, mode: 0o700 });
  const payload = { cookies, community, savedAt: new Date().toISOString() };
  writeFileSync(SESSION_FILE, JSON.stringify(payload, null, 2), { mode: 0o600 });
  chmodSync(SESSION_FILE, 0o600);
}
