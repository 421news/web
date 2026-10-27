'use strict';

// Mail de regreso a cada baja de MercadoPago (2026-10-21).
//
// Por qué existe: regla del usuario, "a todas las bajas hay que mandarle mail para recuperarlos
// rápido". Hasta acá se hacía a mano por tandas (suscriptores/enviar-regreso-bajas.js) y quedaban
// semanas sin aviso. Este módulo hace lo mismo solo, a las pocas horas de la baja.
//
// Reglas:
//   · Preapprovals `cancelled` o `paused` cuyo último cambio fue hace menos de 3 días.
//   · Nunca a quien sigue pagando: ni con otra preapproval autorizada del mismo pagador o mail,
//     ni `paid` en Ghost (Stripe). Un comped sí recibe: cortó la renovación con el período ya
//     pago, y el mail le dice hasta cuándo tiene acceso.
//   · Si cobros-rechazados.js ya le escribió en los últimos 14 días, no se le escribe: ese aviso
//     ya le pidió que actualice el pago.
//   · UN mail por persona cada 90 días (el store guarda el mail, no la sub). Tope de 10 por corrida.
//   · El mail sale del `external_reference`; si no lo trae, de los pagos del pagador en MP
//     (/v1/payments/search?payer.id=), que sí lo tienen.
//   · Resumen a admin@ cuando se mandó algo.
// Mismo patrón que checkouts-abandonados.js. Apagar con env BAJAS=off.
// Preview sin mandar: GET /api/bajas/preview?key=EMAILS_RUN_KEY.

const ACTIVO = (process.env.BAJAS || 'on').toLowerCase() !== 'off';
const RESEND = (process.env.RESEND_API_KEY || '').trim();
const MP_TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN || process.env.MP_ACCESS_TOKEN || '';
const FROM = process.env.BAJAS_FROM || 'Juan Ruocco <juan@421.news>';
const COPIA = (process.env.BAJAS_COPIA || 'admin@421.news').split(',').map(s => s.trim()).filter(Boolean);
const STORE_SLUG = 'bajas-regreso-store';
const COBROS_SLUG = 'cobros-store';
const CADA_MS = 6 * 60 * 60 * 1000;
const VENTANA_H = Number(process.env.BAJAS_VENTANA_H) || 72;
const REPETIR_DIAS = 90;
const COBRO_RECIENTE_DIAS = 14;
const TOPE_POR_CORRIDA = 10;
const SUSCRIBITE = 'https://www.421.news/es/suscribite/';
const DIA_MS = 86400000;

// Ya mailados a mano el 2026-10-21 (suscriptores/data/envio-*-2026-10-21.json): la primera
// corrida no les vuelve a escribir.
const SEMILLA = {
  fecha: '2026-10-21T18:00:00.000Z',
  emails: ['pedrobelardinelli@gmail.com', 'ezequielleandroorellanaruiz@gmail.com', 'rolobuenosaires@gmail.com',
    'agus.chesa@gmail.com', 'aristidesyamil@outlook.com', 'julian.alves15@yahoo.com.ar', 'enzo.gauna.lapalma@gmail.com',
    'maaeijas@gmail.com', 'nicolas.rodriguezlb@gmail.com', 'gonzalodignani@gmail.com', 'provenzanobruno@gmail.com',
    'raco.crea@gmail.com', 'rocioroo@gmail.com', 'misha.tarris@gmail.com', 'acsome@gmail.com', 'contacto@martinarguello.net',
    'camiloezequielbenitez@gmail.com', 'facundofedericomartin@gmail.com', 'nicolaslevyrenaud@gmail.com',
    'gastonmachado056@gmail.com', 'rafaelmalgor@gmail.com', 'elesedese77@gmail.com', 'schmeerska@gmail.com',
    'ignaciotulio@gmail.com', 'mrnchvs@gmail.com']
};

let deps = null;
let store = null;
function init(d) { deps = d; }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// --- Store (página draft, mismo patrón que checkouts) ---
async function leerPagina(slug) {
  try {
    const data = await deps.ghostRequest('GET', `/ghost/api/admin/pages/slug/${slug}/`);
    const page = data && data.pages && data.pages[0];
    return page && page.codeinjection_foot ? JSON.parse(page.codeinjection_foot) : null;
  } catch (e) { return null; }   // 404 = primera vez
}
async function loadStore() {
  const obj = await leerPagina(STORE_SLUG);
  if (obj && obj.avisados) { store = obj; return store; }
  store = { v: 1, avisados: {} };
  for (const e of SEMILLA.emails) store.avisados[e] = SEMILLA.fecha;
  return store;
}
async function saveStore() {
  const blob = JSON.stringify(store);
  let page = null;
  try {
    const data = await deps.ghostRequest('GET', `/ghost/api/admin/pages/slug/${STORE_SLUG}/`);
    page = data && data.pages && data.pages[0];
  } catch (e) {
    if (!/404/.test(e.message)) { console.error(`[bajas] store ilegible (${e.message}) — no escribo`); return; }
  }
  if (page) {
    await deps.ghostRequest('PUT', `/ghost/api/admin/pages/${page.id}/`, { pages: [{ codeinjection_foot: blob, updated_at: page.updated_at }] });
  } else {
    await deps.ghostRequest('POST', '/ghost/api/admin/pages/', {
      pages: [{ title: 'Bajas regreso store (interno — no publicar)', slug: STORE_SLUG, status: 'draft', codeinjection_foot: blob }]
    });
  }
}

