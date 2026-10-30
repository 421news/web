/**
 * Traductor ES ⇄ EN (webhook v2.17.0; EN → ES desde v2.20.0). Reemplaza al servicio `translate-api`.
 *
 * Se dispara al programar o publicar una nota y deja la versión en el otro idioma
 * como BORRADOR o PUBLICADA. Cada dirección tiene su env:
 *   TRADUCCION_EN (ES → EN) y TRADUCCION_ES (EN → ES), con los valores
 *   off       → no hace nada
 *   borrador  → deja un borrador para revisar (período de prueba, default)
 *   publicar  → la publica directamente
 *
 * EN → ES sólo toma notas ORIGINALES en inglés: las que tienen `spanish-version` son
 * traducciones (del traductor o apareadas por el hreflang) y no se vuelven a traducir.
 * El borrador en castellano lleva `<meta name="english-version">`: la nota ES es siempre
 * la base del cluster de hreflang, así que el par se arma desde ahí.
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

const MODEL = 'claude-opus-5-5';   // desde v2.21.0 (antes claude-opus-5): mejor y 20% más barato
// Intl con Sonnet 5.5 desde v2.26.0 (2026-10-29): la mitad de precio que Opus para el 3% de las visitas.
const MODEL_INTL = 'claude-sonnet-5-5';
// Intl por Batch API desde v2.27.0 (2026-10-30): mitad de precio, sale entre minutos y horas más tarde.
// TRADUCCION_BATCH=off lo apaga. El inglés nunca va por batch (tiene que salir al toque para el par ES/EN).
const BATCH_INTL = String(process.env.TRADUCCION_BATCH || 'on').toLowerCase() !== 'off';
const PRECIOS = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10] };   // US$ por millón (entrada, salida)
const { META_DE } = require('./hreflang-cluster');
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
// Lo mismo al revés, para EN → ES (en los tags gana el primero: resenas, no resena).
const TAGS_ES = {};
for (const [es, en] of Object.entries(TAGS_EN)) if (!TAGS_ES[en]) TAGS_ES[en] = es;
const PAGINAS_ES = Object.fromEntries(Object.entries(PAGINAS_EN).map(([es, en]) => [en, es]));
const VERTICALES = { en: ['culture', 'tech', 'games', 'real-life'], es: ['cultura', 'tecnologia', 'juegos', 'vida-real'] };
// Intl: los tags públicos van en su versión en inglés (como hacía el traductor viejo) más algunos que no se traducen.
const TAGS_INTL = { ...TAGS_EN, 'el-canon': 'the-canon' };
const KEEP_INTL = new Set(['argentina', 'memes', 'internet', 'series', 'magic-the-gathering', 'warhammer', 'cannabis']);
const INTL = { pt: 'Brazilian Portuguese', fr: 'French', zh: 'Simplified Chinese', ja: 'Japanese', ko: 'Korean', tr: 'Turkish' };
// zh/ja/ko: Ghost no maneja bien las URLs no latinas (y se saltean el motor de redirects): el slug va romanizado.
const ROMANIZAR = { zh: 'pinyin without tone marks', ja: 'Hepburn romaji', ko: 'Revised Romanization of Korean' };
for (const l of Object.keys(INTL)) VERTICALES[l] = VERTICALES.en;

// Todo lo que cambia según la dirección. `metaDestino` va en la traducción y apunta al
// original; `metaFuente` en el original indica que ya tiene traducción.
const DIR = {
  en: { de: 'es', a: 'en', tagDe: 'hash-es', tagA: 'hash-en', env: 'TRADUCCION_EN', idioma: 'English', sufijo: '-en',
        metaDestino: 'spanish-version', metaFuente: 'english-version', tags: TAGS_EN, paginas: PAGINAS_EN },
  es: { de: 'en', a: 'es', tagDe: 'hash-en', tagA: 'hash-es', env: 'TRADUCCION_ES', idioma: 'Spanish', sufijo: '-es',
        metaDestino: 'english-version', metaFuente: 'spanish-version', tags: TAGS_ES, paginas: PAGINAS_ES },
};
// ES → intl (webhook v2.21.0). Slug en su idioma; la relación queda en metas: spanish-version en la traducción y
// {idioma}-version en la ES. Las 482 traducciones viejas (slug ES + -N) se siguen reconociendo por prefijo.
for (const [l, idioma] of Object.entries(INTL)) {
  DIR[l] = { de: 'es', a: l, tagDe: 'hash-es', tagA: `hash-${l}`, env: 'TRADUCCION_INTL', porDefecto: 'publicar', intl: true,
    idioma, sufijo: `-${l}`, metaDestino: 'spanish-version', metaFuente: META_DE[l], tags: TAGS_INTL, keep: KEEP_INTL,
    paginas: { '/es/': `/${l}/`, '/es/rutas/': `/${l}/rutas/`, '/es/canon/': `/${l}/canon/`, '/es/suscribite/': `/${l}/subscribe/`, '/es/que-es-421/': `/${l}/what-is-421/` } };
}
// ja/ko/tr en pausa desde el 2026-10-29 (0,9% de las visitas): no reciben notas nuevas. Siguen en INTL para que
// las traducciones que ya existen se reconozcan igual.
const PAUSADOS = new Set(['ja', 'ko', 'tr']);
const DESTINOS_ES = ['en', ...Object.keys(INTL).filter(l => !PAUSADOS.has(l))];

let deps = null;   // { ghostRequest, shouldAutoTranslate, postPorSlug, escribirMetaPar, syncCluster }
let client = null;
const enCurso = new Set();
const historial = [];   // últimas corridas, para GET /
const modo = (d = DIR.en) => {
  const def = d.porDefecto || 'borrador';
  const m = String(process.env[d.env] || def).toLowerCase();
  return ['off', 'borrador', 'publicar'].includes(m) ? m : def;
};

function init(d) {
  deps = d;
  if (process.env.TRADUCTOR_API_KEY) client = new Anthropic({ apiKey: process.env.TRADUCTOR_API_KEY, maxRetries: 3 });
  console.log(`[traductor-en] es→en=${modo(DIR.en)} en→es=${modo(DIR.es)} es→intl=${modo(DIR.pt)}${client ? '' : ' (sin TRADUCTOR_API_KEY: apagado)'}`);
}

function estado() {
  return { modelo: MODEL, modeloIntl: MODEL_INTL, batchIntl: BATCH_INTL, pausados: [...PAUSADOS], modo: modo(DIR.en), modoEs: modo(DIR.es), modoIntl: modo(DIR.pt), clave: !!client, enCurso: [...enCurso], ultimas: historial.slice(-10) };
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
async function armarResolvedor(lexical, htmls, d) {
  const urls = new Set();
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'link' && n.url) urls.add(n.url);
    (n.children || []).forEach(walk);
  })(lexical.root);
  for (const h of htmls) for (const m of String(h).matchAll(/href="([^"]+)"/g)) urls.add(m[1]);

  const mapa = new Map();   // url original → url en el idioma destino | null (se saca)
  const desdeEs = d.de === 'es';
  for (const url of urls) {
    let u;
    try { u = new URL(url, SITE); } catch (e) { mapa.set(url, url); continue; }
    if (!HOSTS.has(u.hostname)) { mapa.set(url, url); continue; }       // externo: igual
    const path = u.pathname.endsWith('/') ? u.pathname : u.pathname + '/';
    if (path === '/' || path.startsWith('/author/') || path.startsWith('/content/') || path.startsWith(`/${d.a}/`)) { mapa.set(url, url); continue; }
    // Las notas en castellano también viven en la raíz (/{slug}/): para EN → ES ya están en el idioma destino.
    if (!desdeEs && !path.startsWith('/en/')) { mapa.set(url, url); continue; }
    if (d.paginas[path]) { mapa.set(url, SITE + d.paginas[path] + u.hash); continue; }
    const tag = path.match(new RegExp(`^/${d.de}/tag/([^/]+)/$`));
    if (tag) {
      const t = d.tags[tag[1]];
      mapa.set(url, VERTICALES[d.a].includes(t) ? `${SITE}/${d.a}/tag/${t}/` : null);
      continue;
    }
    const nota = desdeEs ? path.match(/^\/(?:es\/)?([a-z0-9-]+)\/$/) : path.match(/^\/en\/([a-z0-9-]+)\/$/);
    if (!nota) { mapa.set(url, null); continue; }
    try {
      // La nota enlazada → su par por el meta (english-version en la ES, spanish-version en la EN).
      const orig = await deps.postPorSlug(nota[1]);
      const full = orig ? (await deps.ghostRequest('GET', `/ghost/api/admin/posts/${orig.id}/`)).posts[0] : null;
      const par = full && (full.codeinjection_head || '').match(new RegExp(`<meta\\s+name="${d.metaFuente}"\\s+content="([^"]+)"`, 'i'));
      let dest = par ? await deps.postPorSlug(par[1]) : null;
      // Intl viejas (slug ES + -N, mismo published_at): no tienen meta, se buscan por prefijo.
      if (!dest && d.intl && orig) {
        const r = await deps.ghostRequest('GET', `/ghost/api/admin/posts/?limit=20&fields=slug,status,published_at&filter=${encodeURIComponent(`slug:~^'${orig.slug}'+tag:${d.tagA}`)}`);
        dest = (r.posts || []).find(p => /^(-\d+)?$/.test(p.slug.slice(orig.slug.length)) && p.published_at === orig.published_at) || null;
      }
      mapa.set(url, dest && dest.status === 'published' ? `${SITE}/${d.a}/${dest.slug}/${u.hash}` : null);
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
const VOZ = {
  en: `You translate articles from 421.news, an independent Argentine magazine about culture, technology, games and everyday life, from Spanish into English for its English edition.

Voice: keep the author's register exactly — 421 is essayistic, opinionated, often ironic and colloquial. Render Argentine slang and jokes with natural American English equivalents rather than literal glosses. Keep proper nouns, brand names, usernames and quoted English phrases as they are. When a work (film, book, series, game) has an established English title, use it (e.g. "La revancha de los nerds" → "Revenge of the Nerds"). Do not add notes, explanations, disclaimers or translator's comments.`,
  es: `You translate articles from 421.news, an independent Argentine magazine about culture, technology, games and everyday life, from English into Spanish for its main Spanish edition.

Voice: write in Rioplatense (Argentine) Spanish, the way 421 is written: voseo ("vos tenés", "fijate"), natural Buenos Aires register, never neutral or Spain Spanish ("vosotros", "ordenador", "móvil", "vale" are wrong; use "computadora", "celular"). Keep the author's register exactly — essayistic, opinionated, often ironic and colloquial — and render English jokes and idioms with natural Argentine equivalents rather than literal glosses. Keep proper nouns, brand names, usernames and technical terms that Argentine readers use in English (gaming, streaming, etc.) as they are. When a work (film, book, series, game) has an established title in Latin America, use it; otherwise keep the original title. Do not add notes, explanations, disclaimers or translator's comments.`,
};
for (const [l, idioma] of Object.entries(INTL)) VOZ[l] = `You translate articles from 421.news, an independent Argentine magazine about culture, technology, games and everyday life, from Spanish into ${idioma} for its ${idioma} edition.

Voice: write natural, idiomatic ${idioma} that reads as if it had been written in it, keeping the author's register exactly — 421 is essayistic, opinionated, often ironic and colloquial. Render Argentine slang and jokes with natural equivalents rather than literal glosses. Keep proper nouns, brand names, usernames and quoted phrases in other languages as they are. When a work (film, book, series, game) has an established title in ${idioma}, use it. Do not add notes, explanations, disclaimers or translator's comments.`;
const REGLAS = `Markup rules for body segments:
- A segment may contain <x i="N">…</x>, <a i="N">…</a> and <br/> tags. Translate only the text inside them.
- Keep every tag with its exact i attribute. You may move text between <x> tags or reorder tags when English word order requires it, but every <x i> and <a i> that appears in the source must appear in the output, and no new i values may be introduced.
- Keep &lt; &gt; &amp; escaped exactly as in the source.
- HTML segments (image captions) are plain HTML: keep every tag and attribute unchanged, translate only the visible text.
Return one translation per input id, same ids.`;

async function llamar(payload, esquema, d) {
  const params = {
    model: d.intl ? MODEL_INTL : MODEL,
    max_tokens: 64000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: esquema } },
    system: `${VOZ[d.a]}\n\n${REGLAS}`,
    messages: [{ role: 'user', content: payload }],
  };
  // Batches no acepta `fallbacks`: un rechazo en intl falla ese idioma y el barrido lo reintenta.
  const msg = d.intl && BATCH_INTL
    ? await porBatch(params)
    : await client.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }).finalMessage();
  msg.usage.batch = d.intl && BATCH_INTL;
  if (msg.stop_reason === 'refusal') throw new Error('el modelo rechazó el pedido');
  if (msg.stop_reason === 'max_tokens') throw new Error('respuesta cortada (max_tokens)');
  const texto = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return { data: JSON.parse(texto), usage: msg.usage };
}

// Un pedido por batch; se consulta cada 30 s. Si el proceso se reinicia en el medio, el barrido lo relanza
// (ese pedido se paga dos veces). Tope de 24 h, lo mismo que tarda como máximo la Batch API.
async function porBatch(params) {
  const b = await client.messages.batches.create({ requests: [{ custom_id: 'traduccion', params }] });
  const t0 = Date.now();
  for (;;) {
    await new Promise(r => setTimeout(r, 30 * 1000));
    const est = await client.messages.batches.retrieve(b.id);
    if (est.processing_status === 'ended') break;
    if (Date.now() - t0 > 24 * 3600 * 1000) throw new Error(`batch ${b.id} sin terminar en 24 h`);
  }
  for await (const r of await client.messages.batches.results(b.id)) {
    if (r.result.type === 'succeeded') return r.result.message;
    throw new Error(`batch ${b.id}: ${r.result.type}${r.result.error ? ' ' + JSON.stringify(r.result.error).slice(0, 200) : ''}`);
  }
  throw new Error(`batch ${b.id} sin resultados`);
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

const ESQUEMA_SLUG = { type: 'object', additionalProperties: false, required: ['slug'], properties: { slug: { type: 'string' } } };
const palabras = (slug) => limpiarSlug(slug).split('-').filter(Boolean).length;
const REGLA_SLUG = (slug, d) => ROMANIZAR[d.a]
  ? `"slug": translate the source URL slug "${slug}" into ${d.idioma} with the same words and nothing added or removed (do not base it on the title), then write it romanized in ${ROMANIZAR[d.a]}: ASCII only, lowercase, words joined by hyphens. Names and titles stay as they are.`
  : `"slug": translate the source URL slug "${slug}" word by word into ${d.idioma}. One translated word per source word (${palabras(slug)} words), nothing added and nothing removed; reorder only where ${d.idioma} grammar needs it (e.g. adjective position: inteligencia-artificial → artificial-intelligence, animacion-argentina → argentine-animation). Names, titles and words that are the same in both languages stay as they are. Do not base it on the title. Lowercase, words joined by hyphens, no accents.`;

async function traducirLotes(unidades, uso, d) {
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
    const { data, usage } = await llamar(`Translate these ${items.length} segments into ${d.idioma}.\n\n${JSON.stringify(items)}`, ESQUEMA_LOTE, d);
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
  return String(s || '').replace(/ı/g, 'i').replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ø/g, 'o').replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90).replace(/-+$/, '');
}

async function slugLibre(slugNuevo, slugOrig, sufijo = '-en') {
  let s = limpiarSlug(slugNuevo) || `${slugOrig}${sufijo}`;
  if (s === slugOrig) s = `${s}${sufijo}`;
  if (await deps.postPorSlug(s)) s = s.endsWith(sufijo) ? `${s}-2` : `${s}${sufijo}`;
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

async function tagsDestino(tagsOrig, d) {
  const existen = await tagsExistentes();
  const out = [];
  const push = slug => { if (slug && existen.has(slug) && !out.some(t => t.slug === slug)) out.push({ slug }); };
  for (const t of tagsOrig) {
    if (t.slug.startsWith('hash-')) continue;
    push(d.tags[t.slug]);              // públicos: sólo los que tienen par en el otro idioma
    if (d.keep && d.keep.has(t.slug)) push(t.slug);   // intl: algunos van igual
  }
  for (const t of tagsOrig) {
    if (!t.slug.startsWith('hash-') || t.slug === 'hash-es' || t.slug === 'hash-en') continue;
    push(t.slug);                      // internos: tipo de nota, #canon, #ruta-…
  }
  out.push({ slug: d.tagA });          // el tag de idioma SIEMPRE al final
  return out;
}

async function yaTraducida(orig, dir) {
  if (new RegExp(`<meta\\s+name="${dir.metaFuente}"`, 'i').test(orig.codeinjection_head || ''))
    return dir.a === 'en' ? 'la nota ES ya tiene english-version' : 'la nota EN tiene spanish-version (es una traducción o ya tiene par)';
  const d = await deps.ghostRequest('GET', `/ghost/api/admin/posts/?limit=100&order=created_at%20desc&filter=${encodeURIComponent(`tag:${dir.tagA}+status:[draft,scheduled,published]`)}&fields=id,slug,status,title,canonical_url,codeinjection_head`);
  const posts = d.posts || [];
  // 1. Un borrador nuestro de antes, o uno ya apareado por el hreflang.
  const meta = posts.find(p => (p.codeinjection_head || '').includes(`name="${dir.metaDestino}" content="${orig.slug}"`));
  if (meta) return `ya existe ${meta.status} en ${dir.a}: ${meta.slug}`;
  if (dir.intl) {
    // Las intl viejas: slug ES + -N, mismo published_at (la clave del traductor viejo, ver existingTranslations).
    const r = await deps.ghostRequest('GET', `/ghost/api/admin/posts/?limit=20&fields=slug,status,published_at&filter=${encodeURIComponent(`slug:~^'${orig.slug}'+tag:${dir.tagA}`)}`);
    const vieja = (r.posts || []).find(p => /^(-\d+)?$/.test(p.slug.slice(orig.slug.length)) && p.published_at === orig.published_at);
    return vieja ? `ya existe ${vieja.status} en ${dir.a} (traductor viejo): ${vieja.slug}` : null;
  }
  if (dir.a !== 'en') return null;
  const esPost = orig;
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
/**
 * Una nota EN original → su versión ES. Una nota ES → EN y los 6 intl, uno atrás del otro
 * (cada uno con su guarda: si ya existe, se saltea). `opts.destino` limita a un idioma.
 */
