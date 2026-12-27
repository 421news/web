'use strict';

// Checkouts de MercadoPago abandonados (2026-10-07).
//
// Por qué existe: en 90 días se crearon 86 checkouts de MP y 25 quedaron sin autorizar. Es gente
// que ya eligió plan, dejó nombre y mail y llegó a la pantalla de pago: se cayó adentro de MP
// (sesión, tarjeta, se cortó). Un mail con el link directo al checkout donde quedó recupera una
// parte sin tener que volver a empezar.
//
// Reglas:
//   · Sólo checkouts `pending` creados hace entre 3 horas y 3 días (antes de 3 h todavía pueden
//     estar pagando; después de 3 días el mail llega descolgado).
//   · Nunca a quien ya paga: ni con otra preapproval de MP autorizada/pausada/cancelada, ni como
//     miembro paid o comped en Ghost.
//   · UN mail por persona, nunca más (el store guarda el mail, no el checkout: si abandonó dos
//     veces, igual recibe uno solo). Tope de 10 por corrida.
//   · Resumen a admin@ cuando se mandó algo.
// Mismo patrón que cobros-rechazados.js (store en una página draft de Ghost, Resend). Apagar con
// env CHECKOUTS=off. Preview sin mandar: GET /api/checkouts/preview?key=EMAILS_RUN_KEY.

const ACTIVO = (process.env.CHECKOUTS || 'on').toLowerCase() !== 'off';
const RESEND = process.env.RESEND_API_KEY || '';
const MP_TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN || '';
const FROM = process.env.CHECKOUTS_FROM || '🌐 421 <admin@421.news>';
const COPIA = (process.env.CHECKOUTS_COPIA || 'admin@421.news').split(',').map(s => s.trim()).filter(Boolean);
const STORE_SLUG = 'checkouts-store';
const CADA_MS = 6 * 60 * 60 * 1000;
const DESDE_H = 3, HASTA_H = Number(process.env.CHECKOUTS_HASTA_H) || 72;   // el env sólo para probar con más historia
const TOPE_POR_CORRIDA = 10;
const SUSCRIBITE = 'https://www.421.news/es/suscribite/';

let deps = null;
let store = null;
function init(d) { deps = d; }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// --- Store (página draft, mismo patrón que cobros) ---
async function loadStore() {
  try {
    const data = await deps.ghostRequest('GET', `/ghost/api/admin/pages/slug/${STORE_SLUG}/`);
    const page = data && data.pages && data.pages[0];
    const obj = page && page.codeinjection_foot ? JSON.parse(page.codeinjection_foot) : null;
    if (obj && obj.avisados) { store = obj; return store; }
  } catch (e) { /* 404 = primera vez */ }
  store = { v: 1, avisados: {} };
  return store;
}
async function saveStore() {
  const blob = JSON.stringify(store);
  let page = null;
  try {
    const data = await deps.ghostRequest('GET', `/ghost/api/admin/pages/slug/${STORE_SLUG}/`);
    page = data && data.pages && data.pages[0];
  } catch (e) {
    if (!/404/.test(e.message)) { console.error(`[checkouts] store ilegible (${e.message}) — no escribo`); return; }
  }
  if (page) {
    await deps.ghostRequest('PUT', `/ghost/api/admin/pages/${page.id}/`, { pages: [{ codeinjection_foot: blob, updated_at: page.updated_at }] });
  } else {
    await deps.ghostRequest('POST', '/ghost/api/admin/pages/', {
      pages: [{ title: 'Checkouts abandonados store (interno — no publicar)', slug: STORE_SLUG, status: 'draft', codeinjection_foot: blob }]
    });
  }
}

// --- MercadoPago ---
async function mp(path) {
  try {
    const r = await fetch('https://api.mercadopago.com' + path, { headers: { Authorization: `Bearer ${MP_TOKEN}` }, signal: AbortSignal.timeout(15000) });
    return r.ok ? r.json() : null;
  } catch (e) { return null; }
}
// MP rechaza el external_reference si trae un email a la vista (400 invalid_field_content, desde oct-2026):
// las altas nuevas lo guardan en base64url; las viejas siguen en JSON plano.
const parseRef = s => JSON.parse(!s ? '{}' : s[0] === '{' ? s : Buffer.from(s, 'base64url').toString());
const refDe = s => { try { const o = parseRef(s.external_reference); return { email: (o.email || '').toLowerCase().trim(), nombre: o.name || '' }; } catch (e) { return { email: '', nombre: '' }; } };

// Todas las preapprovals recientes (deduplicadas por id: MP repite ids entre páginas).
async function preapprovals() {
  const vistas = new Map();
  for (let off = 0; off < 3000; off += 100) {
    const r = await mp(`/preapproval/search?limit=100&offset=${off}&sort=date_created:desc`);
    const res = (r && r.results) || [];
    res.forEach(s => vistas.set(s.id, s));
    if (res.length < 100) break;
    // Alcanza con lo de los últimos ~60 días para saber quién ya pagó por MP alguna vez reciente.
    if (new Date(res[res.length - 1].date_created) < new Date(Date.now() - Math.max(60, HASTA_H / 24 + 30) * 86400000)) break;
    await sleep(150);
  }
  return [...vistas.values()];
}

async function pagaEnGhost(email) {
  try {
    const d = await deps.ghostRequest('GET', `/ghost/api/admin/members/?limit=1&fields=status&filter=${encodeURIComponent(`email:'${email.replace(/'/g, '')}'`)}`);
    const m = d && d.members && d.members[0];
    return !!m && (m.status === 'paid' || m.status === 'comped');
  } catch (e) { return true; }   // ante la duda, no se escribe
}

