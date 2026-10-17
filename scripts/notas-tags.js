// Cambios rápidos de tags en notas publicadas (Admin API, sólo tags + updated_at: no toca el cuerpo).
//   node scripts/notas-tags.js ocultar <slug> [<slug>…]     → agrega el tag interno #oculta al final
//   node scripts/notas-tags.js mostrar <slug> [<slug>…]     → saca #oculta
//   node scripts/notas-tags.js seccion <tag> <slug> [<slug>…] → pone <tag> como sección (primer tag) y saca
//                                                             la sección anterior (cultura/tecnologia/juegos/vida-real)
// #oculta: la nota conserva su URL pero no sale en ningún listado salvo la página de autor (ver CLAUDE.md).
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');

const env = Object.fromEntries(fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n')
  .filter(l => l.includes('=') && !l.startsWith('#'))
  .map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, '')]));
const [kid, secret] = env.GHOST_ADMIN_API_KEY.split(':');
const A = 'https://421bn.ghost.io/ghost/api/admin';
const SECCIONES = ['cultura', 'tecnologia', 'juegos', 'vida-real'];

const headers = () => ({
  Authorization: 'Ghost ' + jwt.sign({}, Buffer.from(secret, 'hex'), { keyid: kid, algorithm: 'HS256', expiresIn: '5m', audience: '/admin/' }),
  'Content-Type': 'application/json',
});
const api = (ruta, opts = {}) => fetch(A + ruta, { headers: headers(), ...opts }).then(r => r.json());
const slugDe = s => s.replace(/^https?:\/\/[^/]+/, '').replace(/^\/[a-z]{2}\//, '').replace(/\/$/, '').replace(/^\//, '');

async function cambiar(slug, nuevosTags) {
  const p = (await api('/posts/slug/' + slug + '/?include=tags')).posts?.[0];
  if (!p) return console.log('NO ENCONTRADA:', slug);
  const tags = await nuevosTags(p.tags);
  if (!tags) return console.log('sin cambios:', slug);
  const d = await api('/posts/' + p.id + '/', { method: 'PUT', body: JSON.stringify({ posts: [{ tags, updated_at: p.updated_at }] }) });
  const np = d.posts?.[0];
  console.log(np ? `ok ${slug} → ${np.tags.map(t => t.slug).join(',')} | sección: ${np.primary_tag?.slug}` : `ERROR ${slug} ${JSON.stringify(d).slice(0, 200)}`);
}

(async () => {
  const [accion, ...resto] = process.argv.slice(2);
  if (accion === 'ocultar') {
    for (const s of resto) await cambiar(slugDe(s), tags => tags.some(t => t.slug === 'hash-oculta') ? null : [...tags.map(t => ({ id: t.id })), { name: '#oculta' }]);
  } else if (accion === 'mostrar') {
    for (const s of resto) await cambiar(slugDe(s), tags => tags.some(t => t.slug === 'hash-oculta') ? tags.filter(t => t.slug !== 'hash-oculta').map(t => ({ id: t.id })) : null);
  } else if (accion === 'seccion') {
    const [tagSlug, ...slugs] = resto;
    const tag = (await api('/tags/slug/' + tagSlug + '/')).tags?.[0];
    if (!tag) return console.log('No existe el tag', tagSlug);
    for (const s of slugs) await cambiar(slugDe(s), tags => {
      if (tags[0]?.slug === tagSlug) return null;
      return [{ id: tag.id }, ...tags.filter(t => t.slug !== tagSlug && !SECCIONES.includes(t.slug)).map(t => ({ id: t.id }))];
    });
  } else {
    console.log('Uso: ocultar|mostrar <slug…>  ·  seccion <tag> <slug…>');
  }
})();
