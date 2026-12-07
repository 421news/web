'use strict';

// Aviso de cobro rechazado (2026-09-21).
//
// Por qué existe: de 98 personas que dejaron de pagar, **41 se fueron por un
// cobro que rebotó** (casi siempre por fondos insuficientes), no por una
// decisión. Nadie se enteraba: el miembro sigue viéndose como suscriptor hasta
// que la pasarela se rinde, semanas después. Un mail a tiempo recupera plata
// que ya estaba ganada.
//
// Mira los dos canales, porque el problema es el mismo y el aviso también:
//   · MercadoPago: preapproval autorizada o pausada cuya ÚLTIMA factura salió
//     rechazada. MP reintenta unos 10 días antes de rendirse: ahí está la
//     ventana para avisar.
//   · Stripe: suscripción en `past_due` o `unpaid`. El miembro figura `paid`
//     igual, así que no aparece en ningún conteo.
//
// Se avisa UNA vez por incidente (con reintento a los 14 días si sigue caído) y
// se manda un resumen a admin@. Apagar con env COBROS=off.

const https = require('https');

// MP rechaza el external_reference si trae un email a la vista (400 invalid_field_content, desde oct-2026):
// las altas nuevas lo guardan en base64url; las viejas siguen en JSON plano.
const parseRef = s => JSON.parse(!s ? '{}' : s[0] === '{' ? s : Buffer.from(s, 'base64url').toString());
const ACTIVO = (process.env.COBROS || 'on').toLowerCase() !== 'off';
const RESEND = process.env.RESEND_API_KEY || '';
const MP_TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN || '';
const FROM = process.env.COBROS_FROM || '🌐 421 <admin@421.news>';
const COPIA = (process.env.COBROS_COPIA || 'admin@421.news').split(',').map(s => s.trim()).filter(Boolean);
const STORE_SLUG = 'cobros-store';
const CADA_MS = 12 * 60 * 60 * 1000;      // dos veces por día alcanza: MP reintenta durante días
const REAVISO_DIAS = 14;                  // si sigue caído, se insiste una vez
const TOPE_POR_CORRIDA = 15;              // guarda contra un error de la API que "encuentre" 200 caídos
// Un cobro que rebotó hace meses no se recupera con un mail de "no pudimos
// cobrarte": esa sub está muerta hace rato y el aviso llega descolgado. Esos
// casos van igual en el resumen a admin@, que es donde hay que decidir.
const VENTANA_DIAS = 30;
const MI_SUSCRIPCION = 'https://www.421.news/es/mi-suscripcion/';
const MP_SUSCRIPCIONES = 'https://www.mercadopago.com.ar/subscriptions';

let deps = null;
let store = null;

function init(d) { deps = d; }

// --- Store (página draft, mismo patrón que los demás) ---
async function loadStore(force) {
  if (store && !force) return store;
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
    if (!/404/.test(e.message)) { console.error(`[cobros] store ilegible (${e.message}) — no escribo`); return; }
  }
  if (page) {
    await deps.ghostRequest('PUT', `/ghost/api/admin/pages/${page.id}/`, {
      pages: [{ codeinjection_foot: blob, updated_at: page.updated_at }]
    });
  } else {
    await deps.ghostRequest('POST', '/ghost/api/admin/pages/', {
      pages: [{ title: 'Cobros rechazados store (interno — no publicar)', slug: STORE_SLUG, status: 'draft', codeinjection_foot: blob }]
    });
    console.log('[cobros] store creado');
  }
}

// --- MercadoPago ---
function mp(path) {
  return new Promise((resolve) => {
    https.get({ hostname: 'api.mercadopago.com', path, headers: { Authorization: `Bearer ${MP_TOKEN}` } }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { resolve(null); } });
    }).on('error', () => resolve(null));
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function emailDePagos(payerId) {
  if (!payerId) return '';
  const r = await mp(`/v1/payments/search?payer.id=${payerId}&sort=date_created&criteria=desc&limit=5`);
  const p = ((r && r.results) || []).find(x => x.payer && x.payer.email);
  return p ? p.payer.email.toLowerCase().trim() : '';
}

