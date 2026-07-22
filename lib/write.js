// write.js — capa de ESCRITURA (gated). Resuelve group_id y label automáticamente para no pedir UUIDs.
// El gate de confirmación (confirm:true) lo aplica el server ANTES de llamar aquí.

import * as api from './skoolapi.js';
import { getPost } from './read.js';
import { DEFAULT_COMMUNITY } from './session.js';

const slugOf = (c) => c || DEFAULT_COMMUNITY;

/** Resuelve un label por nombre (o devuelve el UUID tal cual si ya lo es). */
async function resolveLabel(groupId, label) {
  if (!label) return undefined;
  if (/^[0-9a-f]{32}$/i.test(label)) return label; // ya es un UUID
  const labels = await api.getLabels(groupId);
  const hit = (labels || []).find(
    (l) => (l.name || (l.metadata && l.metadata.name) || '').toLowerCase() === label.toLowerCase()
  );
  if (!hit) throw new Error(`Categoría "${label}" no existe en la comunidad.`);
  return hit.id;
}

/** Publica un post en el feed. */
export async function createPost(community, { content, title, label } = {}) {
  if (!content || !content.trim()) throw new Error('El post necesita contenido.');
  const groupId = await api.resolveGroupId(slugOf(community));
  const labelId = await resolveLabel(groupId, label);
  const res = await api.createPost(groupId, { content, title, label: labelId });
  return { ok: true, community: slugOf(community), post: res };
}

/** Comenta un post (por slug o id). */
export async function createComment(community, { postSlug, postId, content } = {}) {
  if (!content || !content.trim()) throw new Error('El comentario necesita contenido.');
  const slug = slugOf(community);
  const groupId = await api.resolveGroupId(slug);
  let pid = postId;
  if (!pid) {
    if (!postSlug) throw new Error('Indica post_slug o post_id.');
    const post = await getPost(slug, postSlug, { withComments: false });
    pid = post.id;
  }
  const res = await api.createComment(groupId, pid, content);
  return { ok: true, community: slug, postId: pid, comment: res };
}

/** Borra un post/comentario (para limpiar el post de prueba). */
export async function deletePost(postId) {
  return api.apiSend(`/posts/${postId}`, 'DELETE');
}
