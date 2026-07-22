// http.js — capa HTTP compartida hacia Skool: cookies de sesión + User-Agent realista + detección de WAF.
//
// Modelo de recuperación (simple): el token del WAF (aws-waf-token, ~3 días) solo lo acuña un navegador
// real. Cuando el HTTP se bloquea (403/429/503) se lanza WafError → el usuario corre `skool-session.js
// login`, que abre agent-browser, re-acuña un aws-waf-token fresco y re-siembra session.json. Sin
// fallback de navegador en tiempo de lectura (innecesario: el re-login refresca el HTTP durante ~3 días).

import { loadSession } from './session.js';

export const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class WafError extends Error {
  constructor(status, snippet) {
    super(`WAF/anti-bot bloqueó la petición (status ${status}). Re-login: node bin/skool-session.js login`);
    this.name = 'WafError';
    this.status = status;
    this.snippet = snippet;
  }
}
export class AuthError extends Error {
  constructor(status) {
    super(`Sesión inválida/caducada (status ${status}). Re-login: node bin/skool-session.js login`);
    this.name = 'AuthError';
    this.status = status;
  }
}

// El WAF bloquea con un status de rechazo (no con un 200 que trae contenido real;
// las páginas normales referencian el script awswaf en su HTML, así que NO se puede sniffar el cuerpo).
function looksLikeWaf(status) {
  return status === 403 || status === 429 || status === 503;
}

/**
 * Fetch crudo a Skool con cookies + UA. GET por defecto.
 * En 401 → AuthError. En challenge de WAF sobre un GET → intenta el fallback de navegador
 * (que devuelve el HTML/JSON renderado); si no hay fallback, lanza WafError.
 * Devuelve { status, text }.
 */
export async function skoolFetch(url, { method = 'GET', headers = {}, body = null } = {}) {
  const { cookieHeader } = loadSession();
  const h = {
    'User-Agent': USER_AGENT,
    Cookie: cookieHeader,
    Accept: 'application/json',
    ...headers,
  };
  if (body != null) h['Content-Type'] = h['Content-Type'] || 'application/json';

  const res = await fetch(url, { method, headers: h, body: body != null ? body : undefined });
  const text = await res.text();

  if (res.status === 401) throw new AuthError(401);
  if (looksLikeWaf(res.status)) throw new WafError(res.status, text.slice(0, 300));
  return { status: res.status, text };
}

/** GET que devuelve JSON parseado (o lanza con el cuerpo si no es 2xx). */
export async function getJson(url, headers = {}) {
  const { status, text } = await skoolFetch(url, { method: 'GET', headers });
  if (status < 200 || status >= 300) {
    throw new Error(`GET ${url} → ${status}: ${text.slice(0, 300)}`);
  }
  try { return JSON.parse(text); }
  catch { throw new Error(`GET ${url}: respuesta no-JSON: ${text.slice(0, 200)}`); }
}
