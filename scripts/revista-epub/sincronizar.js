#!/usr/bin/env node
/**
 * Genera el EPUB de los números de la revista que todavía no lo tienen.
 *
 * Es idempotente y sin estado propio: pregunta qué números existen (la página
 * de Ghost + el store del gate, que es donde vive el número gateado) y qué
 * números ya tienen EPUB (/api/revista/estado), y convierte la diferencia. Se
 * puede correr las veces que sea; si no falta ninguno, no hace nada.
 *
 * Por eso corre solo: lo dispara el workflow revista-epub.yml cada 6 horas, así
 * subir un número nuevo a Ghost es lo único que hay que hacer a mano.
 *
 * Uso:
 *   node scripts/revista-epub/sincronizar.js           # lo que falte
 *   node scripts/revista-epub/sincronizar.js --dry     # sólo dice qué haría
 *   node scripts/revista-epub/sincronizar.js --numero 19 --forzar   # rehace uno
 *
 * Variables (en CI son secrets; en local salen de 421-web/.env):
 *   GHOST_ADMIN_API_KEY   para leer el store privado y subir el archivo
 *   REVISTA_KEY           para registrar el epub en el webhook
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const AQUI = __dirname;
const GHOST = process.env.GHOST_URL || 'https://421bn.ghost.io';
const WEBHOOK = process.env.WEBHOOK_URL || 'https://webhook-hreflang.onrender.com';
const CONTENT_KEY = process.env.GHOST_CONTENT_KEY || '420da6f85b5cc903b347de9e33';
const DRY = process.argv.includes('--dry');
const FORZAR = process.argv.includes('--forzar');
const soloNum = process.argv.indexOf('--numero') > -1
  ? parseInt(process.argv[process.argv.indexOf('--numero') + 1], 10) : null;

// En CI las claves vienen por env; en local, del .env de siempre.
function desdeEnvLocal(nombre) {
  if (process.env[nombre]) return process.env[nombre].trim();
  try {
    const txt = fs.readFileSync(path.join(AQUI, '..', '..', '.env'), 'utf8');
    const m = txt.match(new RegExp(`^\\s*${nombre}\\s*=\\s*(.*)$`, 'm'));
    return m ? m[1].replace(/^["']|["']$/g, '').trim() : '';
  } catch (e) { return ''; }
}
const ADMIN_KEY = desdeEnvLocal('GHOST_ADMIN_API_KEY');
const REVISTA_KEY = desdeEnvLocal('REVISTA_KEY') || desdeEnvLocal('EMAILS_RUN_KEY');

function jwt() {
  const [kid, secret] = ADMIN_KEY.split(':');
  const b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const h = b({ alg: 'HS256', typ: 'JWT', kid });
  const p = b({ iat: now, exp: now + 300, aud: '/admin/' });
  return `${h}.${p}.${crypto.createHmac('sha256', Buffer.from(secret, 'hex')).update(`${h}.${p}`).digest('base64url')}`;
}

const admin = async (ruta) => {
  const r = await fetch(`${GHOST}/ghost/api/admin${ruta}`, {
    headers: { Authorization: `Ghost ${jwt()}`, 'Accept-Version': 'v5.0' }
  });
  if (!r.ok) throw new Error(`Ghost ${r.status} en ${ruta}`);
  return r.json();
};

// --- Qué números existen -----------------------------------------------------
// Los liberados traen su PDF en el HTML de la página; el gateado no lo trae a
// propósito (esa es toda la gracia del gate), así que su URL se busca en el
// store privado, que es donde la guarda revista-gate.js.
async function numerosDisponibles() {
  const r = await fetch(`${GHOST}/ghost/api/content/pages/slug/revista-421/?key=${CONTENT_KEY}&formats=html`,
    { headers: { 'Accept-Version': 'v5.0' } });
  if (!r.ok) throw new Error(`Content API ${r.status}`);
  const html = (await r.json()).pages[0].html || '';
  const issues = new Map();

  // Cada file card tiene el PDF y, cerca, el "#N" del título de la edición.
  const bloques = html.split(/<h2/i);
  for (const b of bloques) {
    const pdf = (b.match(/https:\/\/[^"'<> ]+\.pdf/) || [])[0];
    const num = (b.match(/#\s*(\d{1,3})/) || [])[1];
    if (pdf && num) issues.set(parseInt(num, 10), pdf);
  }

  try {
    const st = await admin('/pages/slug/revista-gate-store/');
    const store = JSON.parse(st.pages[0].codeinjection_foot || '{}');
    if (store.gated && store.gated.numero && store.gated.node && store.gated.node.src) {
      issues.set(store.gated.numero, store.gated.node.src);
    }
  } catch (e) {
    console.error(`  (no pude leer el store del gate: ${e.message})`);
  }
  return issues;
}

async function yaTienenEpub() {
  const r = await fetch(`${WEBHOOK}/api/revista/estado`);
  if (!r.ok) throw new Error(`webhook ${r.status}`);
  const d = await r.json();
  return new Set((d.epubs || []).map(Number));
}

async function bajar(url, destino) {
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) throw new Error(`descarga ${r.status}`);
  fs.writeFileSync(destino, Buffer.from(await r.arrayBuffer()));
}

(async () => {
  if (!ADMIN_KEY || !REVISTA_KEY) {
    console.error('Faltan GHOST_ADMIN_API_KEY o REVISTA_KEY');
    process.exit(1);
  }
  const [issues, conEpub] = await Promise.all([numerosDisponibles(), yaTienenEpub()]);
  let faltan = [...issues.keys()].filter(n => FORZAR || !conEpub.has(n)).sort((a, b) => a - b);
  if (soloNum) faltan = faltan.filter(n => n === soloNum);

  console.log(`${issues.size} números en la página · ${conEpub.size} con epub · faltan ${faltan.length}`);
  if (!faltan.length) return;
  if (DRY) { console.log('(dry) haría: ' + faltan.map(n => '#' + n).join(', ')); return; }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'revista-'));
  let hechos = 0;
  for (const numero of faltan) {
    const pdf = path.join(tmp, `revista-${numero}.pdf`);
    const epub = path.join(tmp, `revista-421-${numero}.epub`);
    try {
      await bajar(issues.get(numero), pdf);
      execFileSync('python3', [path.join(AQUI, 'pdf-a-epub.py'), pdf, '--numero', String(numero), '--salida', epub],
        { stdio: 'inherit' });
      execFileSync('node', [path.join(AQUI, 'publicar-epub.js'), epub, '--numero', String(numero)],
        { stdio: 'inherit', env: { ...process.env, REVISTA_KEY, GHOST_ADMIN_API_KEY: ADMIN_KEY } });
      hechos++;
    } catch (e) {
      console.error(`✗ #${numero}: ${e.message}`);
    } finally {
      for (const f of [pdf, epub]) { try { fs.unlinkSync(f); } catch (x) {} }
    }
  }
  try { fs.rmdirSync(tmp); } catch (e) {}
  console.log(`listo: ${hechos}/${faltan.length}`);
  if (hechos < faltan.length) process.exit(1);
})();
