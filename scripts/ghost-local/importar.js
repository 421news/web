/**
 * Carga el contenido ACTUAL de 421 en un Ghost local, para probar el theme antes de subirlo.
 *
 * Lee de producción sólo por la Content API (pública, de sólo lectura: no puede escribir en el
 * sitio) y escribe en el Ghost local con el importador de Ghost (POST /db/), logueado como dueño.
 * NO usa la clave de admin de producción en ningún momento.
 *
 * Uso:  node scripts/ghost-local/importar.js
 *   env LOCAL_URL (default http://localhost:2368) y el acceso del dueño en ~/ghost-421-local/.acceso-local
 *   --solo-preparar  arma el JSON de importación y no lo sube
 *   Sube en tandas de 150: todo junto supera la memoria de Ghost al convertir el HTML (pasó con ~1.750 notas).
 *   Correr Ghost con --max-old-space-size=12288 igual ayuda.
 *
 * Qué trae: posts y páginas publicados (HTML, tags, autores, metas, codeinjection con hreflang),
 * todos los tags (también los internos #…) y los autores. Las imágenes quedan apuntando a
 * producción (se ven igual). Los miembros no se copian: se crean de prueba aparte.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROD = 'https://421bn.ghost.io/ghost/api/content';
const CONTENT_KEY = '420da6f85b5cc903b347de9e33';
const LOCAL = process.env.LOCAL_URL || 'http://localhost:2368';
const ACCESO = path.join(os.homedir(), 'ghost-421-local', '.acceso-local');
const SALIDA = path.join(os.homedir(), 'ghost-421-local', 'importacion-421.json');

if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(LOCAL)) {
  console.error(`LOCAL_URL tiene que ser localhost (es ${LOCAL}): este script nunca escribe en producción.`);
  process.exit(1);
}

async function todo(recurso, extra) {
  const out = [];
  for (let page = 1; ; page++) {
    const r = await fetch(`${PROD}/${recurso}/?key=${CONTENT_KEY}&limit=100&page=${page}${extra}`);
    if (!r.ok) throw new Error(`${recurso} página ${page}: HTTP ${r.status}`);
    const d = await r.json();
    out.push(...d[recurso]);
    if (!d.meta.pagination.next) break;
  }
  return out;
}

const CAMPOS = ['title', 'slug', 'html', 'feature_image', 'feature_image_alt', 'feature_image_caption', 'featured',
  'published_at', 'created_at', 'updated_at', 'custom_excerpt', 'codeinjection_head', 'codeinjection_foot',
  'custom_template', 'canonical_url', 'meta_title', 'meta_description', 'og_image', 'og_title', 'og_description',
  'twitter_image', 'twitter_title', 'twitter_description', 'visibility'];

(async () => {
  console.log('Leyendo producción (Content API)…');
  const [posts, pages, tags, authors] = await Promise.all([
    todo('posts', '&include=tags,authors&formats=html'),
    todo('pages', '&include=tags,authors&formats=html'),
    todo('tags', '&filter=visibility:[public,internal]'),
    todo('authors', ''),
  ]);
  console.log(`  ${posts.length} posts, ${pages.length} páginas, ${tags.length} tags, ${authors.length} autores`);

  const users = authors.map((a) => ({
    id: a.id, name: a.name, slug: a.slug, email: `${a.slug}@421.test`, profile_image: a.profile_image,
    cover_image: a.cover_image, bio: a.bio, website: a.website, location: a.location,
    facebook: a.facebook, twitter: a.twitter, status: 'active',
  }));
  const data = { posts: [], tags: [], users, posts_tags: [], posts_authors: [], roles_users: [] };
  data.tags = tags.map((t) => ({ id: t.id, name: t.name, slug: t.slug, description: t.description,
    feature_image: t.feature_image, visibility: t.visibility, meta_title: t.meta_title, meta_description: t.meta_description }));
  for (const [lista, type] of [[posts, 'post'], [pages, 'page']]) {
    for (const p of lista) {
      const row = { id: p.id, type, status: 'published' };
      for (const c of CAMPOS) if (p[c] !== undefined) row[c] = p[c];
      data.posts.push(row);
      (p.tags || []).forEach((t, i) => data.posts_tags.push({ post_id: p.id, tag_id: t.id, sort_order: i }));
      (p.authors || []).forEach((a, i) => data.posts_authors.push({ post_id: p.id, author_id: a.id, sort_order: i }));
    }
  }
  const TANDA = 150;
  const lotes = [];
  for (let k = 0; k < data.posts.length; k += TANDA) {
    const ps = data.posts.slice(k, k + TANDA), ids = new Set(ps.map((p) => p.id));
    lotes.push({ ...data, posts: ps, posts_tags: data.posts_tags.filter((x) => ids.has(x.post_id)), posts_authors: data.posts_authors.filter((x) => ids.has(x.post_id)) });
  }
  console.log(`${lotes.length} tandas de hasta ${TANDA}`);
  if (process.argv.includes('--solo-preparar')) return;

  // Login del dueño local (cookie de sesión): el importador no acepta claves de integración.
  const acc = Object.fromEntries(fs.readFileSync(ACCESO, 'utf8').trim().split('\n').map((l) => l.split('=')));
  const h = { Origin: LOCAL };
  const login = await fetch(`${LOCAL}/ghost/api/admin/session/`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: acc.email, password: acc.password }) });
  if (!login.ok) throw new Error(`login local: HTTP ${login.status} ${await login.text()}`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const contar = async () => {
    const r = await fetch(`${LOCAL}/ghost/api/admin/posts/?limit=1&filter=status:published&fields=id`, { headers: { ...h, Cookie: cookie } });
    const r2 = await fetch(`${LOCAL}/ghost/api/admin/pages/?limit=1&filter=status:published&fields=id`, { headers: { ...h, Cookie: cookie } });
    return (await r.json()).meta.pagination.total + (await r2.json()).meta.pagination.total;
  };

  for (const [n, lote] of lotes.entries()) {
    const antes = await contar();
    fs.writeFileSync(SALIDA, JSON.stringify({ db: [{ meta: { exported_on: Date.now(), version: '6.0.0' }, data: lote }] }));
    const form = new FormData();
    form.append('importfile', new Blob([fs.readFileSync(SALIDA)], { type: 'application/json' }), `importacion-421-${n + 1}.json`);
    const r = await fetch(`${LOCAL}/ghost/api/admin/db/`, { method: 'POST', headers: { ...h, Cookie: cookie }, body: form });
    if (!r.ok) throw new Error(`tanda ${n + 1}: HTTP ${r.status} ${(await r.text()).slice(0, 500)}`);
    // El importador corre en segundo plano: se espera a que aparezcan las notas de la tanda.
    let ahora = antes;
    for (let t = 0; t < 120 && ahora < antes + lote.posts.length - 2; t++) { await new Promise((ok) => setTimeout(ok, 5000)); ahora = await contar(); }
    console.log(`  tanda ${n + 1}/${lotes.length}: ${ahora - antes} de ${lote.posts.length}`);
  }
  console.log(`Total publicado en local: ${await contar()}`);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
