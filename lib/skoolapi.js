// skoolapi.js — cliente de la API interna api2.skool.com (lecturas rápidas + escrituras).
// Todos los literales de endpoint viven aquí (un solo sitio que actualizar si Skool cambia rutas).

import { skoolFetch, getJson } from './http.js';

const API_BASE = 'https://api2.skool.com';
const API_HEADERS = { Origin: 'https://www.skool.com', Referer: 'https://www.skool.com/' };

function url(path, params) {
  const u = new URL(path, API_BASE);
  if (params) for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, String(v));
  return u.toString();
}

/** GET api2 → JSON. */
export async function apiGet(path, params) {
  return getJson(url(path, params), API_HEADERS);
}

/** POST/PUT/DELETE api2 → JSON (o texto). */
export async function apiSend(path, method, body, params) {
  const { status, text } = await skoolFetch(url(path, params), {
    method,
    headers: API_HEADERS,
    body: body != null ? JSON.stringify(body) : null,
  });
  if (status < 200 || status >= 300) throw new Error(`${method} ${path} → ${status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { return text; }
}

// ─── Endpoints concretos ─────────────────────────────────────────────────

/** Metadata pública del grupo por slug (no requiere auth). Devuelve el objeto grupo. */
export async function getGroupBySlug(slug) {
  const data = await apiGet(`/groups/${encodeURIComponent(slug)}`);
  return data && (data.group || data);
}

/** Resuelve el group id (UUID) desde el slug. */
export async function resolveGroupId(slug) {
  const g = await getGroupBySlug(slug);
  const id = g && (g.id || g.group_id);
  if (!id) throw new Error(`No pude resolver el group id de "${slug}".`);
  return id;
}

/** Cursos del classroom (requiere auth). */
export async function getCourses(groupId) {
  const data = await apiGet(`/groups/${groupId}/courses`);
  return (data && data.courses) || data;
}

/** Comentarios de un post (api2 usa el param `group-id` con guion). Devuelve el post_tree. */
export async function getComments(groupId, postId) {
  const data = await apiGet(`/posts/${postId}/comments`, { 'group-id': groupId });
  return (data && data.post_tree) || data;
}

/** Categorías/labels del grupo (para resolver una categoría por nombre al postear). */
export async function getLabels(groupId) {
  const data = await apiGet(`/groups/${groupId}/labels`);
  return (data && data.labels) || data || [];
}

/** Crear post en el feed. metadata según API-DISCOVERY (confirmar set exacto en el spike). */
export async function createPost(groupId, { content, title, label } = {}) {
  const metadata = { action: 0, content };
  if (title) metadata.title = title;
  if (label) metadata.labels = label;
  return apiSend('/posts', 'POST', { post_type: 'generic', group_id: groupId, metadata }, {
    notify: 'false', follow: 'true',
  });
}

/** Comentar un post. */
export async function createComment(groupId, postId, content) {
  return apiSend('/comments', 'POST', { post_id: postId, group_id: groupId, metadata: { content } });
}
