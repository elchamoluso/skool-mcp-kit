// read.js — capa de capacidades de LECTURA. Fuente primaria: SSR _next/data (autenticado);
// api2 solo para búsqueda y metadata pública. Normaliza las formas reales de Skool a objetos limpios.

import { nextData } from './nextdata.js';
import { loadSession, tokenExpiry } from './session.js';
import { apiSend, resolveGroupId, getComments } from './skoolapi.js';
import { DEFAULT_COMMUNITY } from './session.js';

const slugOf = (community) => community || DEFAULT_COMMUNITY;

// ─── Normalizadores ──────────────────────────────────────────────────────

function parseLocation(raw) {
  if (!raw) return null;
  try { const l = JSON.parse(raw); return { type: l.location_type, info: l.location_info }; }
  catch { return { raw }; }
}

function normalizeEvent(ev, slug) {
  const m = ev.metadata || {};
  return {
    id: ev.id,
    occurrenceId: ev.occurrenceId,
    title: m.title || '',
    description: m.description || '',
    start: ev.startTime,
    end: ev.endTime,
    timezone: m.timezone || null,
    location: parseLocation(m.location),
    callId: m.callId || null,
    coverImage: m.coverImage || null,
    hasAccess: m.hasAccess === 1 || m.hasAccess === true,
    url: `https://www.skool.com/${slug}/calendar`,
  };
}

function normalizePost(node, slug) {
  const p = node.post || node;
  const m = p.metadata || {};
  const u = p.user || node.user || {};
  return {
    id: p.id,
    slug: p.name,
    title: m.title || '',
    content: m.content || '',
    author: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.name || null,
    comments: Number(m.comments || 0),
    upvotes: Number(m.upvotes || 0),
    pinned: !!m.pinned,
    label: p.labelId || m.labels || null,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    url: `https://www.skool.com/${slug}/${p.name}`,
  };
}

function normalizeComment(node) {
  const p = node.post || node;
  const m = p.metadata || {};
  const u = p.user || {};
  const first = u.firstName || u.first_name;
  const last = u.lastName || u.last_name;
  const out = {
    id: p.id,
    content: m.content || '',
    author: [first, last].filter(Boolean).join(' ') || u.name || null,
    upvotes: Number(m.upvotes || 0),
    createdAt: p.createdAt || p.created_at,
  };
  const kids = node.children || node.comments;
  if (Array.isArray(kids) && kids.length) out.replies = kids.map(normalizeComment);
  return out;
}

function parseSpData(raw) {
  if (!raw) return {};
  try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return {}; }
}

function normalizeMember(u, includeEmail) {
  const meta = u.metadata || {};
  const sp = parseSpData(meta.spData || meta.sp_data); // SSR camelCase | api2 snake_case
  const first = u.firstName || u.first_name;
  const last = u.lastName || u.last_name;
  const out = {
    id: u.id,
    name: u.name,
    displayName: [first, last].filter(Boolean).join(' ') || u.name,
    role: (u.member && u.member.role) || sp.role || null,
    level: sp.lv ?? null,
    points: sp.pts ?? null,
    online: meta.online === 1 || meta.online === true,
    bio: meta.bio || '',
    approvedAt: u.member && u.member.approvedAt,
  };
  if (includeEmail && u.email) out.email = u.email; // GDPR: solo bajo petición explícita
  return out;
}

// ─── Capacidades ─────────────────────────────────────────────────────────

export async function getStatus(community) {
  const slug = slugOf(community);
  const pp = await nextData(slug, { group: slug });
  const self = pp && pp.self;
  // La caducidad se lee del JWT, no de la red: sirve para avisar ANTES de que la sesión muera.
  let expiry = null;
  try { expiry = tokenExpiry(loadSession().cookies); } catch { /* sin sesión legible: ya falla arriba */ }
  const out = {
    authenticated: !!self,
    self: self ? { id: self.id, name: self.name, firstName: self.firstName } : null,
    community: slug,
  };
  if (expiry) {
    out.sesionCaduca = expiry.expiresAt.toISOString().slice(0, 10);
    out.diasRestantes = expiry.daysLeft;
    if (expiry.daysLeft <= 30) {
      out.aviso = `La sesión caduca en ${expiry.daysLeft} días. Renuévala con: node bin/skool-session.js login`;
    }
  }
  return out;
}

export async function getCommunityInfo(community) {
  const slug = slugOf(community);
  const pp = await nextData(`${slug}/about`, { group: slug });
  const g = pp.currentGroup || {};
  const m = g.metadata || {};
  let tabs = m.tabs;
  if (typeof tabs === 'string') { try { tabs = JSON.parse(tabs); } catch {} }
  let owner = m.owner;
  if (typeof owner === 'string') {
    try { const o = JSON.parse(owner); owner = { id: o.id, name: o.name, location: o.metadata && o.metadata.location }; } catch {}
  }
  return {
    slug: g.name || slug,
    displayName: m.displayName || null,
    description: m.description || '',
    owner,
    privacy: m.privacy,
    totalMembers: m.totalMembers,
    totalAdmins: m.totalAdmins,
    totalPosts: m.totalPosts,
    numCourses: m.numCourses,
    numModules: m.numModules,
    minPostLevel: m.minPostLevel,
    tabs: tabs ? Object.keys(tabs).filter((k) => tabs[k] && tabs[k].visible !== false) : undefined,
    links: m.links || null,
    groupId: g.id || null,
  };
}