// --- Mail ---
async function mandar(to, subject, html) {
  if (!RESEND) { console.error(`[checkouts] sin RESEND_API_KEY — no mando: ${subject}`); return false; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to, reply_to: 'admin@421.news', subject, html })
  });
  if (!r.ok) { console.error(`[checkouts] Resend ${r.status}: ${(await r.text()).slice(0, 200)}`); return false; }
  return true;
}

// Tono de servicio: algo quedó a mitad de camino y acá está el link para terminarlo.
function mailAbandono(c) {
  return {
    subject: 'Tu suscripción a 421 quedó a mitad de camino',
    html: [
      `<p>Hola${c.nombre ? ' ' + c.nombre.split(' ')[0] : ''},</p>`,
      `<p>Empezaste a suscribirte a 421 por MercadoPago, pero el pago no llegó a completarse. Pasa seguido: se corta la sesión de MercadoPago, la tarjeta pide una validación o simplemente quedó la pestaña abierta.</p>`,
      `<p>Si querés terminarlo, este link te lleva directo al paso donde quedaste:</p>`,
      `<p><a href="${c.link}" style="display:inline-block;background:#fcd221;color:#1a1a1a;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:999px">Completar la suscripción</a></p>`,
      `<p><strong>¿MercadoPago te dio error?</strong> Puede ser que el mail que pusiste no sea el de tu cuenta de MercadoPago. En ese caso, <a href="${SUSCRIBITE}">empezá de nuevo acá</a> con el mail que usás en MercadoPago.</p>`,
      `<p>Las notas de 421 no tienen paywall y a cada colaborador se le paga por su trabajo. Las dos cosas dependen de los suscriptores.</p>`,
      `<p>Si tuviste algún problema con el pago, respondé este mail y lo vemos.</p>`,
      `<p>Juan Ruocco</p>`
    ].join('\n')
  };
}

// --- Corrida ---
async function correr({ dry = false } = {}) {
  if (!ACTIVO) return { activo: false };
  if (!MP_TOKEN) return { error: 'sin MERCADOPAGO_ACCESS_TOKEN' };
  await loadStore();
  const todas = await preapprovals();
  const yaPagaron = new Set();
  todas.filter(s => ['authorized', 'paused', 'cancelled'].includes(s.status)).forEach(s => {
    const e = refDe(s).email || (s.payer_email || '').toLowerCase(); if (e) yaPagaron.add(e);
  });
  const ahora = Date.now();
  const candidatos = [];
  const vistos = new Set();
  for (const s of todas) {
    if (s.status !== 'pending') continue;
    const horas = (ahora - new Date(s.date_created).getTime()) / 3600000;
    if (horas < DESDE_H || horas > HASTA_H) continue;
    const { email, nombre } = refDe(s);
    if (!email || /@(example|test)\./.test(email) || vistos.has(email)) continue;
    vistos.add(email);
    if (yaPagaron.has(email) || store.avisados[email]) continue;
    candidatos.push({ email, nombre, id: s.id, creado: s.date_created, link: s.init_point || SUSCRIBITE, monto: `${(s.auto_recurring || {}).transaction_amount || ''} ${(s.auto_recurring || {}).currency_id || ''}`.trim() });
  }
  const aAvisar = [];
  for (const c of candidatos) { if (!(await pagaEnGhost(c.email))) aAvisar.push(c); await sleep(120); }

  if (dry) return { dry: true, pendientesEnVentana: candidatos.length, aAvisar: aAvisar.length, detalle: aAvisar.map(c => ({ email: c.email, creado: c.creado, monto: c.monto, conLinkDirecto: c.link !== SUSCRIBITE })) };
  if (aAvisar.length > TOPE_POR_CORRIDA) {
    console.error(`[checkouts] ABORT: ${aAvisar.length} > tope ${TOPE_POR_CORRIDA} — nada enviado`);
    return { abortado: true, aAvisar: aAvisar.length };
  }
  let enviados = 0;
  const avisados = [];
  for (const c of aAvisar) {
    const m = mailAbandono(c);
    if (await mandar([c.email], m.subject, m.html)) {
      store.avisados[c.email] = new Date().toISOString();
      enviados++; avisados.push(c);
      console.log(`[checkouts] avisado ${c.email}`);
    }
    await sleep(400);
  }
  if (enviados) {
    await saveStore();
    await mandar(COPIA, `Checkouts abandonados: ${enviados} aviso${enviados === 1 ? '' : 's'}`,
      `<p><strong>Se escribió a ${enviados} persona${enviados === 1 ? '' : 's'} que dejaron el pago de MercadoPago a mitad de camino.</strong></p><ul>${avisados.map(c => `<li>${c.nombre || '—'} · ${c.email} · ${c.monto} · empezó ${String(c.creado).slice(0, 16).replace('T', ' ')}</li>`).join('')}</ul>`);
  }
  console.log(`[checkouts] ${candidatos.length} pendientes en ventana · ${enviados} avisados`);
  return { pendientesEnVentana: candidatos.length, enviados };
}

function cron() {
  if (!ACTIVO) { console.log('[checkouts] CHECKOUTS=off — apagado'); return; }
  setTimeout(() => {
    correr().catch(e => console.error(`[checkouts] ${e.message}`));
    setInterval(() => correr().catch(e => console.error(`[checkouts] ${e.message}`)), CADA_MS);
  }, 5 * 60 * 1000);
}

function estado() { return { activo: ACTIVO, avisados: store ? Object.keys(store.avisados).length : null, mp: !!MP_TOKEN, resend: !!RESEND }; }

module.exports = { init, cron, correr, estado };
