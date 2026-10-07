'use strict';

// Descargar una nota en EPUB o Word (.docx). Rediseño C: botón "Descargar" de la cabecera de la nota,
// sólo para registrados (el endpoint verifica el token de member; lo arma server.js).
// El PDF no pasa por acá: es la vista de impresión del theme (print.css).
//
// La nota sale de la Content API pública. Del HTML se saca lo que no es texto (scripts, iframes,
// formularios, embeds) y las imágenes se meten adentro del archivo: JPG, PNG y GIF (las WebP de Ghost
// se piden convertidas a JPEG). Cache en memoria con tope de 60 MB por slug + formato + updated_at,
// 2 generaciones a la vez y timeout de 10 s por pedido: comparte proceso con cobros y traductor.

const JSZip = require('jszip');
const { parseDocument, DomUtils } = require('htmlparser2');
const renderDom = require('dom-serializer').default || require('dom-serializer');
const htmlToDocx = require('html-to-docx');

const SITE = process.env.SITE_URL || 'https://www.421.news';
const CONTENT_KEY = '420da6f85b5cc903b347de9e33';
const FORMATOS = {
  epub: 'application/epub+zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const IMG_OK = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' };
const SACAR = ['script', 'style', 'iframe', 'noscript', 'form', 'button', 'input', 'video', 'audio', 'object', 'embed', 'svg'];
const CLASES_FUERA = /\bkg-(embed|signup|cta|button|audio|video|file|product|toggle|header)-card\b/;

