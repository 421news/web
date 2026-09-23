/**
 * Traductor ES → EN (webhook v2.17.0). Reemplaza al servicio `translate-api`.
 *
 * Se dispara solo al publicar una nota en español (POST /webhook/hreflang) y deja
 * la versión en inglés como BORRADOR o PUBLICADA según env TRADUCCION_EN:
 *   off       → no hace nada
 *   borrador  → deja un borrador para revisar (período de prueba, default)
 *   publicar  → la publica directamente
 *
 * Lo que resuelve contra el servicio viejo (lista del equipo, 2026-09-22):
 *   - Traduce el LEXICAL bloque por bloque, no pasa por HTML: no se pierden los
 *     destacados (nodo `aside`), ni las galerías, ni aparecen párrafos vacíos.
 *   - Traduce título, bajada, meta title/description, og/twitter, alt y pies de foto.
 *   - Slug en inglés; `-en` al final SÓLO si la traducción coincide con el slug ES
 *     (o si ya está tomado).
 *   - Tags: la vertical traducida (cultura → culture…), los internos (#guia, #canon,
 *     #ruta-…) y `#en` al final. Autor real, `featured`, imagen destacada.
 *   - Links internos: a la versión en inglés si existe; si no, se saca el link y
 *     queda el texto. Los externos no se tocan.
 *   - Sin aviso de "traducido por IA" y SIN canonical_url (el servicio viejo
 *     cargaba el canonical al ES en 421bn.ghost.io: ver CLAUDE.md).
 *   - El borrador lleva `<meta name="spanish-version">`: al publicarse, el webhook
 *     de hreflang arma el par ES↔EN desde ahí.
 *
 * Modelo: Claude Opus 5 con salida en JSON estructurado.
 * Clave: env TRADUCTOR_API_KEY (NO ANTHROPIC_API_KEY: esa prende el auto-translate
 * intl, que es otra cosa y sigue apagado).
 */
const Anthropic = require('@anthropic-ai/sdk');

const MODEL = 'claude-opus-5';
const SITE = 'https://www.421.news';
const HOSTS = new Set(['www.421.news', '421.news', '421bn.ghost.io']);
const MAX_CHARS_POR_LOTE = 14000;

// Vertical y temas: el slug ES → el slug EN que usan las notas en inglés.
const TAGS_EN = {
  cultura: 'culture', tecnologia: 'tech', juegos: 'games', 'vida-real': 'real-life',
  videojuegos: 'video-games', libros: 'books', peliculas: 'movies', historieta: 'comics',
  filosofia: 'philosophy', tutoriales: 'tutorials', cripto: 'crypto', soberania: 'sovereignty',
  musica: 'music', deportes: 'sports', resenas: 'review', resena: 'review',
};
// Páginas fijas con equivalente en inglés.
const PAGINAS_EN = {
  '/es/': '/en/', '/es/rutas/': '/en/routes/', '/es/canon/': '/en/canon/',
  '/es/suscribite/': '/en/subscribe/', '/es/que-es-421/': '/en/what-is-421/',
  '/es/mi-suscripcion/': '/en/my-subscription/', '/es/mis-lecturas/': '/en/my-reading/',
};

let deps = null;   // { ghostRequest, shouldAutoTranslate, postPorSlug, escribirMetaPar, syncCluster }
let client = null;
const enCurso = new Set();
const historial = [];   // últimas corridas, para GET /
const modo = () => {
  const m = String(process.env.TRADUCCION_EN || 'borrador').toLowerCase();
  return ['off', 'borrador', 'publicar'].includes(m) ? m : 'borrador';
};

function init(d) {
  deps = d;
  if (process.env.TRADUCTOR_API_KEY) client = new Anthropic({ apiKey: process.env.TRADUCTOR_API_KEY, maxRetries: 3 });
  console.log(`[traductor-en] modo=${modo()}${client ? '' : ' (sin TRADUCTOR_API_KEY: apagado)'}`);
}

function estado() {
  return { modo: modo(), clave: !!client, enCurso: [...enCurso], ultimas: historial.slice(-10) };
}

function registrar(r) {
  historial.push({ ts: new Date().toISOString(), ...r });
  if (historial.length > 50) historial.shift();
}

// ---------------------------------------------------------------------------
// Lexical → unidades de traducción
// ---------------------------------------------------------------------------
const INLINE = new Set(['extended-text', 'text', 'link', 'linebreak']);
const CONTENEDORES = new Set(['paragraph', 'extended-heading', 'heading', 'extended-quote', 'quote', 'aside', 'listitem']);