async function traducir(postId, opts = {}) {
  if (!client) return { ok: false, motivo: 'sin TRADUCTOR_API_KEY' };
  if (enCurso.has(postId)) return { ok: false, motivo: 'ya en curso' };
  enCurso.add(postId);
  try {
    const es = (await deps.ghostRequest('GET', `/ghost/api/admin/posts/${postId}/?formats=lexical,html&include=tags,authors`)).posts[0];
    if (!es) return { ok: false, motivo: 'no existe' };
    const slugs = (es.tags || []).map(t => t.slug);
    if (slugs.some(s => /^hash-(pt|fr|zh|ja|ko|tr)$/.test(s))) return { ok: false, motivo: 'nota intl' };
    if (slugs.includes('hash-en')) return await traducirA(es, DIR.es, opts);
    const destinos = opts.destino ? [opts.destino].filter(l => DESTINOS_ES.includes(l)) : DESTINOS_ES;
    const resultados = {};
    for (const l of destinos) resultados[l] = await traducirA(es, DIR[l], opts);
    // Las intl publicadas o programadas ya dejaron su meta en la ES: se cierra el hreflang de todo el cluster una vez.
    if (!opts.seco && Object.keys(INTL).some(l => resultados[l] && resultados[l].ok && resultados[l].estado !== 'draft')) {
      try { await deps.syncCluster(await deps.postPorSlug(es.slug)); } catch (e) { console.error(`[traductor-en] hreflang intl: ${e.message}`); }
    }
    return { ...(resultados.en || {}), ok: Object.values(resultados).some(r => r.ok), resultados };
  } finally {
    enCurso.delete(postId);
  }
}

