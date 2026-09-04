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
// Requiere `WebSocket` global (Node ≥ 21); el resto del kit sigue funcionando en Node ≥ 18.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Cliente CDP mínimo sobre el WebSocket que expone `agent-browser get cdp-url`. */
async function connectCDP(url) {
  if (typeof WebSocket === 'undefined') {
    throw new Error('Este Node no trae WebSocket global (hace falta Node ≥ 21 para `login --auto`).');
  }
  const ws = new WebSocket(url);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error(`No pude conectar al CDP del navegador (${url}).`));
  });
  let id = 0;
  const pending = new Map();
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
const STATE = `(() => {
  const code = document.querySelector('input[id*="code" i], input[name*="code" i], input[autocomplete="one-time-code"]');
  const txt = (document.body.innerText || '').slice(0, 4000);
  const err = (txt.match(/incorrect|invalid|no account|too many|try again later|locked/i) || [])[0] || null;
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
 * Conduce el login. El navegador ya tiene que estar abierto en https://www.skool.com/login.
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

    const ev = async (expr) => {
      const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) {
        throw new Error(`JS en la página: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      }
      return r.result.value;
    };

    const filled = await ev(FILL(email, password));
    if (filled !== 'relleno') throw new Error(`No encontré el formulario de login (${filled}).`);
    await sleep(300);                                   // el botón se habilita con la validación de React
    const sent = await ev(SUBMIT);
    if (sent !== 'enviado') throw new Error(`No pude enviar el formulario (${sent}).`);
    log('formulario enviado');

    let usedCode = false;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await sleep(1500);
      const st = JSON.parse(await ev(STATE));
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
