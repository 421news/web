/**
 * Mis lecturas — hasta dónde leyó cada miembro y qué ya leyó (webhook v2.16.0).
 *
 * Base: Render Postgres `lecturas-421` (basic-256mb, 1 GB, autoscaling de disco
 * APAGADO a propósito: si se llena, esto deja de guardar, pero no aparece un cobro
 * nuevo). Conexión por la URL interna (env LECTURAS_DB_URL): el tráfico entre el
 * servicio y la base no cuenta como ancho de banda.
 *
 * Toda la persistencia vive en el objeto `store` de abajo. Si hay que migrar a
 * Cloudflare D1 (ver CLAUDE.md), se reemplaza ese objeto y nada más.
 *
 * Qué se guarda: UNA fila por (miembro, nota). El miembro va como sha256 del mail
 * — la base no tiene ningún mail —, y la nota por su id de Ghost. Nada de eventos
 * sueltos: cada lectura actualiza la misma fila.
 *   pct = máximo leído (0-100): define "leída" (>= 90)
 *   pos = última posición (0-100): de ahí se retoma
 *
 * Endpoints (todos exigen el token de member de Ghost, verificado con su JWKS):
 *   GET    /api/lecturas/mapa        → todo el historial en formato compacto
 *   GET    /api/lecturas/lista       → con título, imagen y URL (Content API, cacheado)
 *   POST   /api/lecturas/progreso    → { id, slug, pct, pos }
 *   DELETE /api/lecturas/:id         → saca una nota del historial
 *   DELETE /api/lecturas             → borra todo el historial del miembro
 *
 * Apagar: env LECTURAS=off (los endpoints devuelven 503 y el theme no muestra nada).
 */
const crypto = require('crypto');
const express = require('express');

const ORIGIN = 'https://www.421.news';
const CONTENT_KEY = '420da6f85b5cc903b347de9e33';
const CONTENT_API = 'https://421bn.ghost.io/ghost/api/content';
const LEIDA = 90;
const MAX_FILAS = 2000;            // por miembro: tope contra un cliente loco
const ESCRITURAS_POR_MIN = 30;     // por miembro
const DISCO_BYTES = 1024 ** 3;     // 1 GB contratado
const AVISO_DISCO = 0.7;

let deps = null;                   // { verifyMemberToken, emailFromClaims }
let pool = null;
let listo = false;
let ultimoError = null;
let tamano = null;
// Contadores de POST /progreso por resultado: sin esto un 401 o un 400 son
// mudos (el theme no muestra errores) y el historial queda vacío sin explicación.
const guardados = { ok: 0, sinSesion: 0, invalido: 0, limite: 0, lleno: 0, error: 0, ultimoRechazo: null };

const apagado = () => String(process.env.LECTURAS || '').toLowerCase() === 'off';

// ---------------------------------------------------------------------------
// Capa de datos. Lo único que habría que reescribir para mudarse de Postgres.
// ---------------------------------------------------------------------------
const store = {
  async init() {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: process.env.LECTURAS_DB_URL,
      max: 5,                      // el plan admite 100 conexiones; 5 sobran
      idleTimeoutMillis: 30000,
    });
    pool.on('error', e => { ultimoError = e.message; console.error(`[lecturas] pool: ${e.message}`); });
    await pool.query(`
      CREATE TABLE IF NOT EXISTS lecturas (
        miembro    char(64)    NOT NULL,
        post_id    varchar(24) NOT NULL,
        slug       varchar(200) NOT NULL,
        pct        smallint    NOT NULL,
        pos        smallint    NOT NULL,
        creado     timestamptz NOT NULL DEFAULT now(),
        actualizado timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (miembro, post_id)
      )`);
    await pool.query('CREATE INDEX IF NOT EXISTS lecturas_miembro_fecha ON lecturas (miembro, actualizado DESC)');
  },
  async guardar(m, id, slug, pct, pos) {
    // pct nunca baja (es el máximo); pos sí se pisa (es donde dejó).
    await pool.query(`
      INSERT INTO lecturas (miembro, post_id, slug, pct, pos) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (miembro, post_id) DO UPDATE
        SET pct = GREATEST(lecturas.pct, EXCLUDED.pct), pos = EXCLUDED.pos,
            slug = EXCLUDED.slug, actualizado = now()`, [m, id, slug, pct, pos]);
  },
  async cuantas(m) {
    const r = await pool.query('SELECT count(*)::int AS n FROM lecturas WHERE miembro = $1', [m]);
    return r.rows[0].n;
  },
  async todas(m) {
    const r = await pool.query(
      `SELECT post_id, slug, pct, pos, extract(epoch FROM actualizado)::bigint AS ts
         FROM lecturas WHERE miembro = $1 ORDER BY actualizado DESC LIMIT $2`, [m, MAX_FILAS]);
    return r.rows;
  },
  async borrar(m, id) { await pool.query('DELETE FROM lecturas WHERE miembro = $1 AND post_id = $2', [m, id]); },
  async borrarTodo(m) { await pool.query('DELETE FROM lecturas WHERE miembro = $1', [m]); },
  // Limpieza: notas apenas abiertas (< 10%) que nadie retomó en 6 meses.
  async podar() {
    const r = await pool.query(`DELETE FROM lecturas WHERE pct < 10 AND actualizado < now() - interval '6 months'`);
    return r.rowCount;
  },
  async tamano() {
    const r = await pool.query('SELECT pg_database_size(current_database())::bigint AS b, (SELECT count(*) FROM lecturas)::int AS filas');
    return { bytes: Number(r.rows[0].b), filas: r.rows[0].filas };
  },
};