function escXml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function unescXml(s) { return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'); }

/**
 * Un bloque de texto (párrafo, título, destacado, ítem) se manda como un
 * marcado mínimo que conserva los estilos: <x i="n">texto</x> por cada nodo de
 * texto original (itálica, negrita… viajan en el nodo n), <a i="k">…</a> por
 * link y <br/>. El modelo traduce adentro y puede reordenar las etiquetas.
 */
function serializar(children, textos, links) {
  return children.map(c => {
    if (c.type === 'linebreak') return '<br/>';
    if (c.type === 'link') {
      links.push(c);
      return `<a i="${links.length - 1}">${serializar(c.children || [], textos, links)}</a>`;
    }
    textos.push(c);
    return `<x i="${textos.length - 1}">${escXml(c.text || '')}</x>`;
  }).join('');
}

function parsear(markup, textos, links, resolverLink) {
  const out = [];
  const pila = [out];
  const re = /<x i="(\d+)">([\s\S]*?)<\/x>|<a i="(\d+)">|<\/a>|<br\s*\/?>|([^<]+)/g;
  let m;
  const abiertos = [];
  while ((m = re.exec(markup))) {
    const actual = pila[pila.length - 1];
    if (m[1] !== undefined) {
      const orig = textos[+m[1]];
      if (!orig) throw new Error(`texto ${m[1]} inexistente`);
      const t = unescXml(m[2]);
      if (t) actual.push({ ...orig, text: t });
    } else if (m[3] !== undefined) {
      const orig = links[+m[3]];
      if (!orig) throw new Error(`link ${m[3]} inexistente`);
      const nodo = { ...orig, children: [] };
      abiertos.push(nodo);
      actual.push(nodo);
      pila.push(nodo.children);
    } else if (m[0].startsWith('</a')) {
      if (pila.length === 1) throw new Error('</a> sin abrir');
      pila.pop(); abiertos.pop();
    } else if (m[0].startsWith('<br')) {
      actual.push({ type: 'linebreak', version: 1 });
    } else if (m[4] !== undefined) {
      const t = unescXml(m[4]);
      if (t.trim() || actual.length) actual.push({ ...(textos[0] || { type: 'extended-text', version: 1, format: 0, style: '', mode: 'normal', detail: 0 }), format: 0, text: t });
    }
  }
  if (pila.length !== 1) throw new Error('<a> sin cerrar');
  // Links: al de inglés o se desarman (queda el texto).
  const aplanar = arr => arr.flatMap(n => {
    if (n.type !== 'link') return [n];
    n.children = aplanar(n.children);
    const url = resolverLink(n.url);
    return url ? [{ ...n, url }] : n.children;
  });
  return aplanar(out);
}

/** Recorre el árbol y junta todo lo que hay que traducir. */
function recolectar(root) {
  const unidades = [];
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (CONTENEDORES.has(n.type) && Array.isArray(n.children)) {
      // Tramos seguidos de nodos inline (un ítem de lista puede tener una lista adentro).
      let tramo = [];
      const cerrar = () => {
        if (!tramo.length) return;
        const hayTexto = tramo.some(c => (c.text && c.text.trim()) || (c.children || []).some(x => x.text && x.text.trim()));
        if (hayTexto) {
          const textos = [], links = [];
          const inicio = n.children.indexOf(tramo[0]);
          unidades.push({ tipo: 'inline', nodo: n, inicio, largo: tramo.length, textos, links, fuente: serializar(tramo, textos, links) });
        }
        tramo = [];
      };
      for (const c of n.children) {
        if (INLINE.has(c.type)) tramo.push(c);
        else { cerrar(); walk(c); }
      }
      cerrar();
      return;
    }
    // Cards: pies de foto (HTML) y textos alternativos (texto plano).
    for (const campo of ['caption']) {
      if (typeof n[campo] === 'string' && n[campo].replace(/<[^>]+>/g, '').trim()) unidades.push({ tipo: 'html', nodo: n, campo, fuente: n[campo] });
    }
    for (const campo of ['alt', 'title']) {
      if (n.type === 'image' && typeof n[campo] === 'string' && n[campo].trim()) unidades.push({ tipo: 'plano', nodo: n, campo, fuente: n[campo] });
    }
    if (n.type === 'gallery' && Array.isArray(n.images)) {
      for (const img of n.images) {
        if (typeof img.caption === 'string' && img.caption.replace(/<[^>]+>/g, '').trim()) unidades.push({ tipo: 'html', nodo: img, campo: 'caption', fuente: img.caption });
        if (typeof img.alt === 'string' && img.alt.trim()) unidades.push({ tipo: 'plano', nodo: img, campo: 'alt', fuente: img.alt });
      }
    }
    (n.children || []).forEach(walk);
  })(root);
  return unidades;
}

