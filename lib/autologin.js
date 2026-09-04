// autologin.js — login desatendido de Skool conduciendo el formulario real por CDP.
//
// POR QUÉ ASÍ, y no por HTTP (medido el 2026-09-04 contra la API real):
//   · `POST api2.skool.com/auth/login` y `/auth/login-with-code-init` devuelven **403 del WAF** desde
//     fuera del navegador, y también desde un `fetch` inyectado en la página. Los GET de la misma API
//     sí pasan (`/users/me` responde 404 «user name not found: me», que es respuesta de la app).
//     O sea: el WAF guarda específicamente los POST de auth, y solo los acepta del formulario real.
//   · No hay endpoint de renovación: `/auth/session` responde 405 a GET, POST y PUT, y las lecturas
//     normales nunca reemiten `auth_token`. La sesión no se prorroga sola; hay que volver a entrar.
//
// La contraseña viaja DENTRO del mensaje CDP (WebSocket local), nunca por argv: un `ps` no la ve, y
// tampoco queda en el historial. Se lee de un fichero con permisos restrictivos, nunca de un flag.
// Requiere `WebSocket` global (**Node ≥ 22**; en la 21 va detrás de --experimental-websocket).
// El resto del kit sigue funcionando en Node ≥ 18.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Cliente CDP mínimo sobre el WebSocket que expone `agent-browser get cdp-url`. */
async function connectCDP(url) {
  if (typeof WebSocket === 'undefined') {
    throw new Error('Este Node no trae WebSocket global: `login --auto` necesita Node ≥ 22 (o 21 con --experimental-websocket).');
  }
  const ws = new WebSocket(url);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error(`No pude conectar al CDP del navegador (${url}).`));
  });
  let id = 0;
  const pending = new Map();
  // Si el navegador se muere a media sesión, hay que reventar TODAS las promesas pendientes. Sin
  // esto, el `await` de la siguiente evaluación no se resuelve nunca y el bucle con `deadline` no
  // vuelve a comprobarse: el login desatendido se queda colgado en vez de rendirse a los 120 s.
  const abortarPendientes = (motivo) => {
    for (const { rej } of pending.values()) rej(new Error(motivo));
    pending.clear();
  };
  ws.onclose = () => abortarPendientes('El navegador cerró la conexión CDP a media sesión.');
  ws.onerror = () => abortarPendientes('Error en la conexión CDP con el navegador.');
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? rej(new Error(`CDP: ${m.error.message}`)) : res(m.result);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const myId = ++id;
    pending.set(myId, { res, rej });
    ws.send(JSON.stringify({ id: myId, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  return { send, close: () => ws.close() };
}

/** Lee la contraseña de disco. Nunca se acepta por flag ni por variable de entorno. */
export function readPassword(file) {
  let raw;
  try { raw = readFileSync(file, 'utf-8'); }
  catch (err) {
    throw new Error(err && err.code === 'ENOENT'
      ? `No hay contraseña en ${file}. Créala en un terminal aparte, sin que pase por el historial:\n` +
        `  read -rs -p "Contraseña de Skool: " P && printf '%s' "$P" > ${file} && chmod 600 ${file} && unset P`
      : `No pude leer ${file}: ${err.message}`);
  }
  const pw = raw.replace(/\r?\n$/, '');
  if (!pw) throw new Error(`${file} está vacío.`);
  return pw;
}

const FILL = (email, password) => `(() => {
  const set = (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const e = document.querySelector('#email'), p = document.querySelector('#password');
  if (!e || !p) return 'sin-formulario';
  set(e, ${JSON.stringify(email)}); set(p, ${JSON.stringify(password)});
  return 'relleno';
})()`;

const SUBMIT = `(() => {
  const b = [...document.querySelectorAll('button[type=submit]')].find((x) => /log ?in/i.test(x.innerText));
  if (!b) return 'sin-boton';
  if (b.disabled) return 'boton-deshabilitado';
  b.click();
  return 'enviado';
})()`;

// El formulario del código de verificación no siempre aparece; se detecta por el input.
// El error se busca SOLO en elementos de error, no en la página entera: la propia pantalla del
// código dice cosas como «Didn't get a code? … try again later», y un regex sobre todo el innerText
// abortaba logins buenos. Además el texto se acota a 200 caracteres para no arrastrar media página.
const STATE = `(() => {
  const code = document.querySelector('input[id*="code" i], input[name*="code" i], input[autocomplete="one-time-code"]');
  const cajas = [...document.querySelectorAll('[role="alert"], [class*="error" i], [class*="Error"], [id*="error" i], [aria-invalid="true"] ~ *')];
  let err = null;
  for (const c of cajas) {
    const t = (c.innerText || '').trim();
    if (t && /incorrect|invalid|no account|too many|locked|wrong|failed/i.test(t)) { err = t.slice(0, 200); break; }
  }
  return JSON.stringify({ path: location.pathname, code: !!code, err });
})()`;

const FILL_CODE = (code) => `(() => {
  const set = (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const el = document.querySelector('input[id*="code" i], input[name*="code" i], input[autocomplete="one-time-code"]');
  if (!el) return 'sin-campo';
  set(el, ${JSON.stringify(code)});
  const b = [...document.querySelectorAll('button')].find((x) => !x.disabled && /verify|confirm|continue|log ?in|entrar/i.test(x.innerText));
  if (b) b.click();
  return 'codigo-enviado';
})()`;

/**
 * Conduce el login. Basta con que el navegador esté abierto en cualquier página de skool.com:
 * esta función borra la cookie de sesión y navega ella misma al formulario.
 *
 * @param {object} o
 * @param {string} o.cdpUrl        salida de `agent-browser get cdp-url`
 * @param {string} o.email
 * @param {string} o.password
 * @param {string} [o.codeCommand] comando de shell cuyo STDOUT es el código de verificación (opcional)
 * @param {number} [o.timeoutMs]   tope total de espera (def 120 s)
 * @param {function} [o.log]
 * @returns {Promise<{ok: boolean, path: string, usedCode: boolean}>}
 */
export async function autoLogin({ cdpUrl, email, password, codeCommand, timeoutMs = 120000, log = () => {} }) {
  const cdp = await connectCDP(cdpUrl);
  try {
    const { targetInfos } = await cdp.send('Target.getTargets');
    const page = targetInfos.find((t) => t.type === 'page' && String(t.url).includes('skool.com'));
    if (!page) throw new Error('No hay ninguna pestaña de skool.com abierta.');
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    await cdp.send('Network.enable', {}, sessionId);
    await cdp.send('Page.enable', {}, sessionId);

    // Borrar SOLO `auth_token`, nunca el tarro entero.
    //
    // Hay que borrarlo porque un perfil con sesión redirige /login al feed y entonces no hay
    // formulario que rellenar — y `--auto` se ejecuta justo cuando la sesión vieja aún vive.
    // Pero borrar TODAS las cookies tira también el `aws-waf-token`, el `client_id` y la telemetría
    // de visitas anteriores, o sea que cada renovación se presentaría como un dispositivo recién
    // nacido conducido por CDP: es lo que dispara el código de verificación y lo que sube la
    // puntuación de riesgo del antifraude. Conservar el resto del tarro mantiene la reputación del
    // dispositivo intacta y solo invalida la sesión, que es lo único que estorba.
    for (const domain of ['.skool.com', 'www.skool.com', 'skool.com']) {
      try { await cdp.send('Network.deleteCookies', { name: 'auth_token', domain }, sessionId); } catch { /* puede no existir en ese dominio */ }
    }
    await cdp.send('Page.navigate', { url: 'https://www.skool.com/login' }, sessionId);

    const ev = async (expr) => {
      const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) {
        throw new Error(`JS en la página: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      }
      return r.result.value;
    };

    // El formulario es React y monta cuando le parece: se espera a que exista en vez de suponerlo.
    const esperar = async (expr, ok, queEs, intentos = 20) => {
      let ultimo;
      for (let i = 0; i < intentos; i++) {
        ultimo = await ev(expr);
        if (ok(ultimo)) return ultimo;
        await sleep(500);
      }
      throw new Error(`${queEs} (último estado: ${ultimo}).`);
    };
    await esperar(`(() => !!document.querySelector('#email') && !!document.querySelector('#password'))()`,
      (v) => v === true, 'El formulario de login no apareció');

    const filled = await ev(FILL(email, password));
    if (filled !== 'relleno') throw new Error(`No encontré el formulario de login (${filled}).`);
    // El botón se habilita cuando React valida; se espera a que lo haga, no un sleep a ojo.
    const sent = await esperar(SUBMIT, (v) => v === 'enviado', 'El botón de login no llegó a habilitarse', 20);
    if (sent !== 'enviado') throw new Error(`No pude enviar el formulario (${sent}).`);
    log('formulario enviado');

    let usedCode = false;
    const deadline = Date.now() + timeoutMs;
    let fallosSeguidos = 0;
    while (Date.now() < deadline) {
      await sleep(1500);
      let crudo;
      try {
        crudo = await ev(STATE);
      } catch (e) {
        // Al completarse el login hay navegación, y eso destruye el contexto de ejecución: un
        // `Runtime.evaluate` que caiga justo ahí falla aunque el login haya ido BIEN. Se reintenta.
        if (++fallosSeguidos >= 8) throw new Error(`La página dejó de responder al CDP: ${e.message}`);
        continue;
      }
      fallosSeguidos = 0;
      const st = JSON.parse(crudo);
      if (st.path && !/^\/login/.test(st.path)) return { ok: true, path: st.path, usedCode };

      if (st.code && !usedCode) {
        if (!codeCommand) {
          throw new Error('Skool pide un código de verificación por email y no hay `SKOOL_CODE_COMMAND` configurado.');
        }
        log('Skool pide código de verificación; buscándolo…');
        let code = '';
        for (let i = 0; i < 10 && !code; i++) {          // el correo tarda unos segundos en llegar
          await sleep(6000);
          try { code = execFileSync('bash', ['-lc', codeCommand], { encoding: 'utf-8' }).trim(); } catch { code = ''; }
        }
        if (!/^\d{4,8}$/.test(code)) throw new Error('No conseguí un código de verificación válido del correo.');
        await ev(FILL_CODE(code));
        usedCode = true;
        log('código introducido');
        continue;
      }

      if (st.err) throw new Error(`Skool rechazó el login: «${st.err}». No reintento: insistir bloquea la cuenta.`);
    }
    throw new Error(`El login no se completó en ${Math.round(timeoutMs / 1000)} s.`);
  } finally {
    cdp.close();
  }
}