// ---------------------------------------------------------------------------

function cors(res) {
  res.set('Access-Control-Allow-Origin', ORIGIN);
  res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE');
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.set('Access-Control-Max-Age', '86400');
  res.set('Vary', 'Origin');
}

function preflight(req, res) { cors(res); res.status(204).end(); }

async function miembro(req) {
  const claims = await deps.verifyMemberToken(req);
  if (!claims) return null;
  const email = await deps.emailFromClaims(claims);
  if (!email) return null;
  return crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
}

// Envoltorio común: CORS, interruptor, base lista y miembro verificado.
function ruta(fn) {
  return async (req, res) => {
    cors(res);
    res.set('Cache-Control', 'no-store');
    if (apagado() || !listo) return res.status(503).json({ error: 'no disponible' });
    let m;
    try { m = await miembro(req); } catch (e) { m = null; }
    if (!m) {
      if (req.path.endsWith('/progreso')) {
        guardados.sinSesion++;
        const a = req.get('authorization') || '';
        guardados.ultimoRechazo = `${new Date().toISOString()} sin sesión (${a ? 'token no verifica' : 'sin token'}; content-type ${req.get('content-type') || '-'})`;
      }
      return res.status(401).json({ error: 'sin sesión' });
    }
    try { await fn(req, res, m); }
    catch (e) {
      ultimoError = e.message;
      if (req.path.endsWith('/progreso')) guardados.error++;
      console.error(`[lecturas] ${req.method} ${req.path}: ${e.message}`);
      if (!res.headersSent) res.status(500).json({ error: 'error' });
    }
  };
}

// Rate limit por miembro, en memoria. Alcanza: es para frenar a un cliente roto,
// no a un atacante (sin sesión válida no se llega hasta acá).
const ventanas = new Map();
function permitido(m) {
  const ahora = Date.now();
  const v = ventanas.get(m);
  if (!v || ahora - v.desde > 60000) { ventanas.set(m, { desde: ahora, n: 1 }); return true; }
  v.n++;
  return v.n <= ESCRITURAS_POR_MIN;
}
setInterval(() => {
  const limite = Date.now() - 120000;
  for (const [k, v] of ventanas) if (v.desde < limite) ventanas.delete(k);
}, 300000).unref();

const ID_RE = /^[0-9a-f]{24}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,199}$/;
const entero = v => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));

const progreso = ruta(async (req, res, m) => {
  const b = req.body || {};
  const id = String(b.id || ''), slug = String(b.slug || '').toLowerCase();
  if (!ID_RE.test(id) || !SLUG_RE.test(slug)) {
    guardados.invalido++;
    guardados.ultimoRechazo = `${new Date().toISOString()} inválido (id ${id.slice(0, 30)}, slug ${slug.slice(0, 60)})`;
    return res.status(400).json({ error: 'datos inválidos' });
  }
  if (!permitido(m)) { guardados.limite++; return res.status(429).json({ error: 'demasiadas escrituras' }); }
  if (await store.cuantas(m) >= MAX_FILAS) {
    // Si ya llegó al tope, sólo se actualizan las que existen.
    const existe = (await store.todas(m)).some(r => r.post_id === id);
    if (!existe) { guardados.lleno++; return res.status(409).json({ error: 'historial lleno' }); }
  }
  await store.guardar(m, id, slug, entero(b.pct), entero(b.pos));
  guardados.ok++;
  res.json({ ok: true });
});

// Formato compacto: [slug, pct, pos, ts, id]. Es lo que usan las cards, la barra
// de ruta y el aviso de retomar, así que se pide una vez y el theme lo cachea.
const mapa = ruta(async (req, res, m) => {
  const filas = await store.todas(m);
  res.json({ leida: LEIDA, items: filas.map(r => [r.slug, r.pct, r.pos, Number(r.ts), r.post_id]) });
});

