#!/usr/bin/env node
/**
 * skool-mcp-server.js — servidor MCP (stdio) para operar y analizar una comunidad de Skool.
 *
 *   Claude (MCP stdio) → skool-mcp-server.js → [SSR _next/data | api2.skool.com] → Skool
 *
 * Auth = cookies de la sesión del usuario (~/.skool-mcp/session.json; sembrar con bin/skool-session.js).
 * Cero dependencias npm (solo builtins de Node + fetch global; Node ≥18). Molde: nt-mcp-server.js.
 *
 * Lectura read-heavy; solo 2 tools de ESCRITURA, ambas con gate duro `confirm:true`.
 */

import { createInterface } from 'node:readline';
import * as R from './lib/read.js';
import * as W from './lib/write.js';
import { AuthError, WafError } from './lib/http.js';
import { DEFAULT_COMMUNITY } from './lib/session.js';

const SERVER_NAME = 'skool-mcp-server';
const SERVER_VERSION = '0.1.0';
const MCP_PROTOCOL_VERSION = '2024-11-05';

const communityProp = { type: 'string', description: `Slug de la comunidad (por defecto ${DEFAULT_COMMUNITY}).` };

// ─── Definición de tools ─────────────────────────────────────────────────
const TOOLS = [
  { name: 'skool_status',
    description: 'Verifica que la sesión de Skool es válida y devuelve tu identidad y la comunidad activa.',
    inputSchema: { type: 'object', properties: { community: communityProp } } },
  { name: 'skool_community_info',
    description: 'Info de la comunidad: nombre, descripción, dueño, totales (miembros/posts/cursos), pestañas y enlaces.',
    inputSchema: { type: 'object', properties: { community: communityProp } } },
  { name: 'skool_calendar',
    description: 'CALENDARIO de eventos/reuniones. Por defecto SOLO las próximas (desde ahora), ordenadas. Usa from/to (YYYY-MM-DD) para un rango, o next/limit para acotar.',
    inputSchema: { type: 'object', properties: {
      from: { type: 'string', description: 'Fecha desde YYYY-MM-DD (opcional).' },
      to: { type: 'string', description: 'Fecha hasta YYYY-MM-DD (opcional).' },
      next: { type: 'number', description: 'Cuántas próximas reuniones devolver.' },
      limit: { type: 'number', description: 'Máximo de eventos (def 20).', default: 20 },
      community: communityProp } } },
  { name: 'skool_event',
    description: 'Detalle de un evento del calendario por su id (y occurrence_id si es recurrente).',
    inputSchema: { type: 'object', properties: {
      event_id: { type: 'string', description: 'ID del evento.' },
      occurrence_id: { type: 'string', description: 'ID de la ocurrencia (recurrentes).' },
      community: communityProp }, required: ['event_id'] } },
  { name: 'skool_feed',
    description: 'Feed de posts de la comunidad. Paginación (page) y orden (newest-cm|newest|top); filtra por categoría (label) o solo fijados (pinned_only).',
    inputSchema: { type: 'object', properties: {
      limit: { type: 'number', default: 20 }, page: { type: 'number', default: 1 },
      sort: { type: 'string', enum: ['newest-cm', 'newest'], default: 'newest-cm',
        description: 'newest-cm = actividad reciente; newest = creación.' },
      label: { type: 'string', description: 'UUID de categoría.' },
      pinned_only: { type: 'boolean' }, community: communityProp } } },
  { name: 'skool_post',
    description: 'Un post concreto por su slug (campo `slug` del feed), con su hilo de comentarios.',
    inputSchema: { type: 'object', properties: {
      post_slug: { type: 'string', description: 'Slug del post.' },
      with_comments: { type: 'boolean', default: true }, community: communityProp },
      required: ['post_slug'] } },
  { name: 'skool_members',
    description: 'Directorio de miembros (paginado). El email se OMITE salvo include_email:true (privacidad/GDPR).',
    inputSchema: { type: 'object', properties: {
      limit: { type: 'number', default: 30 }, page: { type: 'number', default: 1 },
      include_email: { type: 'boolean', default: false, description: 'Incluir email (dato personal).' },
      community: communityProp } } },
  { name: 'skool_classroom',
    description: 'Classroom: lista de cursos, o las lecciones de un curso concreto (course_id = slug del curso).',
    inputSchema: { type: 'object', properties: {
      course_id: { type: 'string', description: 'Slug del curso (opcional).' }, community: communityProp } } },
  { name: 'skool_search',
    description: 'Busca miembros de la comunidad por nombre.',
    inputSchema: { type: 'object', properties: {
      query: { type: 'string' }, limit: { type: 'number', default: 20 }, community: communityProp },
      required: ['query'] } },

  // ── ESCRITURA (gated) ──
  { name: 'skool_create_post',
    description: 'Publica un post en el feed EN TU NOMBRE. ⚠️ Requiere confirm:true; muestra ANTES al usuario el destino y el texto exacto y espera su OK.',
    inputSchema: { type: 'object', properties: {
      content: { type: 'string', description: 'Cuerpo del post (texto plano).' },
      title: { type: 'string', description: 'Título (opcional).' },
      label: { type: 'string', description: 'Categoría por nombre o UUID (opcional).' },
      confirm: { type: 'boolean', description: 'Debe ser true; el usuario ya aprobó ESTE texto y destino.' },
      community: communityProp }, required: ['content', 'confirm'] } },
  { name: 'skool_create_comment',
    description: 'Comenta un post EN TU NOMBRE. ⚠️ Requiere confirm:true; muestra ANTES al usuario el post y el texto exacto y espera su OK.',
    inputSchema: { type: 'object', properties: {
      post_slug: { type: 'string', description: 'Slug del post a comentar.' },
      post_id: { type: 'string', description: 'ID del post (alternativa al slug).' },
      content: { type: 'string', description: 'Texto del comentario.' },
      confirm: { type: 'boolean', description: 'Debe ser true; el usuario ya aprobó ESTE texto y destino.' },
      community: communityProp }, required: ['content', 'confirm'] } },
];