// ---------------------------------------------------------------------------
// Links internos
// ---------------------------------------------------------------------------
async function armarResolvedor(lexical, htmls) {
  const urls = new Set();
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'link' && n.url) urls.add(n.url);
    (n.children || []).forEach(walk);
  })(lexical.root);
  for (const h of htmls) for (const m of String(h).matchAll(/href="([^"]+)"/g)) urls.add(m[1]);

  const mapa = new Map();   // url original → url EN | null (se saca)
  for (const url of urls) {
    let u;
    try { u = new URL(url, SITE); } catch (e) { mapa.set(url, url); continue; }
    if (!HOSTS.has(u.hostname)) { mapa.set(url, url); continue; }       // externo: igual
    const path = u.pathname.endsWith('/') ? u.pathname : u.pathname + '/';
    if (path === '/' || path.startsWith('/author/') || path.startsWith('/en/') || path.startsWith('/content/')) { mapa.set(url, url); continue; }
    if (PAGINAS_EN[path]) { mapa.set(url, SITE + PAGINAS_EN[path] + u.hash); continue; }
    const tag = path.match(/^\/es\/tag\/([^/]+)\/$/);
    if (tag) {
      const en = TAGS_EN[tag[1]];
      mapa.set(url, ['culture', 'tech', 'games', 'real-life'].includes(en) ? `${SITE}/en/tag/${en}/` : null);
      continue;
    }
    const nota = path.match(/^\/(?:es\/)?([a-z0-9-]+)\/$/);
    if (!nota) { mapa.set(url, null); continue; }
    try {
      const es = await deps.postPorSlug(nota[1]);
      const full = es ? (await deps.ghostRequest('GET', `/ghost/api/admin/posts/${es.id}/`)).posts[0] : null;
      const enSlug = full && (full.codeinjection_head || '').match(/<meta\s+name="english-version"\s+content="([^"]+)"/i);
      const en = enSlug ? await deps.postPorSlug(enSlug[1]) : null;
      mapa.set(url, en && en.status === 'published' ? `${SITE}/en/${en.slug}/${u.hash}` : null);
    } catch (e) { mapa.set(url, null); }
  }
  return url => (mapa.has(url) ? mapa.get(url) : url);
}

function linksEnHtml(html, resolver) {
  return String(html).replace(/<a\b([^>]*?)href="([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g, (all, pre, href, post, inner) => {
    const nuevo = resolver(href);
    return nuevo ? `<a${pre}href="${nuevo}"${post}>${inner}</a>` : inner;
  });
}

// ---------------------------------------------------------------------------
// Claude
// ---------------------------------------------------------------------------
const SISTEMA = `You translate articles from 421.news, an independent Argentine magazine about culture, technology, games and everyday life, from Spanish into English for its English edition.

Voice: keep the author's register exactly — 421 is essayistic, opinionated, often ironic and colloquial. Render Argentine slang and jokes with natural American English equivalents rather than literal glosses. Keep proper nouns, brand names, usernames and quoted English phrases as they are. When a work (film, book, series, game) has an established English title, use it (e.g. "La revancha de los nerds" → "Revenge of the Nerds"). Do not add notes, explanations, disclaimers or translator's comments.

Markup rules for body segments:
- A segment may contain <x i="N">…</x>, <a i="N">…</a> and <br/> tags. Translate only the text inside them.
- Keep every tag with its exact i attribute. You may move text between <x> tags or reorder tags when English word order requires it, but every <x i> and <a i> that appears in the source must appear in the output, and no new i values may be introduced.
- Keep &lt; &gt; &amp; escaped exactly as in the source.
- HTML segments (image captions) are plain HTML: keep every tag and attribute unchanged, translate only the visible text.
Return one translation per input id, same ids.`;

async function llamar(payload, esquema) {
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 64000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: esquema } },
    system: SISTEMA,
    messages: [{ role: 'user', content: payload }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error('el modelo rechazó el pedido');
  if (msg.stop_reason === 'max_tokens') throw new Error('respuesta cortada (max_tokens)');
  const texto = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return { data: JSON.parse(texto), usage: msg.usage };
}