/** Calendario. Por defecto solo próximos (start >= ahora), ascendente. from/to acotan (YYYY-MM-DD). */
export async function getCalendar(community, { from, to, next, limit = 20 } = {}) {
  const slug = slugOf(community);
  const pp = await nextData(`${slug}/calendar`, { group: slug });
  let events = (pp.events || []).map((e) => normalizeEvent(e, slug));
  events.sort((a, b) => new Date(a.start) - new Date(b.start));
  const now = Date.now();
  if (from || to) {
    const lo = from ? new Date(from + 'T00:00:00').getTime() : -Infinity;
    const hi = to ? new Date(to + 'T23:59:59').getTime() : Infinity;
    events = events.filter((e) => { const t = new Date(e.start).getTime(); return t >= lo && t <= hi; });
  } else {
    events = events.filter((e) => new Date(e.start).getTime() >= now - 60 * 60 * 1000); // próximos (margen 1h)
  }
  const n = next || limit;
  return {
    community: slug,
    timezone: pp.timezone || null,
    totalUpcoming: events.length,
    events: events.slice(0, n),
  };
}

export async function getEvent(community, eventId, occurrenceId) {
  const slug = slugOf(community);
  const pp = await nextData(`${slug}/calendar`, { group: slug });
  const raw = (pp.events || []).find(
    (e) => e.id === eventId && (!occurrenceId || String(e.occurrenceId) === String(occurrenceId))
  );
  if (!raw) throw new Error(`Evento ${eventId} no encontrado en el calendario de ${slug}.`);
  return normalizeEvent(raw, slug);
}

export async function getFeed(community, { limit = 20, page = 1, sort = 'newest-cm', label, pinnedOnly } = {}) {
  const slug = slugOf(community);
  if (!['newest-cm', 'newest'].includes(sort)) sort = 'newest-cm'; // Skool solo acepta estos dos
  const params = { group: slug, p: String(page), s: sort };
  if (label) params.c = label;
  const pp = await nextData(slug, params);
  let posts = (pp.postTrees || []).map((n) => normalizePost(n, slug));
  if (pinnedOnly) posts = posts.filter((p) => p.pinned);
  return { community: slug, page, total: pp.total, sort, posts: posts.slice(0, limit) };
}

export async function getPost(community, postSlug, { withComments = true } = {}) {
  const slug = slugOf(community);
  const pp = await nextData(`${slug}/${postSlug}`, { group: slug, p: postSlug });
  const tree = pp.postTree || (pp.postTrees && pp.postTrees[0]);
  if (!tree) throw new Error(`Post "${postSlug}" no encontrado en ${slug}.`);
  const post = normalizePost(tree, slug);
  if (withComments && post.comments > 0) {
    // Los comentarios no vienen en el SSR (children vacío): se piden a api2 /posts/{id}/comments.
    try {
      const groupId = (tree.post && tree.post.groupId) || (await resolveGroupId(slug));
      const commentTree = await getComments(groupId, post.id);
      const kids = (commentTree && commentTree.children) || [];
      post.commentThread = kids.map(normalizeComment);
    } catch (err) {
      post.commentThread = [];
      post.commentsError = err.message;
    }
  } else if (withComments) {
    post.commentThread = [];
  }
  return post;
}

export async function getMembers(community, { limit = 30, page = 1, includeEmail = false } = {}) {
  const slug = slugOf(community);
  const pp = await nextData(`${slug}/-/members`, { group: slug, p: String(page) });
  const users = (pp.users || []).slice(0, limit).map((u) => normalizeMember(u, includeEmail));
  return {
    community: slug,
    page,
    totalMembers: pp.totalMembers,
    totalPages: pp.totalPages,
    totalOnline: pp.totalOnlineMembers,
    members: users,
  };
}

export async function getClassroom(community, { courseId } = {}) {
  const slug = slugOf(community);
  const pp = await nextData(`${slug}/classroom`, { group: slug });
  const courses = (pp.allCourses || pp.courses || []).map((c) => ({
    id: c.id,
    slug: c.name,
    title: (c.metadata && c.metadata.title) || '',
    description: (c.metadata && c.metadata.desc) || '',
    numModules: c.metadata && c.metadata.numModules,
    hasAccess: c.metadata && (c.metadata.hasAccess === 1 || c.metadata.hasAccess === true),
    minLevel: c.metadata && c.metadata.minAccessLevel,
  }));
  if (courseId) {
    const course = courses.find((c) => c.id === courseId || c.slug === courseId);
    if (!course) throw new Error(`Curso "${courseId}" no encontrado (usa id o slug de skool_classroom sin course_id).`);
    // v1: resumen del curso. El árbol de lecciones se carga cliente-side y no está expuesto aquí;
    // para el contenido de las lecciones, ver el espejo local de AILINK o la UI del classroom.
    return { community: slug, course, note: 'Resumen del curso (v1). Contenido de lecciones: espejo local AILINK / UI de Skool.' };
  }
  return { community: slug, courses };
}

/** Búsqueda de miembros vía api2 (confirmado member-permitido). */
export async function searchMembers(community, query, limit = 20) {
  const slug = slugOf(community);
  const gid = await resolveGroupId(slug);
  const data = await apiSend('/search/users', 'POST', { group_id: gid, query, limit });
  const users = (data && data.users) || [];
  return { community: slug, query, results: users.map((u) => normalizeMember(u, false)) };
}