// ─── Dispatch ────────────────────────────────────────────────────────────
function requireConfirm(args) {
  if (args.confirm !== true) {
    throw new Error(
      'ESCRITURA bloqueada: falta confirm:true. Muestra al usuario el destino y el texto EXACTO, ' +
      'espera su "sí" para esta acción concreta, y reintenta con confirm:true. Nunca asumas consentimiento previo.'
    );
  }
}

async function handleToolCall(name, a) {
  switch (name) {
    case 'skool_status':          return R.getStatus(a.community);
    case 'skool_community_info':  return R.getCommunityInfo(a.community);
    case 'skool_calendar':        return R.getCalendar(a.community, { from: a.from, to: a.to, next: a.next, limit: a.limit });
    case 'skool_event':           return R.getEvent(a.community, a.event_id, a.occurrence_id);
    case 'skool_feed':            return R.getFeed(a.community, { limit: a.limit, page: a.page, sort: a.sort, label: a.label, pinnedOnly: a.pinned_only });
    case 'skool_post':            return R.getPost(a.community, a.post_slug, { withComments: a.with_comments !== false });
    case 'skool_members':         return R.getMembers(a.community, { limit: a.limit, page: a.page, includeEmail: a.include_email === true });
    case 'skool_classroom':       return R.getClassroom(a.community, { courseId: a.course_id });
    case 'skool_search':          return R.searchMembers(a.community, a.query, a.limit);
    case 'skool_create_post':     requireConfirm(a); return W.createPost(a.community, { content: a.content, title: a.title, label: a.label });
    case 'skool_create_comment':  requireConfirm(a); return W.createComment(a.community, { postSlug: a.post_slug, postId: a.post_id, content: a.content });
    default: throw new Error(`Tool desconocida: ${name}`);
  }
}

// ─── Protocolo MCP (stdio JSON-RPC) ──────────────────────────────────────
const rl = createInterface({ input: process.stdin });
function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
const sendResult = (id, result) => send({ jsonrpc: '2.0', id, result });
const sendError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

rl.on('line', async (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  try {
    switch (method) {
      case 'initialize':
        sendResult(id, { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: { tools: {} },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION } });
        break;
      case 'notifications/initialized':
        break;
      case 'tools/list':
        sendResult(id, { tools: TOOLS });
        break;
      case 'tools/call': {
        const { name, arguments: args } = params;
        try {
          const result = await handleToolCall(name, args || {});
          sendResult(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
        } catch (err) {
          // Errores de sesión/WAF → contenido con guía de recuperación (no error de protocolo).
          const hint = (err instanceof AuthError || err instanceof WafError)
            ? `\n\n→ Re-autentica: node ${new URL('bin/skool-session.js', import.meta.url).pathname} login`
            : '';
          sendResult(id, { isError: true, content: [{ type: 'text', text: `Error: ${err.message}${hint}` }] });
        }
        break;
      }
      default:
        sendError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    sendError(id, -32603, err.message);
  }
});

console.error(`[skool-mcp] Server iniciado — comunidad por defecto: ${DEFAULT_COMMUNITY}`);
