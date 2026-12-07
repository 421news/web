'use strict';

// Avisos de altas y bajas (2026-09-19) — UN mail por evento, uno solo.
//
// Antes cada evento avisaba distinto según por dónde entrara:
//   · alta por Stripe  → 3 mails (Ghost a admin@, el de EmailJS de Gian, y Stripe al equipo)
//   · alta por MP      → 1 mail, y de MercadoPago, sólo al dueño de la cuenta
//   · registro gratis  → 1 mail de Ghost a admin@ (y a los demás Administrators)
// Acá el criterio es uno: se mira el ESTADO EN GHOST, que es donde terminan los dos
// canales, y de ahí sale un único mail por evento a admin@421.news.
//
// Es polling, no webhook: Ghost no deja registrar webhooks por API y así funciona
// igual para MercadoPago, para Stripe y para un cambio hecho a mano en el Admin.
//
// Para apagarlo: env AVISOS=off.

const DESTINO = (process.env.AVISOS_TO || 'admin@421.news').split(',').map(s => s.trim()).filter(Boolean);
const FROM = process.env.AVISOS_FROM || '🌐 421 <avisos@421.news>';
const RESEND = process.env.RESEND_API_KEY || '';
const ACTIVO = (process.env.AVISOS || 'on').toLowerCase() !== 'off';
const STORE_SLUG = 'avisos-store';
const CADA_MS = 5 * 60 * 1000;
const ADMIN = 'https://421bn.ghost.io/ghost/#/members/';
// Si de golpe aparecen más de esto, es una importación o un arreglo masivo, no gente
// suscribiéndose: se manda un solo mail resumen en vez de 40.
const TOPE_INDIVIDUALES = 8;
const ES_TEST = email => /@421-test\.invalid$/i.test(String(email || ''));

let deps = null;
let store = null;

function init(d) { deps = d; }

async function loadStore(force) {
  if (store && !force) return store;
  try {
    const data = await deps.ghostRequest('GET', `/ghost/api/admin/pages/slug/${STORE_SLUG}/`);
    const page = data && data.pages && data.pages[0];
    if (page && page.codeinjection_foot) {
      const obj = JSON.parse(page.codeinjection_foot);
      if (obj && Array.isArray(obj.pagos)) { store = obj; return store; }
    }
  } catch (e) { /* 404 = primera vez */ }
  store = null;
  return store;
}

async function saveStore() {
  const blob = JSON.stringify(store);
  let page = null;
  try {
    const data = await deps.ghostRequest('GET', `/ghost/api/admin/pages/slug/${STORE_SLUG}/`);
    page = data && data.pages && data.pages[0];
  } catch (e) {
    // Sólo un 404 significa "no existe": tratar un timeout como 404 duplicaría el store.
    if (!/404/.test(e.message)) { console.error(`[avisos] store ilegible (${e.message}) — no escribo`); return; }
  }
  if (page) {
    await deps.ghostRequest('PUT', `/ghost/api/admin/pages/${page.id}/`, {
      pages: [{ codeinjection_foot: blob, updated_at: page.updated_at }]
    });
  } else {
    await deps.ghostRequest('POST', '/ghost/api/admin/pages/', {
      pages: [{ title: 'Avisos store (interno — no publicar)', slug: STORE_SLUG, status: 'draft', codeinjection_foot: blob }]
    });
    console.log('[avisos] store creado');
  }
}

// --- Lectura del estado ---

async function miembrosQuePagan() {
  const out = [];
  let page = 1, pages = 1;
  do {
    const data = await deps.ghostRequest(
      'GET',
      `/ghost/api/admin/members/?filter=${encodeURIComponent('status:-free')}&include=labels,tiers,subscriptions&limit=100&page=${page}`
    );
    for (const m of (data.members || [])) out.push(m);
    pages = (data.meta && data.meta.pagination && data.meta.pagination.pages) || 1;
    page++;
  } while (page <= pages);
  return out;
}

