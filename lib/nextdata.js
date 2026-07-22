// nextdata.js — lectura por las rutas SSR de Next.js: _next/data/{buildId}/{page}.json
// Fuente primaria del CALENDARIO (los eventos vienen server-rendered en pageProps.renderData).

import { skoolFetch, getJson } from './http.js';

const WWW = 'https://www.skool.com';
const BUILD_ID_TTL = 30 * 60 * 1000; // 30 min
let buildIdCache = null; // { id, at }

/** Extrae el buildId scrapeando __NEXT_DATA__ de una página (rota en cada deploy). */
export async function getBuildId(force = false) {
  if (!force && buildIdCache && Date.now() - buildIdCache.at < BUILD_ID_TTL) return buildIdCache.id;
  const { status, text } = await skoolFetch(WWW, { method: 'GET' });
  if (status < 200 || status >= 300) throw new Error(`No pude cargar www.skool.com para el buildId (status ${status}).`);
  const m = text.match(/"buildId"\s*:\s*"([^"]+)"/);
  if (!m) throw new Error('No encontré buildId en __NEXT_DATA__.');
  buildIdCache = { id: m[1], at: Date.now() };
  return m[1];
}

/**
 * GET _next/data/{buildId}/{pagePath}.json?params → pageProps.
 * pagePath sin barra inicial, p.ej. `${slug}/calendar`. Reintenta con buildId fresco en 404.
 */
export async function nextData(pagePath, params = {}) {
  let buildId = await getBuildId();
  const build = (bid) => {
    const u = new URL(`/_next/data/${bid}/${pagePath}.json`, WWW);
    for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, String(v));
    return u.toString();
  };
  let data;
  try {
    data = await getJson(build(buildId));
  } catch (err) {
    if (/→ 404/.test(err.message)) { // buildId cambió por un deploy → refrescar y reintentar
      buildId = await getBuildId(true);
      data = await getJson(build(buildId));
    } else throw err;
  }
  // Rutas gated devuelven un redirect si la sesión no vale.
  if (data && data.__N_REDIRECT) throw new Error(`Redirect a ${data.__N_REDIRECT} (¿sesión inválida?).`);
  return (data && data.pageProps) || data;
}
