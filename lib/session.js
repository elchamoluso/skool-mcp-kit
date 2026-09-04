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

/**
 * Caducidad del `auth_token`, leída de su propio claim `exp`.
 *
 * El token es un JWT (`exp`, `iat`, `user_id`) y dura **un año** desde el login: medido el
 * 2026-09-04, `exp` caía exactamente 365 días después. Esa es la vida real de la sesión, así que es
 * el dato que hay que enseñar — no el `expires` de la cookie, que dice «sesión» y no significa nada.
 *
 * Devuelve `{ expiresAt: Date, daysLeft: number, expired: boolean }`, o `null` si el token no es un
 * JWT legible. **Nunca devuelve ni imprime el valor del token.**
 */
export function tokenExpiry(cookies) {
  const t = (cookies || []).find((c) => c.name === 'auth_token');
  if (!t || typeof t.value !== 'string') return null;
  const parts = t.value.split('.');
  if (parts.length !== 3) return null;
  let claims;
  try {
    claims = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8'));
  } catch { return null; }
  if (!claims || typeof claims.exp !== 'number') return null;
  const expiresAt = new Date(claims.exp * 1000);
  const restante = expiresAt.getTime() - Date.now();
  // `floor`, no `round`: con `round`, un token al que le quedan 11 horas sale como «0 días» y, con
  // la comparación `<= 0`, como CADUCADO — y eso dispara un login interactivo que no hacía falta.
  // Caducado es solo caducado: que la fecha ya haya pasado.
  const daysLeft = Math.floor(restante / 86400000);
  return { expiresAt, daysLeft, expired: restante <= 0 };
}

/** Persiste el array de cookies a session.json con permisos restrictivos. */
export function writeSession(cookies, community = DEFAULT_COMMUNITY) {
  mkdirSync(SESSION_DIR, { recursive: true, mode: 0o700 });
  const payload = { cookies, community, savedAt: new Date().toISOString() };
  writeFileSync(SESSION_FILE, JSON.stringify(payload, null, 2), { mode: 0o600 });
  chmodSync(SESSION_FILE, 0o600);
}