async function caidosMP() {
  const fuera = [];
  for (const estado of ['authorized', 'paused']) {
    let offset = 0, total = 0;
    do {
      const r = await mp(`/preapproval/search?status=${estado}&limit=100&offset=${offset}`);
      if (!r || !r.results) break;
      total = (r.paging && r.paging.total) || 0;
      for (const s of r.results) {
        // Sin cobros no hay nada que recuperar: es un checkout que nunca prendió.
        if (!s.summarized || !s.summarized.charged_quantity) continue;
        const f = await mp(`/authorized_payments/search?preapproval_id=${s.id}&limit=12&offset=0`);
        await sleep(90);
        const facturas = (f && f.results) || [];
        if (!facturas.length) continue;
        facturas.sort((a, b) => String(a.debit_date).localeCompare(String(b.debit_date)));
        const ultima = facturas[facturas.length - 1];
        const pago = ultima.payment || {};
        if (pago.status !== 'rejected') continue;
        let email = '';
        try { email = (parseRef(s.external_reference).email || '').toLowerCase().trim(); } catch (e) {}
        // Las subs viejas no traen el mail en la referencia, pero los pagos del pagador sí (2026-10-21).
        if (!email) email = (s.payer_email || '').toLowerCase().trim() || await emailDePagos(s.payer_id);
        fuera.push({
          canal: 'MercadoPago',
          email,
          nombre: `${s.payer_first_name || ''} ${s.payer_last_name || ''}`.trim(),
          id: `mp-${ultima.id}`,
          motivo: pago.status_detail || 'rechazado',
          monto: `${(s.auto_recurring || {}).transaction_amount || ''} ${(s.auto_recurring || {}).currency_id || ''}`.trim(),
          desde: String(ultima.debit_date || '').slice(0, 10),
          reintento: String(ultima.next_retry_date || '').slice(0, 10)
        });
      }
      offset += 100;
    } while (offset < total);
  }
  return fuera;
}

// --- Stripe, vista desde Ghost ---
async function caidosStripe() {
  const fuera = [];
  let page = 1, pages = 1;
  do {
    const data = await deps.ghostRequest('GET', `/ghost/api/admin/members/?filter=${encodeURIComponent('status:paid')}&include=subscriptions&limit=100&page=${page}`);
    for (const m of (data.members || [])) {
      const mala = (m.subscriptions || []).find(s => ['past_due', 'unpaid'].includes(s.status));
      if (!mala) continue;
      fuera.push({
        canal: 'Stripe',
        email: (m.email || '').toLowerCase(),
        nombre: m.name || '',
        id: `stripe-${mala.id}-${String(mala.current_period_end || '').slice(0, 10)}`,
        motivo: mala.status,
        monto: mala.price ? `${(mala.price.amount || 0) / 100} ${(mala.price.currency || '').toUpperCase()}` : '',
        desde: String(mala.current_period_end || '').slice(0, 10),
        reintento: ''
      });
    }
    pages = (data.meta && data.meta.pagination && data.meta.pagination.pages) || 1;
    page++;
  } while (page <= pages);
  return fuera;
}

// --- Mail ---
async function mandar(to, subject, html) {
  if (!RESEND) { console.error(`[cobros] sin RESEND_API_KEY — no mando: ${subject}`); return false; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to, reply_to: 'admin@421.news', subject, html })
  });
  if (!r.ok) { console.error(`[cobros] Resend ${r.status}: ${(await r.text()).slice(0, 200)}`); return false; }
  return true;
}

// El tono es de servicio, no de venta: avisar que algo falló y cómo arreglarlo.
// Nada de despedirse ni de hablar de dar de baja.
function mailAlSuscriptor(c) {
  const donde = c.canal === 'MercadoPago'
    ? `<p>Se arregla desde <a href="${MP_SUSCRIPCIONES}">tus suscripciones en MercadoPago</a>: ahí podés actualizar el medio de pago. MercadoPago vuelve a intentar el cobro solo durante unos días.</p>`
    : `<p>Se arregla actualizando la tarjeta desde <a href="${MI_SUSCRIPCION}">tu cuenta en 421</a>. Stripe vuelve a intentar el cobro solo durante unos días.</p>`;
  return {
    subject: 'No pudimos cobrar tu suscripción a 421',
    html: [
      `<p>Hola${c.nombre ? ' ' + c.nombre.split(' ')[0] : ''},</p>`,
      `<p>Te escribimos por algo puntual: <strong>el último cobro de tu suscripción no pasó</strong>. Suele ser una tarjeta vencida, un límite o saldo insuficiente en el momento del débito.</p>`,
      donde,
      `<p>Mientras tanto seguís teniendo acceso. Si no llega a cobrarse, la suscripción se corta sola y no queremos que te pase sin enterarte.</p>`,
      `<p>Si preferís que lo veamos nosotros, respondé este mail y lo resolvemos.</p>`,
      `<p>Gracias por bancar 421.</p>`,
      `<p>Juan Ruocco</p>`
    ].join('\n')
  };
}