// Mails a los que cobros-rechazados.js les escribió hace poco (sus claves son "email|incidente").
async function avisadosPorCobros() {
  const obj = await leerPagina(COBROS_SLUG);
  const out = new Set();
  const limite = Date.now() - COBRO_RECIENTE_DIAS * DIA_MS;
  for (const [k, fecha] of Object.entries((obj && obj.avisados) || {})) {
    const email = k.split('|')[0];
    if (email.includes('@') && new Date(fecha).getTime() > limite) out.add(email.toLowerCase());
  }
  return out;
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

// Todas las preapprovals de un estado (deduplicadas por id: MP repite ids entre páginas).
async function porEstado(status) {
  const vistas = new Map();
  for (let off = 0; off < 3000; off += 100) {
    const r = await mp(`/preapproval/search?status=${status}&limit=100&offset=${off}`);
    if (!r) return null;   // MP no respondió: mejor no decidir con datos a medias
    const res = r.results || [];
    res.forEach(s => vistas.set(s.id, s));
    if (res.length < 100) break;
    await sleep(150);
  }
  return [...vistas.values()];
}

// Mail del pagador cuando la preapproval no lo trae.
async function emailDePagos(payerId) {
  if (!payerId) return '';
  const r = await mp(`/v1/payments/search?payer.id=${payerId}&sort=date_created&criteria=desc&limit=5`);
  const p = ((r && r.results) || []).find(x => x.payer && x.payer.email);
  return p ? p.payer.email.toLowerCase().trim() : '';
}

async function miembro(email) {
  try {
    const d = await deps.ghostRequest('GET', `/ghost/api/admin/members/?limit=1&include=tiers&filter=${encodeURIComponent(`email:'${email.replace(/'/g, '')}'`)}`);
    return (d && d.members && d.members[0]) || null;
  } catch (e) { return undefined; }   // error ≠ "no existe"
}

// --- Mail ---
async function mandar(to, subject, html) {
  if (!RESEND) { console.error(`[bajas] sin RESEND_API_KEY — no mando: ${subject}`); return false; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to, reply_to: 'admin@421.news', subject, html })
  });
  if (!r.ok) { console.error(`[bajas] Resend ${r.status}: ${(await r.text()).slice(0, 200)}`); return false; }
  return true;
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fecha = iso => { const d = new Date(iso); return `${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`; };

// Mismo texto que suscriptores/enviar-regreso-bajas.js (copy aprobado por el usuario el 2026-10-21).
function mailRegreso(c) {
  const estado = c.venceAcceso
    ? `Vimos que tu suscripción a 421 no se va a renovar. Tenés acceso hasta el ${fecha(c.venceAcceso)}.`
    : c.comped ? 'Vimos que tu suscripción a 421 no se va a renovar.' : 'Vimos que tu suscripción a 421 ya no está activa.';
  // Un alias de MP ("racocrea", "rolobuenosaires") no es un nombre: sin espacio y en minúscula, no se usa.
  const crudo = (c.nombre || '').trim();
  const pila = /\s/.test(crudo) || /^[A-ZÁÉÍÓÚÑ]/.test(crudo) ? crudo.split(/\s+/)[0] : '';
  const nombre = pila ? pila[0].toUpperCase() + pila.slice(1) : '';
  return {
    subject: '¿Volvés a 421?',
    html: [
      `<p>Hola${nombre ? ' ' + nombre : ''},</p>`,
      `<p>${estado}</p>`,
      `<p>421 se sostiene con la gente que lo paga: con eso le pagamos a cada colaborador y mantenemos todas las notas abiertas, sin muro. Si querés volver a ser parte, suscribirte lleva un minuto.</p>`,
      `<p><a href="${SUSCRIBITE}" style="display:inline-block;padding:10px 22px;border:1.5px solid #17a583;border-radius:999px;background:#17a583;color:#ffffff;text-decoration:none;text-transform:uppercase;font-weight:bold;font-size:14px">Suscribirme de nuevo</a></p>`,
      `<p>Si hubo algún problema con el pago o con tu cuenta, respondé este mail y lo resolvemos.</p>`,
      `<p>Gracias por haber estado,<br>Juan Ruocco</p>`
    ].join('\n')
  };
}