// Títulos, imágenes y URLs salen de la Content API, no del cliente: así nadie
// puede meter texto propio en su historial, y un título corregido se ve corregido.
const meta = new Map();          // post_id -> { t, url, img, rt, ts }
const META_TTL = 6 * 3600 * 1000;
async function metadatos(ids) {
  const faltan = ids.filter(id => { const c = meta.get(id); return !c || Date.now() - c.ts > META_TTL; });
  for (let i = 0; i < faltan.length; i += 50) {
    const lote = faltan.slice(i, i + 50);
    const url = `${CONTENT_API}/posts/?key=${CONTENT_KEY}&limit=50&fields=id,title,url,feature_image,reading_time,slug` +
      `&filter=${encodeURIComponent(`id:[${lote.join(',')}]`)}`;
    try {
      const r = await fetch(url);
      const j = await r.json();
      for (const p of (j.posts || [])) {
        meta.set(p.id, { t: p.title, url: p.url, img: p.feature_image || '', rt: p.reading_time || 0, ts: Date.now() });
      }
      // Las que no volvieron (borradas o despublicadas) se marcan para no pedirlas de nuevo.
      for (const id of lote) if (!meta.has(id) || Date.now() - meta.get(id).ts > META_TTL) meta.set(id, { gone: true, ts: Date.now() });
    } catch (e) { console.error(`[lecturas] metadatos: ${e.message}`); }
  }
  if (meta.size > 20000) meta.clear();
  return ids.map(id => meta.get(id)).map((x, i) => ({ id: ids[i], ...(x || {}) }));
}

const lista = ruta(async (req, res, m) => {
  const filas = await store.todas(m);
  const estado = req.query.estado === 'leidas' ? 'leidas' : req.query.estado === 'todas' ? 'todas' : 'curso';
  const elegidas = filas.filter(r => estado === 'todas' || (estado === 'leidas' ? r.pct >= LEIDA : r.pct < LEIDA));
  const pagina = Math.max(0, parseInt(req.query.pagina, 10) || 0);
  const tam = Math.min(50, Math.max(1, parseInt(req.query.n, 10) || 20));
  const corte = elegidas.slice(pagina * tam, pagina * tam + tam);
  const md = await metadatos(corte.map(r => r.post_id));
  const items = corte.map((r, i) => ({
    id: r.post_id, slug: r.slug, pct: r.pct, pos: r.pos, ts: Number(r.ts),
    t: md[i].t, url: md[i].url, img: md[i].img, rt: md[i].rt, gone: !!md[i].gone,
  })).filter(x => !x.gone);
  const leidas = filas.filter(r => r.pct >= LEIDA).length;
  res.json({
    estado, pagina, total: elegidas.length, items,
    resumen: { leidas, curso: filas.length - leidas },
  });
});

const borrar = ruta(async (req, res, m) => {
  const id = String(req.params.id || '');
  if (!ID_RE.test(id)) return res.status(400).json({ error: 'id inválido' });
  await store.borrar(m, id);
  res.json({ ok: true });
});

const borrarTodo = ruta(async (req, res, m) => {
  await store.borrarTodo(m);
  res.json({ ok: true });
});

async function mantenimiento() {
  if (!listo) return;
  try {
    const n = await store.podar();
    tamano = await store.tamano();
    const uso = tamano.bytes / DISCO_BYTES;
    const msg = `[lecturas] ${tamano.filas} filas, ${(tamano.bytes / 1048576).toFixed(1)} MB (${Math.round(uso * 100)}% del disco)${n ? `, ${n} podadas` : ''}`;
    if (uso >= AVISO_DISCO) console.error(`${msg} ⚠️ pasó el ${AVISO_DISCO * 100}%: ampliar disco o podar`);
    else console.log(msg);
  } catch (e) { ultimoError = e.message; console.error(`[lecturas] mantenimiento: ${e.message}`); }
}

function init(d) {
  deps = d;
  if (apagado()) { console.log('[lecturas] apagado (LECTURAS=off)'); return; }
  if (!process.env.LECTURAS_DB_URL) { console.log('[lecturas] sin LECTURAS_DB_URL: deshabilitado'); return; }
  store.init()
    .then(() => { listo = true; console.log('[lecturas] base lista'); mantenimiento(); })
    .catch(e => { ultimoError = e.message; console.error(`[lecturas] init: ${e.message}`); });
  setInterval(mantenimiento, 24 * 3600 * 1000).unref();
}

// El theme manda el progreso como text/plain con el token adentro: así no hay
// preflight CORS y puede ir por sendBeacon al cerrar la pestaña (que no deja
// poner headers). Acá se lo pasa al header para que la verificación sea la misma.
function desdeTexto(req, res, next) {
  if (typeof req.body === 'string') {
    try {
      const b = JSON.parse(req.body);
      if (b && typeof b.token === 'string' && !req.get('authorization')) req.headers.authorization = 'Bearer ' + b.token;
      req.body = b || {};
    } catch (e) { req.body = {}; }
  }
  next();
}

function registrar(app) {
  app.options('/api/lecturas', preflight);
  app.options('/api/lecturas/*', preflight);
  app.get('/api/lecturas/mapa', mapa);
  app.get('/api/lecturas/lista', lista);
  app.post('/api/lecturas/progreso', express.text({ type: 'text/plain', limit: '4kb' }), desdeTexto, progreso);
  app.delete('/api/lecturas/:id', borrar);
  app.delete('/api/lecturas', borrarTodo);
}

function estado() {
  if (apagado()) return 'off';
  if (!process.env.LECTURAS_DB_URL) return 'sin base';
  return { listo, tamano, error: ultimoError, guardados };
}

module.exports = { init, registrar, estado, store };
