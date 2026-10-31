#!/usr/bin/env node
'use strict';
/**
 * Chequeo de regresiones del theme (2026-10-31). Corre en el Action ANTES de subir el theme: si algo falla,
 * el deploy no sale. Sólo lee archivos del repo; no le pega al sitio.
 *
 * Cada regla es algo que ya se arregló una vez y se volvió a romper sin dar ningún error
 * (detalle en seo/seo-readme.md → "Reglas de la auditoría del 2026-10-30"):
 *   1. Toda plantilla de routes.yaml existe.
 *   2. Toda ruta en otro idioma (/en/, /pt/…) usa una plantilla que fija ese idioma en <html lang>
 *      (contentFor "htmlLang"). Una plantilla compartida entre idiomas no puede fijarlo y falla acá.
 *   3. Los enlaces a tags armados a mano terminan en "/" (sin la barra pasan por un 301).
 *   4. default.hbs conserva el guard que saca el hreflang de las homes en la página 2+.
 *   5. Ninguna regla de redirects.yaml apunta a una URL que otra regla vuelve a redirigir (cadenas).
 *   6. Nadie usa el helper deprecado {{lang}}.
 *   7. package.json conserva config.image_sizes (s/m/l/xl).
 *   8. Ningún JSON-LD termina en "}}}" (Handlebars lo lee como triple llave).
 *   9. Los <script> inline compilan (un apóstrofe en un diccionario i18n tira abajo la página entera).
 *
 * Uso: node scripts/chequeo-theme.js   (sale con 1 si hay algún problema)
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const IDIOMAS = ['en', 'pt', 'fr', 'zh', 'ja', 'ko', 'tr'];
const leer = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const problemas = [];
const mal = (regla, detalle) => problemas.push(`[${regla}] ${detalle}`);

const plantillas = [
  ...fs.readdirSync(RAIZ).filter((f) => f.endsWith('.hbs')),
  ...fs.readdirSync(path.join(RAIZ, 'partials')).filter((f) => f.endsWith('.hbs')).map((f) => `partials/${f}`),
];
const fuente = Object.fromEntries(plantillas.map((f) => [f, leer(f)]));

// --- 1 y 2: routes.yaml --------------------------------------------------------------------------
// Formato que usa el repo: secciones sin sangría (routes:, collections:, taxonomies:), cada ruta con dos
// espacios ("  /en/x/:" o "  /: landing") y sus campos con cuatro ("    template: x").
function rutas() {
  const out = [];
  let seccion = null, actual = null;
  for (const linea of leer('routes.yaml').split('\n')) {
    if (/^\s*(#|$)/.test(linea)) continue;
    const sec = linea.match(/^([a-z]+):\s*$/);
    if (sec) { seccion = sec[1]; actual = null; continue; }
    const ruta = linea.match(/^ {2}(\/\S*):\s*(\S+)?\s*$/);
    if (ruta && (seccion === 'routes' || seccion === 'collections')) {
      actual = { ruta: ruta[1], template: ruta[2] || null, seccion };
      out.push(actual);
      continue;
    }
    const tpl = linea.match(/^ {4}template:\s*(\S+)\s*$/);
    if (tpl && actual) actual.template = tpl[1];
  }
  return out;
}
const fijaIdioma = (src, lang) => src.includes(`{{#contentFor "htmlLang"}}${lang}{{/contentFor}}`);
for (const r of rutas()) {
  if (!r.template) continue;
  const archivo = `${r.template}.hbs`;
  if (!fuente[archivo]) { mal('plantilla', `${r.ruta} usa "${r.template}", que no existe`); continue; }
  const lang = r.ruta.split('/')[1];
  if (IDIOMAS.includes(lang) && !fijaIdioma(fuente[archivo], lang)) {
    mal('lang', `${r.ruta} (${archivo}) no fija <html lang="${lang}">: falta {{#contentFor "htmlLang"}}${lang}{{/contentFor}}`);
  }
}

// --- 3: enlaces a tags sin barra final ---------------------------------------------------------------
for (const [f, src] of Object.entries(fuente)) {
  for (const m of src.matchAll(/href="([^"]*\/tag\/\{\{[^}]+\}\})"/g)) {
    mal('tag-sin-barra', `${f}: href="${m[1]}" (falta la "/" final)`);
  }
}

// --- 4: guard de la paginación en default.hbs --------------------------------------------------------
if (!/\{\{#is "paged"\}\}\{\{else\}\}\{\{#block "hreflangHomes"\}\}\{\{\/block\}\}\{\{\/is\}\}/.test(fuente['default.hbs'] || '')) {
  mal('paginacion', 'default.hbs perdió el guard {{#is "paged"}}{{else}}{{#block "hreflangHomes"}}… (la página 2+ heredaría el hreflang de la home)');
}

// --- 5: cadenas en redirects.yaml ----------------------------------------------------------------------
function reglas() {
  const out = [];
  let codigo = null;
  for (const linea of leer('redirects.yaml').split('\n')) {
    if (/^\s*(#|$)/.test(linea)) continue;
    const sec = linea.match(/^(30[12]):\s*$/);
    if (sec) { codigo = sec[1]; continue; }
    const m = linea.match(/^ {2}(?:"((?:[^"\\]|\\.)*)"|([^\s"][^:]*?)):\s*(\S+)\s*$/);
    if (!m || !codigo) continue;
    const desde = m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2];
    try { out.push({ desde, hacia: m[3], re: new RegExp(desde, 'i') }); } catch (e) { mal('redirect', `regex inválida: ${desde}`); }
  }
  return out;
}
const lista = reglas();
for (const r of lista) {
  if (/\$\d/.test(r.hacia) || /^https?:\/\//.test(r.hacia)) continue; // con grupos o externas: no se pueden seguir en seco
  const destino = r.hacia.split(/[?#]/)[0];
  const otra = lista.find((o) => o !== r && o.re.test(destino));
  if (otra) mal('cadena', `"${r.desde}" → ${r.hacia}, pero esa URL vuelve a redirigir por "${otra.desde}" → ${otra.hacia}`);
}

// --- 6: {{lang}} deprecado -------------------------------------------------------------------------------
for (const [f, src] of Object.entries(fuente)) if (/\{\{\s*lang\s*\}\}/.test(src)) mal('lang-helper', `${f} usa {{lang}} (deprecado: rompe el upload)`);

// --- 7: config.image_sizes ---------------------------------------------------------------------------------
const tamanos = (JSON.parse(leer('package.json')).config || {}).image_sizes || {};
for (const t of ['s', 'm', 'l', 'xl']) if (!tamanos[t]) mal('image_sizes', `package.json perdió config.image_sizes.${t} (un size= no declarado devuelve el original en silencio)`);

// --- 8 y 9: <script> inline ---------------------------------------------------------------------------------
for (const [f, src] of Object.entries(fuente)) {
  for (const m of src.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const [, attrs, cuerpo] = m;
    if (/\bsrc=/.test(attrs) || !cuerpo.trim()) continue;
    if (/ld\+json/.test(attrs)) {
      if (/\}\}\}\s*$/.test(cuerpo.trim()) || /\}\}\}\s*<\/script>/.test(m[0])) mal('json-ld', `${f}: un JSON-LD termina en "}}}" (poné "} }")`);
      continue;
    }
    if (/\btype=["'](?!text\/javascript|module)/.test(attrs)) continue;
    // Las expresiones de Handlebars se reemplazan por un valor neutro: lo que se chequea es la sintaxis del JS.
    const js = cuerpo
      .replace(/\{\{!--[\s\S]*?--\}\}/g, '')
      .replace(/\{\{![\s\S]*?\}\}/g, '')
      .replace(/\{\{\{[\s\S]*?\}\}\}/g, '0')
      .replace(/\{\{[#\/^][\s\S]*?\}\}/g, '')
      .replace(/\{\{else\}\}/g, '')
      .replace(/\{\{[\s\S]*?\}\}/g, '0');
    try { new Function(js); } catch (e) {
      const linea = src.slice(0, m.index).split('\n').length;
      mal('script', `${f} (script que empieza en la línea ${linea}): ${e.message}`);
    }
  }
}

if (problemas.length) {
  console.error(`✗ Chequeo del theme: ${problemas.length} problema(s)\n  ` + problemas.join('\n  '));
  console.error('\nReglas: seo/seo-readme.md → "Reglas de la auditoría del 2026-10-30". El deploy no sale hasta arreglarlo.');
  process.exit(1);
}
console.log(`✓ Chequeo del theme: ${plantillas.length} plantillas, ${rutas().length} rutas y ${lista.length} redirects sin problemas.`);