/** Escribe (o reemplaza) un meta en la nota ES. Reintenta si Ghost choca por updated_at. */
async function escribirMetaEs(esId, name, valor) {
  for (let intento = 1; ; intento++) {
    const full = (await deps.ghostRequest('GET', `/ghost/api/admin/posts/${esId}/`)).posts[0];
    const head = full.codeinjection_head || '';
    if (new RegExp(`<meta\\s+name="${name}"\\s+content="${valor}"`).test(head)) return;
    const limpio = head.replace(new RegExp(`<meta\\s+name="${name}"\\s+content="[^"]*"\\s*/?>\\s*`, 'gi'), '').trim();
    try {
      await deps.ghostRequest('PUT', `/ghost/api/admin/posts/${esId}/`, { posts: [{ codeinjection_head: [`<meta name="${name}" content="${valor}" />`, limpio].filter(Boolean).join('\n'), updated_at: full.updated_at }] });
      return;
    } catch (e) { if (intento >= 3) throw e; }
  }
}

async function traducirA(es, d, opts = {}) {
  const forzar = !!opts.forzar, seco = !!opts.seco;
  const t0 = Date.now();
  try {
    const m2 = opts.modo || modo(d);
    if (m2 === 'off' && !seco) return { ok: false, motivo: `${d.env}=off` };
    // Todas las traducciones se arman recién cuando el original se PUBLICA, no al programarlo (decisión del usuario,
    // 2026-10-05). Lo dispara el webhook de publicación (/webhook/hreflang); el barrido de 10 minutos es la red.
    if (es.status !== 'published' && !forzar) return { ok: false, motivo: 'espera a que el original se publique' };
    // shouldAutoTranslate descarta las EN de entrada: se le pasa la nota sin el tag de idioma para las otras exclusiones.
    if (!deps.shouldAutoTranslate({ ...es, tags: (es.tags || []).filter(t => t.slug !== 'hash-en') })) return { ok: false, motivo: 'excluida (email, promo, newsletter…)' };
    if (!forzar) {
      const ya = await yaTraducida(es, d);
      if (ya) return { ok: false, motivo: ya };
    }

    const lexical = JSON.parse(es.lexical);
    const unidades = recolectar(lexical.root);
    const resolver = await armarResolvedor(lexical, unidades.filter(u => u.tipo === 'html').map(u => u.fuente).concat(es.feature_image_caption || ''), d);
    const uso = [];

    const metaFuente = {
      title: es.title, slug: es.slug, custom_excerpt: es.custom_excerpt || '',
      meta_title: es.meta_title || '', meta_description: es.meta_description || '',
      og_title: es.og_title || '', og_description: es.og_description || '',
      twitter_title: es.twitter_title || '', twitter_description: es.twitter_description || '',
      feature_image_alt: es.feature_image_alt || '', feature_image_caption: es.feature_image_caption || '',
    };
    const { data: meta, usage } = await llamar(
      `Translate this article metadata into ${d.idioma}. Empty fields stay empty. feature_image_caption is HTML: keep its tags.\n${REGLA_SLUG(es.slug, d)}\n\n${JSON.stringify(metaFuente)}`,
      ESQUEMA_META, d);
    uso.push(usage);
    // El slug tiene que tener las mismas palabras que el original (decisión del usuario, 2026-10-05: antes se
    // armaba desde el título y aparecían palabras de más, p. ej. animacion-argentina → argentine-animation-century).
    // (zh/ja/ko romanizados no se cuentan: la romanización separa las palabras a su manera.)
    if (!ROMANIZAR[d.a] && palabras(meta.slug) !== palabras(es.slug)) {
      const r = await llamar(`${REGLA_SLUG(es.slug, d)}\nReturn only the slug.`, ESQUEMA_SLUG, d);
      uso.push(r.usage);
      if (palabras(r.data.slug) !== palabras(es.slug)) console.warn(`[traductor-en] slug con otra cantidad de palabras: ${es.slug} → ${r.data.slug}`);
      meta.slug = r.data.slug;
    }

    const traducidas = await traducirLotes(unidades, uso, d);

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

    const slug = await slugLibre(meta.slug, es.slug, d.sufijo);
    const publicar = m2 === 'publicar';
    const post = {
      title: meta.title,
      slug,
      lexical: JSON.stringify(lexical),
      // Si el original todavía está programado, la traducción sale a la misma hora (no antes).
      status: !publicar ? 'draft' : es.status === 'scheduled' ? 'scheduled' : 'published',
      // Intl: siempre con el published_at del original (como el traductor viejo; las intl viejas se aparean por eso).
      ...((publicar && es.status === 'scheduled') || d.intl ? { published_at: es.published_at } : {}),
      tags: await tagsDestino(es.tags || [], d),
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
      codeinjection_head: `<meta name="${d.metaDestino}" content="${es.slug}" />`,
    };
    const [pIn, pOut] = PRECIOS[d.intl ? MODEL_INTL : MODEL] || [4, 20];
    const costo = uso.reduce((s, u) => s + ((u.input_tokens || 0) * pIn + (u.output_tokens || 0) * pOut) / 1e6 * (u.batch ? 0.5 : 1), 0);
    const resumen = { direccion: `${d.de}→${d.a}`, origen: es.slug, destino: slug, es: d.a === 'en' ? es.slug : slug, en: d.a === 'en' ? slug : es.slug, unidades: unidades.length, marcadoRoto: fallidas.length, usd: Math.round(costo * 1000) / 1000, segundos: Math.round((Date.now() - t0) / 1000) };
    if (seco) return { ok: true, seco: true, ...resumen, post, fallidas };

    const creado = (await deps.ghostRequest('POST', '/ghost/api/admin/posts/', { posts: [post] })).posts[0];
    if (publicar && d.intl) {
      try { await escribirMetaEs(es.id, d.metaFuente, creado.slug); } catch (e) { console.error(`[traductor-en] meta ${d.metaFuente}: ${e.message}`); }
    } else if (publicar) {
      // El webhook de publicación lo arma igual; acá se cierra en la misma corrida.
      try {
        // escribirMetaPar(es, en) y el cluster siempre parten de la nota en castellano.
        const [esP, enP] = d.a === 'en' ? [es, creado] : [creado, es];
        await deps.escribirMetaPar(esP, enP);
        await deps.syncCluster(await deps.postPorSlug(esP.slug));
      } catch (e) { console.error(`[traductor-en] hreflang: ${e.message}`); }
    }
    const r = { ok: true, ...resumen, estado: creado.status, id: creado.id, fallidas: fallidas.slice(0, 5) };
    console.log(`[traductor-en] ✓ ${d.de}→${d.a} ${es.slug} → ${creado.slug} (${creado.status}, ${unidades.length} segmentos, US$${resumen.usd}, ${resumen.segundos}s${fallidas.length ? `, ${fallidas.length} con marcado roto` : ''})`);
    registrar(r);
    return r;
  } catch (e) {
    console.error(`[traductor-en] ✗ ${d.de}→${d.a} ${es.slug}: ${e.message}`);
    registrar({ ok: false, direccion: `${d.de}→${d.a}`, origen: es.slug, error: e.message });
    return { ok: false, error: e.message };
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
  if (!client) return;
  // Notas ES (→ EN e intl) y notas EN originales (→ ES). Cada traducción tiene su propio modo y su guarda.
  const fuentes = [{ ...DIR.en, prendido: DESTINOS_ES.some(l => modo(DIR[l]) !== 'off') }, { ...DIR.es, prendido: modo(DIR.es) !== 'off' }];
  for (const d of fuentes) {
    if (!d.prendido) continue;
    try {
      const hasta = new Date(Date.now() + 120 * 86400 * 1000).toISOString();
      const desde = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
      const filtro = `status:[scheduled,published]+tag:${d.tagDe}+published_at:>'${desde}'+published_at:<'${hasta}'`;
      const r0 = await deps.ghostRequest('GET', `/ghost/api/admin/posts/?limit=20&order=published_at%20asc&fields=id,slug,status&filter=${encodeURIComponent(filtro)}`);
      for (const p of (r0.posts || [])) {
        const r = await traducir(p.id);
        if (r.ok) console.log(`[traductor-en] barrido ${d.de}: ${p.slug} → ${r.resultados ? Object.entries(r.resultados).filter(([, x]) => x.ok).map(([l, x]) => `${l}:${x.destino}`).join(' ') : r.destino}`);
      }
    } catch (e) {
      console.error(`[traductor-en] barrido ${d.de}→${d.a}: ${e.message}`);
    }
  }
}

function cron() {
  setTimeout(barrer, 3 * 60 * 1000).unref();
  setInterval(barrer, 10 * 60 * 1000).unref();
}

module.exports = { init, traducir, estado, cron, barrer, _test: { recolectar, serializar, parsear, limpiarSlug, linksEnHtml, llamar } };
