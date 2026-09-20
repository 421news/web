#!/usr/bin/env node
/**
 * Sube un EPUB de la revista a Ghost y lo registra en el gate.
 *
 * El archivo queda en el storage de Ghost, pero su URL NO se publica en ningún
 * lado: vive en el store privado del webhook, y el único camino para bajarlo es
 * GET /api/revista/epub/:numero, que exige un member que pague. O sea que el
 * EPUB no se libera nunca, a diferencia del PDF, que se libera al mes siguiente.
 *
 * Uso:
 *   node scripts/revista-epub/publicar-epub.js archivo.epub --numero 17
 *   node scripts/revista-epub/publicar-epub.js carpeta/         # todos los .epub
 *   ... --dry        muestra qué haría y no sube nada
 *
 * Claves: GHOST_ADMIN_API_KEY y REVISTA_KEY (o EMAILS_RUN_KEY), por env o por .env.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// En CI las claves vienen por env; en local, del .env del repo.
const env = { ...process.env };
try {
  for (const l of fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
  }
} catch (e) { /* en CI no hay .env y está bien */ }
for (const k of Object.keys(env)) if (typeof env[k] === 'string') env[k] = env[k].trim();
const GHOST = env.GHOST_URL || 'https://421bn.ghost.io';
const [KID, SECRET] = (env.GHOST_ADMIN_API_KEY || '').split(':');
const KEY = env.REVISTA_KEY || env.EMAILS_RUN_KEY;
const WEBHOOK = env.WEBHOOK_URL || 'https://webhook-hreflang.onrender.com';
const DRY = process.argv.includes('--dry');

function token() {
  const b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const h = b({ alg: 'HS256', typ: 'JWT', kid: KID });
  const p = b({ iat: now, exp: now + 300, aud: '/admin/' });
  return `${h}.${p}.${crypto.createHmac('sha256', Buffer.from(SECRET, 'hex')).update(`${h}.${p}`).digest('base64url')}`;
}

async function subir(archivo) {
  const datos = fs.readFileSync(archivo);
  const fd = new FormData();
  fd.append('file', new Blob([datos], { type: 'application/epub+zip' }), path.basename(archivo));
  const r = await fetch(`${GHOST}/ghost/api/admin/files/upload/`, {
    method: 'POST',
    headers: { Authorization: `Ghost ${token()}`, 'Accept-Version': 'v5.0' },
    body: fd
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Ghost ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return { url: j.files[0].url, bytes: datos.length };
}

async function registrar(numero, url, bytes) {
  const r = await fetch(`${WEBHOOK}/api/revista/epub/registrar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-webhook-key': KEY },
    body: JSON.stringify({ numero, url, bytes })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`webhook ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

(async () => {
  // Ojo: hay que saltear también el VALOR de --numero, o "1" se toma como archivo.
  const crudos = process.argv.slice(2);
  const args = crudos.filter((a, i) => !a.startsWith('--') && crudos[i - 1] !== '--numero');
  if (!args.length) { console.error('Falta el .epub o la carpeta. Ver el encabezado del archivo.'); process.exit(1); }
  if (!KID || !KEY) { console.error('Faltan GHOST_ADMIN_API_KEY o EMAILS_RUN_KEY en 421-web/.env'); process.exit(1); }

  const iNum = process.argv.indexOf('--numero');
  const forzado = iNum > -1 ? parseInt(process.argv[iNum + 1], 10) : null;

  let archivos = [];
  for (const a of args) {
    if (fs.statSync(a).isDirectory()) {
      archivos.push(...fs.readdirSync(a).filter(f => f.endsWith('.epub')).map(f => path.join(a, f)));
    } else {
      archivos.push(a);
    }
  }
  archivos.sort((a, b) => (numeroDe(a) || 0) - (numeroDe(b) || 0));

  for (const archivo of archivos) {
    const numero = forzado || numeroDe(archivo);
    if (!numero) { console.error(`✗ ${path.basename(archivo)}: no pude sacar el número (pasá --numero)`); continue; }
    const kb = (fs.statSync(archivo).size / 1024).toFixed(0);
    if (DRY) { console.log(`(dry) #${numero} ← ${path.basename(archivo)} · ${kb} KB`); continue; }
    try {
      const { url, bytes } = await subir(archivo);
      const j = await registrar(numero, url, bytes);
      console.log(`✓ #${numero} · ${kb} KB · registrados: ${(j.epubs || []).length}`);
    } catch (e) {
      console.error(`✗ #${numero}: ${e.message}`);
    }
  }
})();

function numeroDe(archivo) {
  // El último número del nombre, no el primero: "revista-421-17.epub" es el 17.
  const m = path.basename(archivo, '.epub').match(/(\d+)(?!.*\d)/);
  return m ? parseInt(m[1], 10) : null;
}