const ESQUEMA_LOTE = {
  type: 'object', additionalProperties: false, required: ['translations'],
  properties: { translations: { type: 'array', items: {
    type: 'object', additionalProperties: false, required: ['id', 'text'],
    properties: { id: { type: 'integer' }, text: { type: 'string' } },
  } } },
};

const ESQUEMA_META = {
  type: 'object', additionalProperties: false,
  required: ['title', 'slug', 'custom_excerpt', 'meta_title', 'meta_description', 'og_title', 'og_description', 'twitter_title', 'twitter_description', 'feature_image_alt', 'feature_image_caption'],
  properties: Object.fromEntries(['title', 'slug', 'custom_excerpt', 'meta_title', 'meta_description', 'og_title', 'og_description', 'twitter_title', 'twitter_description', 'feature_image_alt', 'feature_image_caption'].map(k => [k, { type: 'string' }])),
};

async function traducirLotes(unidades, uso) {
  const lotes = [];
  let actual = [], chars = 0;
  unidades.forEach((u, i) => {
    if (chars + u.fuente.length > MAX_CHARS_POR_LOTE && actual.length) { lotes.push(actual); actual = []; chars = 0; }
    actual.push(i); chars += u.fuente.length;
  });
  if (actual.length) lotes.push(actual);

  const resultado = new Array(unidades.length);
  for (const lote of lotes) {
    const items = lote.map(i => ({ id: i, kind: unidades[i].tipo === 'inline' ? 'body' : unidades[i].tipo === 'html' ? 'html' : 'plain', text: unidades[i].fuente }));
    const { data, usage } = await llamar(`Translate these ${items.length} segments into English.\n\n${JSON.stringify(items)}`, ESQUEMA_LOTE);
    uso.push(usage);
    for (const t of data.translations) if (lote.includes(t.id)) resultado[t.id] = t.text;
    const faltan = lote.filter(i => typeof resultado[i] !== 'string');
    if (faltan.length) throw new Error(`faltan ${faltan.length} segmentos en la respuesta`);
  }
  return resultado;
}

// ---------------------------------------------------------------------------
// Slug, tags y guardas
// ---------------------------------------------------------------------------
function limpiarSlug(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90).replace(/-+$/, '');
}

async function slugLibre(slugEn, esSlug) {
  let s = limpiarSlug(slugEn) || `${esSlug}-en`;
  if (s === esSlug) s = `${s}-en`;
  if (await deps.postPorSlug(s)) s = s.endsWith('-en') ? `${s}-2` : `${s}-en`;
  return s;
}

let _tags = null, _tagsTs = 0;
async function tagsExistentes() {
  if (_tags && Date.now() - _tagsTs < 3600000) return _tags;
  const d = await deps.ghostRequest('GET', '/ghost/api/admin/tags/?limit=all&fields=slug');
  _tags = new Set((d.tags || []).map(t => t.slug));
  _tagsTs = Date.now();
  return _tags;
}

async function tagsEn(esTags) {
  const existen = await tagsExistentes();
  const out = [];
  const push = slug => { if (slug && existen.has(slug) && !out.some(t => t.slug === slug)) out.push({ slug }); };
  for (const t of esTags) {
    if (t.slug.startsWith('hash-')) continue;
    push(TAGS_EN[t.slug]);             // públicos: sólo los que tienen par en inglés
  }
  for (const t of esTags) {
    if (!t.slug.startsWith('hash-') || t.slug === 'hash-es' || t.slug === 'hash-en') continue;
    push(t.slug);                      // internos: tipo de nota, #canon, #ruta-…
  }
  out.push({ slug: 'hash-en' });       // el tag de idioma SIEMPRE al final
  return out;
}

async function yaTieneIngles(esPost) {
  if (/<meta\s+name="english-version"/i.test(esPost.codeinjection_head || '')) return 'la nota ES ya tiene english-version';
  const d = await deps.ghostRequest('GET', `/ghost/api/admin/posts/?limit=100&order=created_at%20desc&filter=${encodeURIComponent('tag:hash-en+status:[draft,scheduled,published]')}&fields=id,slug,status,title,canonical_url,codeinjection_head`);
  const posts = d.posts || [];
  // 1. Un borrador nuestro de antes, o uno ya apareado por el hreflang.
  const meta = posts.find(p => (p.codeinjection_head || '').includes(`name="spanish-version" content="${esPost.slug}"`));
  if (meta) return `ya existe ${meta.status} en inglés: ${meta.slug}`;
  // 2. 🚨 Una versión del servicio VIEJO (translate-api). No dejaba ninguna marca
  // que la vincule con la nota ES salvo el canonical a 421bn.ghost.io y el slug
  // `{es}-en`. Sin este chequeo se duplican las notas que el equipo ya revisó y
  // programó: pasó el 2026-09-22 con 8 notas.
  const viejo = posts.find(p =>
    (p.canonical_url || '').includes(`/${esPost.slug}/`) ||
    p.slug === `${esPost.slug}-en` ||
    p.slug.startsWith(`${esPost.slug}-en-`));
  if (viejo) return `ya existe ${viejo.status} en inglés del traductor viejo: ${viejo.slug}`;
  return null;
}