// --- Corrida ---
async function correr({ dry = false } = {}) {
  if (!ACTIVO) return { activo: false };
  if (!MP_TOKEN) return { error: 'sin MERCADOPAGO_ACCESS_TOKEN' };
  await loadStore();
  const [autorizadas, canceladas, pausadas] = [await porEstado('authorized'), await porEstado('cancelled'), await porEstado('paused')];
  if (!autorizadas || !canceladas || !pausadas) return { error: 'MP no respondió — no se decide nada' };

  // Quién sigue pagando por MP: por pagador y por mail.
  const pagaPayer = new Set(autorizadas.map(s => String(s.payer_id)));
  const pagaEmail = new Set(autorizadas.map(s => refDe(s).email || (s.payer_email || '').toLowerCase()).filter(Boolean));
  const porCobros = await avisadosPorCobros();

  const ahora = Date.now();
  const recientes = [...canceladas, ...pausadas]
    .filter(s => ahora - new Date(s.last_modified).getTime() < VENTANA_H * 3600000)
    .sort((a, b) => new Date(b.last_modified) - new Date(a.last_modified));

  const aAvisar = [], salteados = [];
  const vistos = new Set();
  for (const s of recientes) {
    if (pagaPayer.has(String(s.payer_id))) { salteados.push({ id: s.id, motivo: 'otra sub autorizada' }); continue; }
    let { email, nombre } = refDe(s);
    if (!email) email = (s.payer_email || '').toLowerCase().trim();
    if (!email) { email = await emailDePagos(s.payer_id); await sleep(150); }
    if (!email) { salteados.push({ id: s.id, motivo: 'sin email' }); continue; }
    if (/@(example|test)\.|^test\.|@421-test\.invalid$/.test(email) || vistos.has(email)) continue;
    vistos.add(email);
    if (pagaEmail.has(email)) { salteados.push({ email, motivo: 'otra sub autorizada' }); continue; }
    const previo = store.avisados[email];
    if (previo && ahora - new Date(previo).getTime() < REPETIR_DIAS * DIA_MS) continue;
    if (porCobros.has(email)) { salteados.push({ email, motivo: 'aviso de cobro reciente' }); continue; }
    const m = await miembro(email);
    await sleep(120);
    if (m === undefined) { salteados.push({ email, motivo: 'Ghost no respondió' }); continue; }
    if (m && m.status === 'paid') { salteados.push({ email, motivo: 'paid en Ghost' }); continue; }
    const vence = m && (m.tiers || []).map(t => t.expiry_at).filter(x => x && new Date(x).getTime() > ahora).sort().pop();
    aAvisar.push({ email, nombre: nombre || (m && m.name) || '', id: s.id, status: s.status, cambio: s.last_modified,
      plan: (s.auto_recurring || {}).frequency === 12 ? 'anual' : 'mensual', comped: !!m && m.status === 'comped', venceAcceso: vence || '' });
  }

  if (dry) return { dry: true, enVentana: recientes.length, aAvisar: aAvisar.length, detalle: aAvisar, salteados };
  if (aAvisar.length > TOPE_POR_CORRIDA) {
    console.error(`[bajas] ABORT: ${aAvisar.length} > tope ${TOPE_POR_CORRIDA} — nada enviado`);
    return { abortado: true, aAvisar: aAvisar.length };
  }
  let enviados = 0;
  const avisados = [];
  for (const c of aAvisar) {
    const m = mailRegreso(c);
    if (await mandar([c.email], m.subject, m.html)) {
      store.avisados[c.email] = new Date().toISOString();
      enviados++; avisados.push(c);
      console.log(`[bajas] avisado ${c.email} (${c.status}, ${c.plan})`);
    }
    await sleep(600);
  }
  // La semilla se guarda en la primera corrida aunque no se mande nada.
  if (enviados || !(await leerPagina(STORE_SLUG))) await saveStore();
  if (enviados) {
    await mandar(COPIA, `Bajas: ${enviados} mail${enviados === 1 ? '' : 's'} de regreso`,
      `<p><strong>Se escribió a ${enviados} persona${enviados === 1 ? '' : 's'} que se dieron de baja en MercadoPago.</strong></p><ul>${avisados.map(c => `<li>${c.nombre || '—'} · ${c.email} · ${c.plan} · ${c.status} el ${String(c.cambio).slice(0, 10)}${c.venceAcceso ? ' · acceso hasta ' + c.venceAcceso.slice(0, 10) : ''}</li>`).join('')}</ul>`);
  }
  console.log(`[bajas] ${recientes.length} bajas en ventana · ${enviados} avisados · ${salteados.length} salteados`);
  return { enVentana: recientes.length, enviados, salteados };
}

function cron() {
  if (!ACTIVO) { console.log('[bajas] BAJAS=off — apagado'); return; }
  setTimeout(() => {
    correr().catch(e => console.error(`[bajas] ${e.message}`));
    setInterval(() => correr().catch(e => console.error(`[bajas] ${e.message}`)), CADA_MS);
  }, 7 * 60 * 1000);
}

function estado() { return { activo: ACTIVO, avisados: store ? Object.keys(store.avisados).length : null, mp: !!MP_TOKEN, resend: !!RESEND }; }

module.exports = { init, cron, correr, estado };