// Stripe = tiene una suscripción activa de verdad (>$0). Los de MercadoPago figuran
// comped porque el cobro es externo a Ghost.
function canalDe(m) {
  const stripe = (m.subscriptions || []).some(s => ['active', 'trialing', 'past_due'].includes(s.status) && s.price && s.price.amount > 0);
  return stripe ? 'Stripe' : 'MercadoPago';
}
function periodoDe(m) {
  const sub = (m.subscriptions || []).find(s => s.price && s.price.interval);
  if (sub) return sub.price.interval === 'year' ? 'anual' : 'mensual';
  const labels = (m.labels || []).map(l => (l.slug || '').toLowerCase());
  if (labels.includes('anual')) return 'anual';
  if (labels.includes('mensual')) return 'mensual';
  return '';
}
const quien = m => (m.name && m.name.trim()) || m.email;

// --- Mail ---

async function mandar(subject, html) {
  if (!RESEND) { console.error(`[avisos] sin RESEND_API_KEY — no mando: ${subject}`); return false; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: DESTINO, subject, html })
  });
  if (!r.ok) {
    console.error(`[avisos] Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return false;
  }
  console.log(`[avisos] enviado: ${subject}`);
  return true;
}

const fila = (k, v) => `<p style="margin:2px 0"><strong>${k}:</strong> ${v}</p>`;
const pie = t => `<p style="margin-top:18px;color:#666;font-size:12px">${t}</p>`;

function mailAlta(m, totales) {
  const canal = canalDe(m), per = periodoDe(m);
  return {
    subject: `Alta paga · ${quien(m)} · ${canal}${per ? ' ' + per : ''}`,
    html: [
      `<p><strong>Nueva suscripción paga.</strong></p>`,
      fila('Nombre', m.name || '—'),
      fila('Email', m.email),
      fila('Canal', canal),
      per ? fila('Período', per) : '',
      fila('Ficha', `<a href="${ADMIN}${m.id}">ver en Ghost</a>`),
      pie(`Ahora son ${totales.pagos} suscripciones pagas.`)
    ].join('\n')
  };
}

function mailBaja(prev, totales) {
  return {
    subject: `Baja · ${prev.nombre || prev.email} · ${prev.canal}`,
    html: [
      `<p><strong>Se dio de baja.</strong></p>`,
      fila('Nombre', prev.nombre || '—'),
      fila('Email', prev.email),
      fila('Canal', prev.canal),
      prev.periodo ? fila('Período', prev.periodo) : '',
      fila('Ficha', `<a href="${ADMIN}${prev.id}">ver en Ghost</a>`),
      pie(`Quedan ${totales.pagos} suscripciones pagas.`)
    ].join('\n')
  };
}

function mailRegistro(m, totales) {
  return {
    subject: `Nuevo registro · ${quien(m)}`,
    html: [
      `<p><strong>Se registró alguien nuevo (gratis).</strong></p>`,
      fila('Nombre', m.name || '—'),
      fila('Email', m.email),
      fila('Ficha', `<a href="${ADMIN}${m.id}">ver en Ghost</a>`),
      pie(`Ya son ${totales.registrados} registrados.`)
    ].join('\n')
  };
}

function mailResumen(titulo, items, totales) {
  return {
    subject: `${titulo} (${items.length})`,
    html: [
      `<p><strong>${titulo}: ${items.length} de una.</strong> Van juntos en un mail porque no parecen personas suscribiéndose de a una.</p>`,
      '<ul>' + items.map(t => `<li>${t}</li>`).join('') + '</ul>',
      pie(`${totales.pagos} suscripciones pagas · ${totales.registrados} registrados.`)
    ].join('\n')
  };
}

// --- Ciclo ---

async function revisar() {
  if (!ACTIVO) return;
  await loadStore(true);

  const pagos = (await miembrosQuePagan()).filter(m => !ES_TEST(m.email));
  const totalReg = await deps.ghostRequest('GET', '/ghost/api/admin/members/?limit=1&filter=status:free')
    .then(d => (d.meta && d.meta.pagination && d.meta.pagination.total) || 0).catch(() => 0);
  const totales = { pagos: pagos.length, registrados: totalReg };

  const ahora = pagos.map(m => ({ id: m.id, email: m.email, nombre: m.name || '', canal: canalDe(m), periodo: periodoDe(m) }));

  // Primera corrida: aprende el estado y no manda nada. Sin esto, el primer arranque
  // mandaría un mail por cada uno de los ~240 que ya pagan.
  if (!store) {
    store = { v: 1, pagos: ahora, ultimoRegistro: new Date().toISOString() };
    await saveStore();
    console.log(`[avisos] primera corrida: aprendidos ${ahora.length} pagos, sin avisar`);
    return;
  }

  const previos = new Map(store.pagos.map(p => [p.id, p]));
  const altas = ahora.filter(p => !previos.has(p.id));
  const bajas = store.pagos.filter(p => !ahora.some(a => a.id === p.id));

  // Registros gratis nuevos, por fecha de alta.
  const desde = store.ultimoRegistro || new Date().toISOString();
  let nuevos = [];
  try {
    const d = await deps.ghostRequest(
      'GET',
      `/ghost/api/admin/members/?filter=${encodeURIComponent(`status:free+created_at:>'${desde.replace('T', ' ').slice(0, 19)}'`)}&limit=100&order=${encodeURIComponent('created_at asc')}`
    );
    nuevos = (d.members || []).filter(m => !ES_TEST(m.email));
  } catch (e) { console.error(`[avisos] registros nuevos: ${e.message}`); }

  if (altas.length > TOPE_INDIVIDUALES) {
    const r = mailResumen('Altas pagas', altas.map(a => `${a.nombre || a.email} · ${a.canal}${a.periodo ? ' ' + a.periodo : ''}`), totales);
    await mandar(r.subject, r.html);
  } else {
    for (const a of altas) {
      const m = pagos.find(x => x.id === a.id);
      const mail = mailAlta(m, totales);
      await mandar(mail.subject, mail.html);
    }
  }

  if (bajas.length > TOPE_INDIVIDUALES) {
    const r = mailResumen('Bajas', bajas.map(b => `${b.nombre || b.email} · ${b.canal}`), totales);
    await mandar(r.subject, r.html);
  } else {
    for (const b of bajas) {
      const mail = mailBaja(b, totales);
      await mandar(mail.subject, mail.html);
    }
  }

  if (nuevos.length > TOPE_INDIVIDUALES) {
    const r = mailResumen('Registros nuevos', nuevos.map(n => `${n.name || ''} ${n.email}`.trim()), totales);
    await mandar(r.subject, r.html);
  } else {
    for (const n of nuevos) {
      const mail = mailRegistro(n, totales);
      await mandar(mail.subject, mail.html);
    }
  }

  store.pagos = ahora;
  if (nuevos.length) store.ultimoRegistro = nuevos[nuevos.length - 1].created_at;
  await saveStore();
  if (altas.length || bajas.length || nuevos.length) {
    console.log(`[avisos] ${altas.length} altas · ${bajas.length} bajas · ${nuevos.length} registros`);
  }
}

function cron() {
  if (!ACTIVO) { console.log('[avisos] AVISOS=off — apagado'); return; }
  setTimeout(() => {
    revisar().catch(e => console.error(`[avisos] ${e.message}`));
    setInterval(() => revisar().catch(e => console.error(`[avisos] ${e.message}`)), CADA_MS);
  }, 30 * 1000);
}

function estado() {
  return { activo: ACTIVO, destino: DESTINO, conocidos: store ? store.pagos.length : null, resend: !!RESEND };
}

module.exports = { init, cron, revisar, estado };