// El webhook comparte proceso con cobros, traductor y revista: la memoria tiene tope.
const cache = new Map();            // clave -> { buffer, tipo, nombre }
const MAX_CACHE_BYTES = 60 * 1024 * 1024;
let cacheBytes = 0;
const enCurso = new Map();          // clave -> promesa (dos pedidos iguales esperan la misma generación)
const MAX_PARALELO = 2;             // generaciones a la vez; el resto hace cola
let activas = 0;
const cola = [];
const MAX_IMG = 6 * 1024 * 1024;
const TIMEOUT = 10000;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function traerNota(slug) {
  const u = `${SITE}/ghost/api/content/posts/slug/${encodeURIComponent(slug)}/?key=${CONTENT_KEY}&include=authors,tags&formats=html`;
  const r = await fetch(u, { headers: { 'Accept-Version': 'v5.0' }, signal: AbortSignal.timeout(TIMEOUT) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Content API ${r.status}`);
  return (await r.json()).posts[0] || null;
}

async function traerImagen(src) {
  try {
    const abs = new URL(src, SITE).href;
    if (!/^https?:/.test(abs)) return null;
    let pedir = abs;
    if (abs.includes('/content/images/') && !abs.includes('/content/images/size/')) {
      // Las de Ghost se piden en w1000: alcanza para leer y pesa una fracción del original.
      // Las WebP se piden convertidas a JPEG (ni EPUB ni Word las soportan bien).
      pedir = abs.replace('/content/images/', /\.webp(\?|$)/i.test(abs) ? '/content/images/size/w1000/format/jpeg/' : '/content/images/size/w1000/');
    }
    const r = await fetch(pedir, { signal: AbortSignal.timeout(TIMEOUT) });
    if (!r.ok) return null;
    const tipo = (r.headers.get('content-type') || '').split(';')[0].trim();
    const largo = Number(r.headers.get('content-length') || 0);
    if (!IMG_OK[tipo] || largo > MAX_IMG) { r.body && r.body.cancel && r.body.cancel(); return null; }
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length > MAX_IMG ? null : { buf, tipo, ext: IMG_OK[tipo] };
  } catch (e) { return null; }
}

// HTML de Ghost -> DOM limpio. Devuelve { dom, imagenes: [{nodo, src}] }.
function limpiar(html) {
  const dom = parseDocument(html || '');
  const fuera = DomUtils.findAll((el) => SACAR.includes(el.name) || CLASES_FUERA.test((el.attribs && el.attribs.class) || ''), dom.children);
  fuera.forEach((el) => DomUtils.removeElement(el));
  const imagenes = [];
  DomUtils.findAll((el) => el.name === 'img', dom.children).forEach((img) => {
    const a = img.attribs || {};
    delete a.srcset; delete a.sizes; delete a.loading; delete a.style; delete a.width; delete a.height;
    if (!a.alt) a.alt = '';
    imagenes.push({ nodo: img, src: a.src });
  });
  DomUtils.findAll((el) => !!el.attribs, dom.children).forEach((el) => {
    for (const k of Object.keys(el.attribs)) if (/^(on|data-)/.test(k) || k === 'style' || k === 'contenteditable') delete el.attribs[k];
  });
  return { dom, imagenes };
}

function cabecera(p) {
  const autores = (p.authors || []).map((a) => a.name.replace(/\s*🧙‍♂️/u, '')).join(', ');
  const fecha = new Date(p.published_at).toLocaleDateString(p.tags && p.tags.some((t) => t.slug === 'hash-en') ? 'en-US' : 'es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
  return { autores, fecha, url: p.url };
}

async function armarEpub(p) {
  const { dom, imagenes } = limpiar(p.html);
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const manifiesto = [];
  let n = 0;
  const portada = p.feature_image ? await traerImagen(p.feature_image) : null;
  if (portada) { zip.file(`OEBPS/img/portada.${portada.ext}`, portada.buf); manifiesto.push(`<item id="portada" href="img/portada.${portada.ext}" media-type="${portada.tipo}" properties="cover-image"/>`); }
  for (const im of imagenes) {
    const got = await traerImagen(im.src);
    if (!got) { DomUtils.removeElement(im.nodo); continue; }
    const nombre = `img/i${++n}.${got.ext}`;
    zip.file('OEBPS/' + nombre, got.buf);
    manifiesto.push(`<item id="i${n}" href="${nombre}" media-type="${got.tipo}"/>`);
    im.nodo.attribs.src = nombre;
  }
  const cuerpo = renderDom(dom, { xmlMode: true, encodeEntities: 'utf8', selfClosingTags: true });
  const c = cabecera(p);
  const lang = (p.tags || []).some((t) => t.slug === 'hash-en') ? 'en' : (((p.tags || []).find((t) => /^hash-(pt|fr|zh|ja|ko|tr)$/.test(t.slug)) || {}).slug || 'hash-es').slice(5);
  const xhtml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="UTF-8"/><title>${esc(p.title)}</title><link rel="stylesheet" href="estilo.css"/></head>
<body><article>
${portada ? `<figure class="portada"><img src="img/portada.${portada.ext}" alt="${esc(p.feature_image_alt || '')}"/></figure>` : ''}
<h1>${esc(p.title)}</h1>
${p.custom_excerpt ? `<p class="bajada">${esc(p.custom_excerpt)}</p>` : ''}
<p class="firma">${esc(c.autores)} · ${esc(c.fecha)}</p>
${cuerpo}
<p class="fuente">421 · <a href="${esc(c.url)}">${esc(c.url)}</a></p>
</article></body></html>`;
  zip.file('OEBPS/nota.xhtml', xhtml);
  zip.file('OEBPS/estilo.css', 'body{font-family:serif;line-height:1.6;margin:0 5%}h1{font-family:sans-serif;font-weight:900;line-height:1.15}h2,h3{font-family:sans-serif}.bajada{font-size:1.15em;color:#444}.firma,.fuente{font-family:sans-serif;font-size:.85em;color:#555}img{max-width:100%;height:auto}figure{margin:1.2em 0}figcaption{font-family:sans-serif;font-size:.8em;color:#555}blockquote{border-left:3px solid #999;margin-left:0;padding-left:1em;font-style:italic}');
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${esc(p.title)}</title></head><body><nav epub:type="toc"><ol><li><a href="nota.xhtml">${esc(p.title)}</a></li></ol></nav></body></html>`);
  const modificado = new Date(p.updated_at || p.published_at).toISOString().replace(/\.\d+Z$/, 'Z');
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">${esc(c.url)}</dc:identifier><dc:title>${esc(p.title)}</dc:title><dc:creator>${esc(c.autores)}</dc:creator>
<dc:language>${lang}</dc:language><dc:publisher>421</dc:publisher><dc:date>${esc((p.published_at || '').slice(0, 10))}</dc:date>
<meta property="dcterms:modified">${modificado}</meta>${portada ? '<meta name="cover" content="portada"/>' : ''}
</metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="nota" href="nota.xhtml" media-type="application/xhtml+xml"/><item id="estilo" href="estilo.css" media-type="text/css"/>${manifiesto.join('')}</manifest>
<spine><itemref idref="nota"/></spine>
</package>`);
  return zip.generateAsync({ type: 'nodebuffer', mimeType: FORMATOS.epub, compression: 'DEFLATE' });
}

async function armarDocx(p) {
  const { dom, imagenes } = limpiar(p.html);
  for (const im of imagenes) {
    const got = await traerImagen(im.src);
    if (!got) { DomUtils.removeElement(im.nodo); continue; }
    im.nodo.attribs.src = `data:${got.tipo};base64,${got.buf.toString('base64')}`;
  }
  const c = cabecera(p);
  const portada = p.feature_image ? await traerImagen(p.feature_image) : null;
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"/></head><body>
${portada ? `<p><img src="data:${portada.tipo};base64,${portada.buf.toString('base64')}" alt="${esc(p.feature_image_alt || '')}"/></p>` : ''}
<h1>${esc(p.title)}</h1>${p.custom_excerpt ? `<p><em>${esc(p.custom_excerpt)}</em></p>` : ''}
<p>${esc(c.autores)} · ${esc(c.fecha)}</p>${renderDom(dom, { encodeEntities: 'utf8' })}
<p>421 · <a href="${esc(c.url)}">${esc(c.url)}</a></p></body></html>`;
  return htmlToDocx(html, null, { title: p.title, creator: c.autores, font: 'Georgia', fontSize: 24, table: { row: { cantSplit: true } }, footer: false, pageNumber: false });
}

function turno() {
  if (activas < MAX_PARALELO) { activas++; return Promise.resolve(); }
  return new Promise((ok) => cola.push(ok));
}
function liberar() {
  const sig = cola.shift();
  if (sig) sig(); else activas--;
}
function guardar(clave, out) {
  if (out.buffer.length > MAX_CACHE_BYTES / 4) return;  // los muy pesados no se cachean
  cache.set(clave, out); cacheBytes += out.buffer.length;
  for (const [k, v] of cache) {
    if (cacheBytes <= MAX_CACHE_BYTES) break;
    cache.delete(k); cacheBytes -= v.buffer.length;
  }
}

// -> { buffer, tipo, nombre } o null si la nota no existe.
async function generar(slug, formato) {
  if (!FORMATOS[formato]) throw new Error('formato');
  const p = await traerNota(slug);
  if (!p) return null;
  const clave = `${slug}|${formato}|${p.updated_at}`;
  if (cache.has(clave)) return cache.get(clave);
  if (enCurso.has(clave)) return enCurso.get(clave);
  const trabajo = (async () => {
    await turno();
    try {
      const buffer = formato === 'epub' ? await armarEpub(p) : await armarDocx(p);
      const out = { buffer: Buffer.from(buffer), tipo: FORMATOS[formato], nombre: `${slug}.${formato}` };
      guardar(clave, out);
      return out;
    } finally { liberar(); enCurso.delete(clave); }
  })();
  enCurso.set(clave, trabajo);
  return trabajo;
}

module.exports = { generar, FORMATOS };
