/**
 * Contenido básico en el HTML para rutas y canon (rediseño C, accesibilidad).
 *
 * Las páginas de rutas y canon se arman con JavaScript (assets/js/rutas.js) a partir de
 * assets/data/rutas.json. Para que lectores de pantalla, navegadores de sólo texto, buscadores
 * y cualquiera con el JS roto vean igual los títulos, los links y el orden, este script genera
 * dos partials con ese contenido ya escrito, un bloque por idioma:
 *   partials/basico-rutas.hbs   (lo incluyen rutas.hbs, routes.hbs y rutas-intl.hbs)
 *   partials/basico-canon.hbs   (lo incluyen canon.hbs, canon-en.hbs y canon-intl.hbs)
 *   partials/basico-home-rutas.hbs  (la franja de rutas de las 8 homes: los nombres, con link a cada una)
 * rutas.js reemplaza ese HTML por la versión rica al cargar.
 *
 * rutas.json sigue siendo la única fuente: los partials son un derivado y se regeneran en cada
 * deploy (.github/workflows/deploy-theme.yml lo corre antes de zipear). Los títulos y las URLs
 * salen de la Content API pública. Mismo apareo por idioma que rutas.js (canonicalSlug):
 * EN y las intl con slug propio traen el meta spanish-version; las intl viejas usan el slug ES + -N.
 *
 * Uso:  node scripts/contenido-basico.js   (desde 421-web/; API = www.421.news, o env API_URL)
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..');
const API = (process.env.API_URL || 'https://www.421.news') + '/ghost/api/content';
const KEY = '420da6f85b5cc903b347de9e33';
const LANGS = ['es', 'en', 'pt', 'fr', 'zh', 'ja', 'ko', 'tr'];
const HASH = LANGS.filter((l) => l !== 'es').map((l) => 'hash-' + l);

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Handlebars: un {{ en un título rompería el template.
const hbsSeguro = (s) => esc(s).replace(/\{\{/g, '&#123;&#123;').replace(/\}\}/g, '&#125;&#125;');

async function todos(filter) {
  const out = [];
  for (let page = 1; ; page++) {
    const u = `${API}/posts/?key=${KEY}&limit=100&page=${page}&fields=slug,title,url,codeinjection_head&filter=${encodeURIComponent(filter)}`;
    const r = await fetch(u, { headers: { 'Accept-Version': 'v5.0' } });
    if (!r.ok) throw new Error(`Content API ${r.status}: ${filter}`);
    const d = await r.json();
    out.push(...d.posts);
    if (!d.meta.pagination.next) return out;
  }
}

// slug ES -> post en el idioma pedido (null si no hay traducción)
function apareador(lang, posts, esSlugs) {
  const mapa = {};
  for (const p of posts) {
    let es = null;
    const m = /<meta\s+name="spanish-version"\s+content="([^"]+)"/.exec(p.codeinjection_head || '');
    if (lang === 'es') es = p.slug;
    else if (m) es = m[1];
    else if (lang !== 'en') es = esSlugs.find((s) => p.slug === s || (p.slug.indexOf(s) === 0 && /^-\d+$/.test(p.slug.slice(s.length)))) || null;
    if (es && !mapa[es]) mapa[es] = p;
  }
  return mapa;
}

const T = {
  es: { canon: 'Los textos del canon', textos: 'textos' },
  en: { canon: 'The canon texts', textos: 'texts' },
  pt: { canon: 'Os textos do cânone', textos: 'textos' },
  fr: { canon: 'Les textes du canon', textos: 'textes' },
  zh: { canon: '经典文章', textos: '篇' },
  ja: { canon: 'カノンの記事', textos: '本' },
  ko: { canon: '카논의 글', textos: '개' },
  tr: { canon: 'Kanon yazıları', textos: 'yazı' },
};

(async () => {
  const data = JSON.parse(fs.readFileSync(path.join(RAIZ, 'assets/data/rutas.json'), 'utf8'));
  const esRutas = data.rutas, esCanon = data.canon;
  const esSlugs = [...new Set([...esRutas.flatMap((r) => r.slugs), ...esCanon.map((c) => c.slug)])];
  const bloquesRutas = [], bloquesCanon = [], bloquesHome = [];
  let faltan = 0;

  for (const lang of LANGS) {
    const filtro = lang === 'es' ? HASH.map((h) => 'tag:-' + h).join('+') : 'tag:hash-' + lang;
    const posts = await todos(filtro + '+tag:-hash-satelite');
    // EN: rutas.json trae los slugs EN; se aparean contra el meta spanish-version igual que el resto.
    const mapa = apareador(lang, posts, esSlugs);
    const porSlugPropio = Object.fromEntries(posts.map((p) => [p.slug, p]));
    const buscar = (esSlug, slugIdioma) => mapa[esSlug] || porSlugPropio[slugIdioma] || null;
    const rutasL = data['rutas_' + lang] || esRutas;
    const canonL = data['canon_' + lang] || esCanon;

    let html = '';
    esRutas.forEach((r, i) => {
      const rl = rutasL[i] || r;
      const items = r.slugs.map((s, k) => buscar(s, (rl.slugs || [])[k])).filter(Boolean);
      faltan += r.slugs.length - items.length;
      html += `  <section class="basico-ruta" id="ruta-${esc(r.id)}">\n    <h2>${hbsSeguro(rl.nombre)}</h2>\n` +
        (rl.tesis ? `    <p>${hbsSeguro(rl.tesis)}</p>\n` : '') +
        `    <ol>\n${items.map((p) => `      <li><a href="${esc(new URL(p.url).pathname)}">${hbsSeguro(p.title)}</a></li>`).join('\n')}\n    </ol>\n  </section>\n`;
    });
    const urlRutas = lang === 'en' ? '/en/routes/' : '/' + lang + '/rutas/';
    bloquesHome.push(`{{#match idioma "${lang}"}}\n<ul class="basico basico-home-rutas">\n` +
      esRutas.map((r, i) => `  <li><a href="${urlRutas}#ruta-${esc(r.id)}">${hbsSeguro((rutasL[i] || r).nombre)}</a></li>`).join('\n') +
      `\n</ul>\n{{/match}}`);
    bloquesRutas.push(`{{#match idioma "${lang}"}}\n<div class="basico basico-rutas">\n${html}</div>\n{{/match}}`);

    const items = esCanon.map((c, k) => ({ p: buscar(c.slug, (canonL[k] || {}).slug), razon: (canonL[k] || c).razon })).filter((x) => x.p);
    faltan += esCanon.length - items.length;
    bloquesCanon.push(`{{#match idioma "${lang}"}}\n<ol class="basico basico-canon" aria-label="${esc(T[lang].canon)}">\n` +
      items.map(({ p, razon }) => `  <li><a href="${esc(new URL(p.url).pathname)}">${hbsSeguro(p.title)}</a>${razon ? ` <span>${hbsSeguro(razon)}</span>` : ''}</li>`).join('\n') +
      `\n</ol>\n{{/match}}`);
    console.log(`${lang}: ${posts.length} notas leídas`);
  }

  const cab = (que) => `{{!-- GENERADO por scripts/contenido-basico.js a partir de assets/data/rutas.json. No editar a mano:\n     se regenera en cada deploy. ${que} en el HTML para quien no corre JS; rutas.js lo reemplaza. --}}\n`;
  fs.writeFileSync(path.join(RAIZ, 'partials/basico-rutas.hbs'), cab('Las rutas') + bloquesRutas.join('\n') + '\n');
  fs.writeFileSync(path.join(RAIZ, 'partials/basico-canon.hbs'), cab('El canon') + bloquesCanon.join('\n') + '\n');
  fs.writeFileSync(path.join(RAIZ, 'partials/basico-home-rutas.hbs'), cab('Las rutas de la home') + bloquesHome.join('\n') + '\n');
  console.log(`Listo. Textos sin versión en su idioma (se omiten): ${faltan}`);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