// ---------------------------------------------------------------------------
// Principal
// ---------------------------------------------------------------------------
async function traducir(postId, opts = {}) {
  const forzar = !!opts.forzar, seco = !!opts.seco;
  if (!client) return { ok: false, motivo: 'sin TRADUCTOR_API_KEY' };
  const m = opts.modo || modo();
  if (m === 'off' && !seco) return { ok: false, motivo: 'TRADUCCION_EN=off' };
  if (enCurso.has(postId)) return { ok: false, motivo: 'ya en curso' };
  enCurso.add(postId);
  const t0 = Date.now();
  try {
    const es = (await deps.ghostRequest('GET', `/ghost/api/admin/posts/${postId}/?formats=lexical,html&include=tags,authors`)).posts[0];
    if (!es) return { ok: false, motivo: 'no existe' };
    const slugs = (es.tags || []).map(t => t.slug);
    if (slugs.includes('hash-en') || slugs.some(s => /^hash-(pt|fr|zh|ja|ko|tr)$/.test(s))) return { ok: false, motivo: 'no es una nota en español' };
    if (!deps.shouldAutoTranslate(es)) return { ok: false, motivo: 'excluida (email, promo, newsletter…)' };
    if (!forzar) {
      const ya = await yaTieneIngles(es);
      if (ya) return { ok: false, motivo: ya };
    }

    const lexical = JSON.parse(es.lexical);
    const unidades = recolectar(lexical.root);
    const resolver = await armarResolvedor(lexical, unidades.filter(u => u.tipo === 'html').map(u => u.fuente).concat(es.feature_image_caption || ''));
    const uso = [];

    const metaFuente = {
      title: es.title, slug: es.slug, custom_excerpt: es.custom_excerpt || '',
      meta_title: es.meta_title || '', meta_description: es.meta_description || '',
      og_title: es.og_title || '', og_description: es.og_description || '',
      twitter_title: es.twitter_title || '', twitter_description: es.twitter_description || '',
      feature_image_alt: es.feature_image_alt || '', feature_image_caption: es.feature_image_caption || '',
    };
    const { data: meta, usage } = await llamar(
      `Translate this article metadata into English. Empty fields stay empty. "slug" must be a short, natural English URL slug for the translated title (lowercase words joined by hyphens, no stopword padding). feature_image_caption is HTML: keep its tags.\n\n${JSON.stringify(metaFuente)}`,
      ESQUEMA_META);
    uso.push(usage);

    const traducidas = await traducirLotes(unidades, uso);

    // Volcar las traducciones en el árbol. Se aplica de atrás para adelante dentro
    // de cada contenedor, así los índices de los tramos siguen valiendo.
    const fallidas = [];
    const porNodo = new Map();
    unidades.forEach((u, i) => { if (u.tipo === 'inline') { if (!porNodo.has(u.nodo)) porNodo.set(u.nodo, []); porNodo.get(u.nodo).push(i); } });
    for (const [nodo, idxs] of porNodo) {
      for (const i of idxs.sort((a, b) => unidades[b].inicio - unidades[a].inicio)) {
        const u = unidades[i];
        let nuevos;
        try { nuevos = parsear(traducidas[i], u.textos, u.links, resolver); }
        catch (e) {
          // Si el marcado volvió roto, el texto va entero con el estilo del primer nodo.
          fallidas.push(`${nodo.type}: ${e.message}`);
          nuevos = [{ ...(u.textos[0] || { type: 'extended-text', version: 1, format: 0, style: '', mode: 'normal', detail: 0 }), text: traducidas[i].replace(/<[^>]+>/g, '') }];
        }
        nodo.children.splice(u.inicio, u.largo, ...nuevos);
      }
    }
    unidades.forEach((u, i) => {
      if (u.tipo === 'html') u.nodo[u.campo] = linksEnHtml(traducidas[i], resolver);
      if (u.tipo === 'plano') u.nodo[u.campo] = traducidas[i];
    });

    const slug = await slugLibre(meta.slug, es.slug);
    const publicar = m === 'publicar';
    const post = {
      title: meta.title,
      slug,
      lexical: JSON.stringify(lexical),
      status: publicar ? 'published' : 'draft',
      tags: await tagsEn(es.tags || []),
      authors: (es.authors || []).map(a => ({ id: a.id })),
      featured: !!es.featured,
      visibility: es.visibility || 'public',
      feature_image: es.feature_image || null,
      feature_image_alt: meta.feature_image_alt || null,
      feature_image_caption: meta.feature_image_caption ? linksEnHtml(meta.feature_image_caption, resolver) : null,
      custom_excerpt: (meta.custom_excerpt || '').slice(0, 300) || null,
      meta_title: (meta.meta_title || '').slice(0, 300) || null,
      meta_description: (meta.meta_description || '').slice(0, 500) || null,
      og_image: es.og_image || null, og_title: meta.og_title || null, og_description: meta.og_description || null,
      twitter_image: es.twitter_image || null, twitter_title: meta.twitter_title || null, twitter_description: meta.twitter_description || null,
      codeinjection_head: `<meta name="spanish-version" content="${es.slug}" />`,
    };
    const costo = uso.reduce((s, u) => s + (u.input_tokens || 0) * 5 / 1e6 + (u.output_tokens || 0) * 25 / 1e6, 0);
    const resumen = { es: es.slug, en: slug, unidades: unidades.length, marcadoRoto: fallidas.length, usd: Math.round(costo * 1000) / 1000, segundos: Math.round((Date.now() - t0) / 1000) };
    if (seco) return { ok: true, seco: true, ...resumen, post, fallidas };

    const creado = (await deps.ghostRequest('POST', '/ghost/api/admin/posts/', { posts: [post] })).posts[0];
    if (publicar) {
      // El webhook de publicación lo arma igual; acá se cierra en la misma corrida.
      try {
        await deps.escribirMetaPar(es, creado);
        await deps.syncCluster(await deps.postPorSlug(es.slug));
      } catch (e) { console.error(`[traductor-en] hreflang: ${e.message}`); }
    }
    const r = { ok: true, ...resumen, estado: creado.status, id: creado.id, fallidas: fallidas.slice(0, 5) };
    console.log(`[traductor-en] ✓ ${es.slug} → ${creado.slug} (${creado.status}, ${unidades.length} segmentos, US$${resumen.usd}, ${resumen.segundos}s${fallidas.length ? `, ${fallidas.length} con marcado roto` : ''})`);
    registrar(r);
    return r;
  } catch (e) {
    console.error(`[traductor-en] ✗ ${postId}: ${e.message}`);
    registrar({ ok: false, id: postId, error: e.message });
    return { ok: false, error: e.message };
  } finally {
    enCurso.delete(postId);
  }
}