function mailAdmin(nuevos, sinEmail, viejos) {
  const fila = c => `<li>${c.nombre || '—'} · ${c.email || '<em>sin email en la suscripción</em>'} · ${c.canal} · ${c.motivo} · desde ${c.desde}${c.monto ? ' · ' + c.monto : ''}</li>`;
  return {
    subject: `Cobros rechazados: ${nuevos.length} aviso${nuevos.length === 1 ? '' : 's'}`,
    html: [
      `<p><strong>Se avisó a ${nuevos.length} persona${nuevos.length === 1 ? '' : 's'} con el cobro caído.</strong></p>`,
      '<ul>' + nuevos.map(fila).join('') + '</ul>',
      sinEmail.length
        ? `<p><strong>${sinEmail.length} no se pudieron avisar</strong> porque su suscripción de MercadoPago no trae el mail:</p><ul>${sinEmail.map(fila).join('')}</ul>`
        : '',
      viejos.length
        ? `<p><strong>${viejos.length} con el cobro caído hace más de ${VENTANA_DIAS} días.</strong> No se les escribe porque el aviso llegaría descolgado, pero siguen figurando como suscriptores:</p><ul>${viejos.map(fila).join('')}</ul>`
        : ''
    ].join('\n')
  };
}

// --- Corrida ---
async function correr({ dry = false } = {}) {
  if (!ACTIVO) return { activo: false };
  await loadStore(true);

  const [mpCaidos, stripeCaidos] = await Promise.all([
    MP_TOKEN ? caidosMP() : Promise.resolve([]),
    caidosStripe()
  ]);
  const todos = [...mpCaidos, ...stripeCaidos];

  const ahora = Date.now();
  const reciente = c => c.desde && (ahora - new Date(c.desde).getTime()) < VENTANA_DIAS * 86400000;
  const viejos = todos.filter(c => !reciente(c));
  const nuevos = todos.filter(c => {
    if (!c.email || !reciente(c)) return false;
    // Un incidente que antes salió "sin email" ya fue al resumen de admin (y se gestionó a mano):
    // que el mail ahora aparezca no lo vuelve nuevo.
    if (store.avisados[`admin|${c.id}`]) return false;
    const antes = store.avisados[`${c.email}|${c.id}`];
    return !antes || (ahora - new Date(antes).getTime()) > REAVISO_DIAS * 86400000;
  });
  const sinEmail = todos.filter(c => !c.email && reciente(c));

  if (dry) return { dry: true, caidos: todos.length, aAvisar: nuevos.length, sinEmail: sinEmail.length, viejos: viejos.length, detalle: todos };

  if (nuevos.length > TOPE_POR_CORRIDA) {
    console.error(`[cobros] ABORT: ${nuevos.length} avisos > tope ${TOPE_POR_CORRIDA} — nada enviado`);
    return { abortado: true, caidos: todos.length };
  }

  let enviados = 0;
  for (const c of nuevos) {
    const m = mailAlSuscriptor(c);
    if (await mandar([c.email], m.subject, m.html)) {
      store.avisados[`${c.email}|${c.id}`] = new Date().toISOString();
      enviados++;
      console.log(`[cobros] avisado ${c.email} (${c.canal}, ${c.motivo})`);
    }
    await sleep(400);
  }
  // Limpieza: un incidente de hace meses ya no sirve de nada en el store.
  for (const [k, v] of Object.entries(store.avisados)) {
    if (ahora - new Date(v).getTime() > 180 * 86400000) delete store.avisados[k];
  }
  if (enviados) await saveStore();

  // El resumen a admin@ sale sólo cuando hay algo NUEVO. Los caídos viejos y los
  // que no tienen mail siguen apareciendo corrida tras corrida: mandarlos todos
  // los días sería el mismo mail repetido, que es lo que vinimos a sacar.
  const sinEmailNuevos = sinEmail.filter(c => {
    const k = `admin|${c.id}`;
    const antes = store.avisados[k];
    if (antes && (ahora - new Date(antes).getTime()) < REAVISO_DIAS * 86400000) return false;
    store.avisados[k] = new Date().toISOString();
    return true;
  });
  if (enviados || sinEmailNuevos.length) {
    const r = mailAdmin(nuevos.slice(0, enviados), sinEmailNuevos, viejos);
    await mandar(COPIA, r.subject, r.html);
    await saveStore();
  }
  console.log(`[cobros] ${todos.length} caídos · ${enviados} avisados · ${sinEmail.length} sin email`);
  return { caidos: todos.length, enviados, sinEmail: sinEmail.length };
}

function cron() {
  if (!ACTIVO) { console.log('[cobros] COBROS=off — apagado'); return; }
  setTimeout(() => {
    correr().catch(e => console.error(`[cobros] ${e.message}`));
    setInterval(() => correr().catch(e => console.error(`[cobros] ${e.message}`)), CADA_MS);
  }, 3 * 60 * 1000);   // no en el arranque: primero que el servicio termine de levantar
}

function estado() {
  return { activo: ACTIVO, avisados: store ? Object.keys(store.avisados).length : null, mp: !!MP_TOKEN, resend: !!RESEND };
}

module.exports = { init, cron, correr, estado };