/**
 * Barrido cada 10 minutos de las notas ES programadas sin versión en inglés.
 *
 * Por qué existe además del webhook: Ghost no le avisa a la misma integración que
 * hizo el cambio, los webhooks se pueden borrar sin querer (pasó el 2026-09-22) y
 * un 500 nuestro no se reintenta. Con esto el borrador aparece igual, a lo sumo
 * 10 minutos más tarde. Es idempotente: la guarda de "ya tiene inglés" lo ataja.
 */
async function barrer() {
  if (!client || modo() === 'off') return;
  try {
    const hasta = new Date(Date.now() + 120 * 86400 * 1000).toISOString();
    const desde = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
    const filtro = `status:[scheduled,published]+tag:hash-es+published_at:>'${desde}'+published_at:<'${hasta}'`;
    const d = await deps.ghostRequest('GET', `/ghost/api/admin/posts/?limit=20&order=published_at%20asc&fields=id,slug,status&filter=${encodeURIComponent(filtro)}`);
    for (const p of (d.posts || [])) {
      const r = await traducir(p.id);
      if (r.ok) console.log(`[traductor-en] barrido: ${p.slug} → ${r.en}`);
    }
  } catch (e) {
    console.error(`[traductor-en] barrido: ${e.message}`);
  }
}

function cron() {
  setTimeout(barrer, 3 * 60 * 1000).unref();
  setInterval(barrer, 10 * 60 * 1000).unref();
}

module.exports = { init, traducir, estado, cron, barrer, _test: { recolectar, serializar, parsear, limpiarSlug, linksEnHtml } };
