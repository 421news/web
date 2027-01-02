const express = require('express');
const jwt = require('jsonwebtoken');
const https = require('https');
const http = require('http');

const app = express();
app.use(express.json());

// --- Config ---
const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
const GHOST_ADMIN_KEY = process.env.GHOST_ADMIN_KEY;
const GHOST_URL = process.env.GHOST_URL || 'https://421bn.ghost.io';
const WIZARD_TIER_ID = process.env.WIZARD_TIER_ID || '66c8fcf131e80b000183e05d';
// Tier Mecenas (2026-09): testeo de suscripción premium, US$100/mes · US$1000/año.
// Se identifica por SLUG, no por "el primer tier pago activo": con dos tiers pagos
// activos esa búsqueda podía devolver Mecenas y cobrarle US$100 a un Wizard.
const WIZARD_TIER_SLUG = 'supporter';
const MECENAS_TIER_SLUG = 'mecenas';
// Tier Apoyo (2026-12-27): US$3/mes · US$30/año, sólo apoyo (sin comentarios ni app de Magic).
const APOYO_TIER_SLUG = 'apoyo';
const PORT = process.env.PORT || 10000;
const ALLOWED_ORIGINS = ['https://www.421.news', 'https://421.news', 'https://421bn.ghost.io'];

// USD prices (in dollars, not cents)
const PRICES_USD = {
  'wizard-monthly': 9.99,
  'wizard-yearly': 99.90,
  'mecenas-monthly': 100,
  'mecenas-yearly': 1000,
  'apoyo-monthly': 3,
  'apoyo-yearly': 30,
  // Oferta de regreso para ex suscriptores (2026-09): 3 meses y vuelve al precio
  // normal. El precio lo fija esta tabla, no el tier de Ghost.
  'promo5-monthly': 5,
  'promo25-monthly': 2.5
};
const PROMO_MESES = 3;
const PROMO_SECRET = process.env.PROMO_SECRET || '';
const isPromo = t => String(t || '').startsWith('promo');
const isMecenas = planType => String(planType || '').startsWith('mecenas-');
const isApoyo = planType => String(planType || '').startsWith('apoyo-');
// Orden de los planes: un pago de uno más chico nunca baja a quien tiene uno más grande vigente.
const nivelPlan = planType => (isMecenas(planType) ? 3 : isApoyo(planType) ? 1 : 2);
const nivelSlug = slug => (slug === MECENAS_TIER_SLUG ? 3 : slug === APOYO_TIER_SLUG ? 1 : 2);
// Token por persona: el link de la oferta solo sirve para el mail al que se mandó.
function promoToken(email, tipo) {
  return require('crypto').createHmac('sha256', PROMO_SECRET)
    .update(String(email).toLowerCase().trim() + '|' + tipo).digest('hex').slice(0, 24);
}
const isYearlyPlan = planType => String(planType || '').endsWith('-yearly');
// MP rechaza el external_reference si trae un email a la vista (400 invalid_field_content, desde oct-2026):
// las altas nuevas lo guardan en base64url; las viejas siguen en JSON plano.
const parseRef = s => JSON.parse(!s ? '{}' : s[0] === '{' ? s : Buffer.from(s, 'base64url').toString());

// --- CORS middleware ---
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// --- HTTP helpers ---

function fetchJSON(url, options) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const mod = parsed.protocol === 'https:' ? https : http;
    const reqOptions = {
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...options.headers }
    };
    if (options.body) {
      reqOptions.headers['Content-Length'] = Buffer.byteLength(options.body);
    }

    const req = mod.request(reqOptions, (res) => {
      let data = '';
      res.on('data', (c) => data += c);
      res.on('end', () => {
        // Follow redirects
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          fetchJSON(res.headers.location, options).then(resolve).catch(reject);
          return;
        }
        try {
          resolve({ status: res.statusCode, data: data ? JSON.parse(data) : {} });
        } catch (e) {
          reject(new Error(`HTTP ${res.statusCode}: ${data.slice(0, 300)}`));
        }
      });
    });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

// --- Blue dollar rate (cached 1 hour) ---

let cachedRate = null;
let cacheTime = 0;
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

async function getBlueDollarRate() {
  if (cachedRate && (Date.now() - cacheTime) < CACHE_TTL) {
    return cachedRate;
  }
  try {
    const { data } = await fetchJSON('https://dolarapi.com/v1/dolares/blue', {});
    if (data && data.venta) {
      cachedRate = data.venta;
      cacheTime = Date.now();
      console.log(`[mp] Blue dollar rate: $${cachedRate} ARS`);
      return cachedRate;
    }
    throw new Error('No venta field in response');
  } catch (err) {
    console.error(`[mp] Blue dollar API error: ${err.message}`);
    // Fallback: use last cached rate or a conservative estimate
    if (cachedRate) return cachedRate;
    throw new Error('Cannot fetch blue dollar rate');
  }
}

// --- Official dollar rate (cached 1 hour) — subscription pricing is pegged to oficial ---
let cachedOficial = null;
let cacheOficialTime = 0;

async function getOficialRate() {
  if (cachedOficial && (Date.now() - cacheOficialTime) < CACHE_TTL) return cachedOficial;
  try {
    const { data } = await fetchJSON('https://dolarapi.com/v1/dolares/oficial', {});
    if (data && data.venta) {
      cachedOficial = data.venta;
      cacheOficialTime = Date.now();
      console.log(`[mp] Official dollar rate: $${cachedOficial} ARS`);
      return cachedOficial;
    }
    throw new Error('No venta field in response');
  } catch (err) {
    console.error(`[mp] Official dollar API error: ${err.message}`);
    if (cachedOficial) return cachedOficial;
    throw new Error('Cannot fetch official dollar rate');
  }
}

// --- Pricing helper — SINGLE SOURCE OF TRUTH for what we actually charge ---
// Both /subscribe and /prices must go through this so the price shown on the
// subscribe page can never drift from the amount MercadoPago debits.
// Pegged to the OFFICIAL dollar, rounded to the nearest 100 ARS.
function arsFor(priceUSD, oficialRate) {
  return Math.round(priceUSD * oficialRate / 100) * 100;
}

// --- USD prices come from the Ghost tier, not from this file ---
// The Ghost tier already drives two things natively: the price rendered on
// /es/suscribite/ (read via Content API) and what Stripe charges through the
// Portal. Reading it here makes it drive MercadoPago too, so a price change in
// Ghost Admin propagates everywhere instead of leaving the page advertising one
// number while the checkout debits another.
// PRICES_USD stays as the fallback if Ghost is unreachable.
let cachedTierPrices = null;
let cacheTierTime = 0;

async function getTierPrices() {
  if (cachedTierPrices && (Date.now() - cacheTierTime) < CACHE_TTL) return cachedTierPrices;
  try {
    const { status, data } = await ghostRequest(
      'GET',
      '/ghost/api/admin/tiers/?limit=all&include=monthly_price,yearly_price'
    );
    if (status !== 200 || !data || !data.tiers) throw new Error(`HTTP ${status}`);

    const prices = {};
    for (const [slug, prefix] of [[WIZARD_TIER_SLUG, 'wizard'], [MECENAS_TIER_SLUG, 'mecenas'], [APOYO_TIER_SLUG, 'apoyo']]) {
      const tier = data.tiers.find(t => t.slug === slug && t.type === 'paid' && t.active);
      if (!tier || !tier.monthly_price || !tier.yearly_price) {
        console.warn(`[price] tier "${slug}" missing/inactive/no prices — using fallback for ${prefix}`);
        continue;
      }
      prices[`${prefix}-monthly`] = tier.monthly_price / 100;
      prices[`${prefix}-yearly`] = tier.yearly_price / 100;
    }
    if (!prices['wizard-monthly']) throw new Error('wizard tier not found by slug');

    for (const [type, usd] of Object.entries(prices)) {
      if (usd !== PRICES_USD[type]) {
        console.warn(`[price] Ghost tier says ${type}=$${usd}, hardcoded fallback says $${PRICES_USD[type]}. Using Ghost. Update PRICES_USD to match.`);
      }
    }

    cachedTierPrices = prices;
    cacheTierTime = Date.now();
    return prices;
  } catch (err) {
    console.error(`[price] cannot read tier from Ghost (${err.message}) — falling back to hardcoded PRICES_USD`);
    if (cachedTierPrices) return cachedTierPrices;
    return PRICES_USD;
  }
}

// Tier id por plan. Mecenas se resuelve por slug (y se cachea) para no depender
// de un id hardcodeado; Wizard mantiene el id de siempre.
const tierIds = { [MECENAS_TIER_SLUG]: process.env.MECENAS_TIER_ID || null, [APOYO_TIER_SLUG]: null };
async function tierIdFor(planType) {
  const slug = isMecenas(planType) ? MECENAS_TIER_SLUG : isApoyo(planType) ? APOYO_TIER_SLUG : null;
  if (!slug) return WIZARD_TIER_ID;
  if (tierIds[slug]) return tierIds[slug];
  const { status, data } = await ghostRequest('GET', `/ghost/api/admin/tiers/?limit=all`);
  const t = status === 200 && data.tiers && data.tiers.find(x => x.slug === slug);
  if (!t) throw new Error(`${slug} tier not found`);
  tierIds[slug] = t.id;
  return t.id;
}

// --- MercadoPago API ---

function mpRequest(method, endpoint, body) {
  const url = `https://api.mercadopago.com${endpoint}`;
  return fetchJSON(url, {
    method,
    headers: { 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` },
    body: body ? JSON.stringify(body) : undefined
  });
}

// Resolve a subscriber email from their payer_id via the payments API.
// Needed because /preapproval/{id} returns empty payer_email/external_reference
// for older subscriptions (created before external_reference carried the email),
// so on cancellation we couldn't identify the Ghost member without this.
async function mpResolveEmail(payerId) {
  if (!payerId) return null;
  try {
    const { status, data } = await mpRequest('GET', `/v1/payments/search?payer.id=${payerId}&sort=date_created&criteria=desc&limit=5`);
    if (status === 200 && data.results) {
      for (const p of data.results) {
        if (p.payer && p.payer.email) return p.payer.email.toLowerCase().trim();
      }
    }
  } catch (e) {
    console.error(`[mp] resolveEmail(${payerId}) failed: ${e.message}`);
  }
  return null;
}

// --- Ghost Admin API ---

function makeGhostJWT() {
  const [id, secret] = GHOST_ADMIN_KEY.split(':');
  return jwt.sign({}, Buffer.from(secret, 'hex'), {
    keyid: id,
    algorithm: 'HS256',
    expiresIn: '5m',
    audience: '/admin/'
  });
}

function ghostRequest(method, path, body) {
  const token = makeGhostJWT();
  return fetchJSON(`${GHOST_URL}${path}`, {
    method,
    headers: { 'Authorization': `Ghost ${token}` },
    body: body ? JSON.stringify(body) : undefined
  });
}

async function findMemberByEmail(email) {
  const { status, data } = await ghostRequest(
    'GET',
    `/ghost/api/admin/members/?filter=email:'${encodeURIComponent(email)}'&include=labels,tiers`
  );
  if (status === 200 && data.members && data.members.length > 0) {
    return data.members[0];
  }
  return null;
}

async function createMember(email, name, labels, tiers) {
  const { status, data } = await ghostRequest('POST', '/ghost/api/admin/members/', {
    members: [{ email, name, labels, tiers }]
  });
  if (status === 201 || status === 200) {
    console.log(`[ghost] Created member: ${email}`);
    return data.members[0];
  }
  throw new Error(`Create member failed (${status}): ${JSON.stringify(data).slice(0, 200)}`);
}

async function updateMember(id, updates) {
  const { status, data } = await ghostRequest(
    'PUT',
    `/ghost/api/admin/members/${id}/?include=labels,tiers`,
    { members: [updates] }
  );
  if (status === 200) {
    console.log(`[ghost] Updated member: ${id}`);
    return data.members[0];
  }
  throw new Error(`Update member failed (${status}): ${JSON.stringify(data).slice(0, 200)}`);
}

// Cancel a member's complimentary subscription (Type A: has a real subscription id).
// This is what the Admin UI "Remove complimentary subscription" button does.
function cancelGhostSubscription(memberId, subId) {
  return ghostRequest('PUT', `/ghost/api/admin/members/${memberId}/subscriptions/${subId}/`, { status: 'canceled' });
}

// Robustly move a comped member to free. Two representations exist:
//   Type A — subscription has a real id (sub_...): cancel via the subscription endpoint.
//   Type B — pure comp (subscription id ""): PUT comped:false + tiers:[].
// comped:false alone is a no-op; comped:false+tiers:[] 400s on Type A. So we do both,
// in order, which covers either kind. See memory reference-uncomp-ghost-api.
async function uncompMember(member) {
  // Type A: cancel any active subscription that has a real id
  for (const s of (member.subscriptions || [])) {
    if (s.status === 'active' && s.id) {
      try { await cancelGhostSubscription(member.id, s.id); }
      catch (e) { console.error(`[ghost] cancel sub ${s.id}: ${e.message}`); }
    }
  }
  // Type B / cleanup: strip the tier + un-comp + relabel
  try {
    await updateMember(member.id, { comped: false, tiers: [], labels: buildCancelledLabels(member.labels) });
  } catch (e) {
    console.error(`[ghost] uncomp PUT ${member.email}: ${e.message}`);
  }
}

// --- Label helpers ---

// Membership labels are managed by this webhook; everything else (equipo,
// original wizard) is preserved. Taxonomy simplified 2026-07-28: dropped
// payment-method:mercadopago, mp-cancelled, cancelados, Stripe.
const MEMBERSHIP_LABELS = ['Wizard', 'Mecenas', 'Apoyo', 'promo regreso', 'mensual', 'anual', 'mp-cancelled', 'cancelados', 'payment-method:mercadopago', 'Stripe'];

function buildActiveLabels(planType, existingLabels) {
  // Keep non-membership labels (equipo, original wizard); add Wizard + plan.
  const keepLabels = (existingLabels || []).filter(l => !MEMBERSHIP_LABELS.includes(l.name));
  const planLabel = isYearlyPlan(planType) ? 'anual' : 'mensual';
  // `Wizard` sigue marcando a TODOS los que pagan (Mecenas incluidos); `Mecenas` distingue el tier.
  return [
    ...keepLabels,
    { name: 'Wizard' },
    ...(isMecenas(planType) ? [{ name: 'Mecenas' }] : []),
    ...(isApoyo(planType) ? [{ name: 'Apoyo' }] : []),
    ...(isPromo(planType) ? [{ name: 'promo regreso' }] : []),
    { name: planLabel }
  ];
}

function buildCancelledLabels(existingLabels) {
  // Cancellation: strip membership labels, add none. Member reverts to `free`.
  // Non-membership markers (equipo, original wizard) are preserved.
  return (existingLabels || []).filter(l => !MEMBERSHIP_LABELS.includes(l.name));
}

// --- Routes ---

app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'mercadopago-ghost', version: '1.13.2' });
});

// GET /prices — what we will ACTUALLY debit, in ARS.
// Consumed by suscribite.hbs so the user sees pesos before being sent to
// MercadoPago instead of discovering the real amount inside the checkout.
app.get('/prices', async (req, res) => {
  try {
    const [oficialRate, tierPrices] = await Promise.all([getOficialRate(), getTierPrices()]);
    const out = {};
    for (const type of Object.keys(PRICES_USD)) {
      const usd = tierPrices[type] || PRICES_USD[type];
      out[type] = { usd, ars: arsFor(usd, oficialRate) };
    }
    res.set('Cache-Control', 'public, max-age=1800');
    res.json({ oficialRate, currency: 'ARS', source: 'ghost-tier', prices: out });
  } catch (err) {
    res.status(503).json({ error: err.message });
  }
});

// POST /subscribe — Create MercadoPago subscription
app.post('/subscribe', async (req, res) => {
  const { formSubType, formName, formEmail } = req.body;

  if (!formSubType || !formEmail) {
    return res.status(400).json({ success: false, message: 'Missing required fields' });
  }

  if (!PRICES_USD[formSubType]) {
    return res.status(400).json({ success: false, message: 'Invalid subscription type' });
  }
  // La oferta de regreso exige el token del mail y que la persona no esté pagando ya.
  if (isPromo(formSubType)) {
    if (!PROMO_SECRET) return res.status(503).json({ success: false, message: 'Promo no configurada' });
    if (!req.body.promoToken || req.body.promoToken !== promoToken(formEmail, formSubType)) {
      console.warn(`[promo] token inválido para ${formEmail} (${formSubType})`);
      return res.status(403).json({ success: false, message: 'Esta oferta es personal: usá el link que te llegó por mail.' });
    }
    const m = await findMemberByEmail(String(formEmail).toLowerCase().trim());
    if (m && (m.status === 'paid' || m.status === 'comped')) {
      return res.status(409).json({ success: false, message: 'Ya tenés una suscripción activa.' });
    }
  }
  // Price comes from the Ghost tier so the page and the checkout can't diverge.
  const tierPrices = await getTierPrices();
  const priceUSD = tierPrices[formSubType] || PRICES_USD[formSubType];

  try {
    // Price new subscriptions at the OFFICIAL dollar (rounded to nearest 100),
    // matching the monthly price-peg. Legacy $5 tier is not created here.
    const oficialRate = await getOficialRate();
    const amountARS = arsFor(priceUSD, oficialRate);

    // Determine frequency
    const isYearly = isYearlyPlan(formSubType);
    const frequency = isYearly ? 12 : 1;
    const reason = isPromo(formSubType)
      ? '421 Wizard Mensual (oferta de regreso)'
      : `421 ${isMecenas(formSubType) ? 'Mecenas' : isApoyo(formSubType) ? 'Apoyo' : 'Wizard'} ${isYearly ? 'Anual' : 'Mensual'}`;

    // Store email + name + plan in external_reference for IPN lookup (en base64url: ver parseRef)
    const externalRef = Buffer.from(JSON.stringify({
      type: formSubType,
      email: formEmail,
      name: formName || '',
      // Fin de la promo: a partir de acá el peg mensual la lleva al precio normal.
      ...(isPromo(formSubType)
        ? { promoHasta: new Date(Date.now() + PROMO_MESES * 30 * 86400000).toISOString().slice(0, 10) }
        : {})
    })).toString('base64url');

    console.log(`[mp] Creating subscription: ${formSubType}, ${formEmail}, $${priceUSD} USD = $${amountARS} ARS (oficial: ${oficialRate})`);

    const { status, data } = await mpRequest('POST', '/preapproval', {
      payer_email: formEmail,
      back_url: 'https://www.421.news/gracias/',
      reason,
      auto_recurring: {
        frequency,
        frequency_type: 'months',
        transaction_amount: amountARS,
        currency_id: 'ARS'
      },
      external_reference: externalRef,
      status: 'pending'
    });

    if (status >= 200 && status < 300 && data.init_point) {
      console.log(`[mp] Subscription created: ${data.id}, redirect: ${data.init_point}`);
      fallasSubscribe = 0;
      return res.json({ success: true, redirectUrl: data.init_point });
    }

    console.error(`[mp] MP API error (${status}): ${JSON.stringify(data).slice(0, 300)}`);
    avisarFallaSubscribe(formEmail, `MP ${status}: ${JSON.stringify(data).slice(0, 300)}`);
    return res.status(500).json({ success: false, message: 'Error creating subscription' });
  } catch (err) {
    console.error(`[mp] Subscribe error: ${err.message}`);
    avisarFallaSubscribe(formEmail, err.message);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

// --- Tarjeta en el sitio (2026-12-29) ------------------------------------------
// El formulario de MercadoPago (Card Payment Brick) corre en la página y manda sólo un
// token de un uso: el número de tarjeta nunca pasa por acá. La suscripción nace
// `authorized` y MP hace el primer cobro en el momento. Sin plan de MP: así el monto
// sale del dólar del día y el ajuste mensual la trata igual que a las demás.
//
// Frenos contra quien use el endpoint para probar tarjetas robadas: por IP, por mail y
// un tope general de rechazos por hora.
const intentosTarjeta = new Map(); // clave -> [timestamps]
const VENTANA_TARJETA = 15 * 60000;
function excedeLimite(clave, max, ventana = VENTANA_TARJETA, sumar = true) {
  const ahora = Date.now();
  const v = (intentosTarjeta.get(clave) || []).filter(t => ahora - t < ventana);
  const excede = v.length >= max;
  if (sumar && !excede) v.push(ahora);
  intentosTarjeta.set(clave, v);
  return excede;
}
setInterval(() => {
  const hace1h = Date.now() - 3600000;
  for (const [k, v] of intentosTarjeta) if (!v.length || v[v.length - 1] < hace1h) intentosTarjeta.delete(k);
}, 3600000).unref();
const altasEnCurso = new Set(); // mails con un cobro en vuelo: evita el doble clic
const rechazosSeguidos = new Set(); // mails rechazados desde la última alta con tarjeta
const altasRecientes = new Map(); // mail|plan -> timestamp del alta que salió bien

app.post('/subscribe-card', async (req, res) => {
  const { formSubType, formName, cardToken, formAmount } = req.body || {};
  const email = String((req.body || {}).formEmail || '').toLowerCase().trim();
  const fallo = (status, code, message, extra) => res.status(status).json({ success: false, code, message, ...extra });

  if (!ALLOWED_ORIGINS.includes(req.headers.origin)) return fallo(403, 'origen', 'Origen no permitido');
  if (!Object.prototype.hasOwnProperty.call(PRICES_USD, String(formSubType)) || isPromo(formSubType)) return fallo(400, 'plan', 'Plan inválido');
  if (!/^[^\s@'"\\]+@[^\s@'"\\]+\.[^\s@'"\\]+$/.test(email) || email.length > 200) return fallo(400, 'mail', 'Revisá el mail.');
  if (typeof cardToken !== 'string' || !/^[\w-]{16,64}$/.test(cardToken)) return fallo(400, 'datos', 'Revisá los datos de la tarjeta.');

  const claveAlta = `${email}|${formSubType}`;
  // Reintento después de un corte de red: si ya salió bien, no se cobra de nuevo.
  if (Date.now() - (altasRecientes.get(claveAlta) || 0) < 10 * 60000) return res.json({ success: true });
  if (altasEnCurso.has(email)) return fallo(409, 'en_curso', 'Ya estamos procesando tu pago. Esperá unos segundos.');

  const ip = req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip;
  if (excedeLimite('rechazos', 40, 3600000, false) || excedeLimite(`ip:${ip}`, 6) || excedeLimite(`mail:${email}`, 6)) {
    console.warn(`[tarjeta] límite de intentos: ${email} (${ip})`);
    return fallo(429, 'limite', 'Hubo demasiados intentos. Probá de nuevo en unos minutos o pagá con tu cuenta de MercadoPago.');
  }

  altasEnCurso.add(email);
  let pedido = false; // ¿ya salió el pedido de cobro a MP?
  try {
    const [tierPrices, oficialRate, miembro] = await Promise.all([getTierPrices(), getOficialRate(), findMemberByEmail(email)]);
    const amountARS = arsFor(tierPrices[formSubType] || PRICES_USD[formSubType], oficialRate);
    // Acá no hay pantalla de MP que muestre el monto: se cobra lo que la persona vio, o nada.
    if (Number(formAmount) !== amountARS) return fallo(409, 'precio', 'El precio se actualizó. Revisalo y confirmá de nuevo.', { ars: amountARS });

    // Ya paga un plan igual o más grande: no cobrarle dos veces. Subir de plan sí se puede.
    if (miembro && (miembro.status === 'paid' || miembro.status === 'comped')) {
      const actual = Math.max(0, ...(miembro.tiers || []).map(t => nivelSlug(t.slug)));
      if (miembro.status === 'paid' || nivelPlan(formSubType) <= actual) {
        return fallo(409, 'ya_suscripto', 'Ese mail ya tiene una suscripción activa. Si querés cambiar de plan, escribinos a admin@421.news.');
      }
    }

    const anual = isYearlyPlan(formSubType);
    pedido = true;
    const { status, data } = await mpRequest('POST', '/preapproval', {
      payer_email: email,
      back_url: 'https://www.421.news/gracias/',
      reason: `421 ${isMecenas(formSubType) ? 'Mecenas' : isApoyo(formSubType) ? 'Apoyo' : 'Wizard'} ${anual ? 'Anual' : 'Mensual'}`,
      auto_recurring: { frequency: anual ? 12 : 1, frequency_type: 'months', transaction_amount: amountARS, currency_id: 'ARS' },
      external_reference: Buffer.from(JSON.stringify({
        type: formSubType, email, name: String(formName || '').slice(0, 100), via: 'tarjeta'
      })).toString('base64url'),
      card_token_id: cardToken,
      status: 'authorized'
    });

    if (status >= 200 && status < 300 && data.id && data.status === 'authorized') {
      console.log(`[tarjeta] alta ${data.id}: ${email}, ${formSubType}, $${amountARS} ARS`);
      altasRecientes.set(claveAlta, Date.now());
      rechazosSeguidos.clear();
      setTimeout(() => altasRecientes.delete(claveAlta), 10 * 60000).unref();
      fallasSubscribe = 0;
      // El acceso lo da el IPN de siempre; esto es la red por si el aviso de MP no llega.
      setTimeout(() => handlePreapprovalUpdate(data.id).catch(e => console.error(`[tarjeta] activar ${data.id}: ${e.message}`)), 45000);
      return res.json({ success: true });
    }

    const detalle = JSON.stringify(data).slice(0, 300);
    console.error(`[tarjeta] MP ${status} para ${email}: ${detalle}`);
    if (data.code === 'rejected' || /CC_VAL|card|resource not found/i.test(String(data.message || ''))) {
      excedeLimite('rechazos', Infinity, 3600000);
      // Un rechazo suelto es normal; 4 personas seguidas sin ningún alta huele a problema nuestro.
      rechazosSeguidos.add(email);
      if (rechazosSeguidos.size >= 4) { fallasSubscribe = Math.max(fallasSubscribe, rechazosSeguidos.size - 1); avisarFallaSubscribe(email, `tarjeta: ${rechazosSeguidos.size} personas rechazadas seguidas. ${detalle}`); }
      return fallo(402, 'rechazada', 'No pudimos cobrar con esa tarjeta. Revisá los datos o probá con otra.');
    }
    avisarFallaSubscribe(email, `tarjeta, MP ${status}: ${detalle}`);
    return fallo(502, 'mp', 'No pudimos procesar el pago. Probá de nuevo o pagá con tu cuenta de MercadoPago.');
  } catch (err) {
    console.error(`[tarjeta] ${email}: ${err.message}`);
    avisarFallaSubscribe(email, `tarjeta: ${err.message}`);
    return pedido
      ? fallo(500, 'sin_confirmar', 'No pudimos confirmar el pago. Escribinos a admin@421.news antes de volver a intentar.')
      : fallo(500, 'servidor', 'Algo falló de nuestro lado y no se cobró nada. Probá de nuevo en un minuto.');
  } finally {
    altasEnCurso.delete(email);
  }
});

// Aviso a admin@ si el botón de suscripción falla dos veces seguidas (2026-10-27).
// Estuvo roto del 12 al 27/10/2026 sin que nadie se enterara. Como mucho un mail cada
// 6 h mientras siga fallando; la primera alta que sale bien pone el contador en cero.
let fallasSubscribe = 0;
let ultimoAvisoSubscribe = 0;
function avisarFallaSubscribe(email, error) {
  fallasSubscribe++;
  if (fallasSubscribe < 2 || Date.now() - ultimoAvisoSubscribe < 6 * 3600000) return;
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.error('[alerta] falta RESEND_API_KEY: no se avisa la falla de /subscribe'); return; }
  ultimoAvisoSubscribe = Date.now();
  const esc = s => String(s).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  const body = JSON.stringify({
    from: '🌐 421 <admin@421.news>',
    to: ['admin@421.news'],
    subject: `⚠️ El botón de suscripción de Mercado Pago está fallando (${fallasSubscribe} seguidas)`,
    html: `<p>Van <b>${fallasSubscribe}</b> intentos seguidos de suscribirse por Mercado Pago que fallan.</p>
<p>Último: ${esc(email)}<br>Error: <code>${esc(error)}</code></p>
<p>Logs: Render → mercadopago-ghost. Mientras siga fallando, este aviso se repite cada 6 h.</p>`
  });
  const req = https.request({
    hostname: 'api.resend.com', path: '/emails', method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
  }, r => { r.resume(); console.log(`[alerta] aviso de falla de /subscribe a admin@: HTTP ${r.statusCode}`); });
  req.on('error', e => console.error(`[alerta] no salió el aviso: ${e.message}`));
  req.end(body);
}

// GET /promo/token?email=&type=&key= — genera el token del link de la oferta.
// Solo para armar el envío: exige PROMO_ADMIN_KEY y no toca nada.
app.get('/promo/token', (req, res) => {
  const key = process.env.PROMO_ADMIN_KEY;
  if (!key || req.query.key !== key) return res.status(403).json({ error: 'forbidden' });
  const { email, type } = req.query;
  if (!email || !PRICES_USD[type] || !isPromo(type)) return res.status(400).json({ error: 'email y type de promo requeridos' });
  if (!PROMO_SECRET) return res.status(503).json({ error: 'falta PROMO_SECRET' });
  res.json({ email, type, token: promoToken(email, type), usd: PRICES_USD[type], meses: PROMO_MESES });
});

// POST /webhook/mp-ipn — MercadoPago IPN webhook
app.post('/webhook/mp-ipn', async (req, res) => {
  // Respond immediately so MP doesn't timeout
  res.status(200).json({ received: true });

  try {
    await handleIPN(req.body, req.query);
  } catch (err) {
    console.error(`[ipn] Error: ${err.message}`);
  }
});

async function handleIPN(body, query) {
  // MercadoPago sends notifications in different formats
  // New format: { action, type, data: { id } }
  // Old format: query params ?type=...&id=...
  let notifType = body.type || query.type || query.topic;
  let resourceId = (body.data && body.data.id) || query.id || query['data.id'];

  if (!resourceId) {
    console.log('[ipn] No resource ID in notification, ignoring');
    return;
  }

  console.log(`[ipn] Notification: type=${notifType}, action=${body.action}, id=${resourceId}`);

  // Handle subscription_preapproval notifications
  if (notifType === 'subscription_preapproval') {
    await handlePreapprovalUpdate(resourceId);
    return;
  }

  // Handle payment notifications (authorized_payment)
  if (notifType === 'payment' || notifType === 'authorized_payment') {
    await handlePaymentNotification(resourceId);
    return;
  }

  console.log(`[ipn] Unhandled notification type: ${notifType}`);
}

async function handlePreapprovalUpdate(preapprovalId) {
  // Fetch the preapproval details from MP
  const { status: httpStatus, data } = await mpRequest('GET', `/preapproval/${preapprovalId}`);
  if (httpStatus !== 200) {
    console.error(`[ipn] Failed to fetch preapproval ${preapprovalId}: ${httpStatus}`);
    return;
  }

  const mpStatus = data.status; // "authorized", "cancelled", "paused", "pending"
  console.log(`[ipn] Preapproval ${preapprovalId}: status=${mpStatus}`);

  // Parse external_reference to get email/name/plan
  let email, name, planType;
  try {
    const ref = parseRef(data.external_reference);
    email = ref.email || data.payer_email;
    name = ref.name || '';
    planType = ref.type || 'wizard-monthly';
  } catch (e) {
    email = data.payer_email;
    name = '';
    planType = data.reason && data.reason.toLowerCase().includes('anual')
      ? 'wizard-yearly'
      : 'wizard-monthly';
  }

  // Older subs have no email in the preapproval — resolve it from the payer_id.
  if (!email && data.payer_id) {
    email = await mpResolveEmail(data.payer_id);
    if (email) console.log(`[ipn] Resolved email via payer_id ${data.payer_id}: ${email}`);
  }

  if (!email) {
    console.error(`[ipn] No email found for preapproval ${preapprovalId} (payer_id ${data.payer_id})`);
    return;
  }

  email = email.toLowerCase().trim();

  let pagadoHasta = null;
  if (['authorized', 'cancelled', 'paused'].includes(mpStatus)) {
    pagadoHasta = await pagadoHastaMP(data);
    // Sin respuesta de MP: next_payment_date, que a veces se pasa pero nunca se queda corta.
    if (pagadoHasta === undefined) pagadoHasta = data.next_payment_date || null;
  }
  if (mpStatus === 'authorized') {
    // Con dos subs vivas manda la del plan más grande: si llega un cobro de la chica, no se lo baja.
    const mayor = isApoyo(planType) ? await otraSubActiva(data, s => nivelPlan(tipoDeSub(s)) > nivelPlan(planType)) : null;
    if (mayor) {
      console.log(`[ipn] ${email}: ${planType} al día, pero también paga ${tipoDeSub(mayor)} (${mayor.id}) — queda en el plan más grande`);
      return;
    }
    await activateMember(email, name, planType, pagadoHasta);
  } else if (mpStatus === 'cancelled' || mpStatus === 'paused') {
    // 🚨 ¿Sigue pagando por OTRA sub? Pasa cuando le rebota la tarjeta, se suscribe de
    // nuevo, y después MP cancela la vieja: ese cancel le sacaba el acceso a alguien
    // que está pagando (2 casos al 2026-09-18). Mismo payer_id en MP.
    const otra = await otraSubActiva(data);
    if (otra) {
      console.log(`[ipn] ${email}: se canceló ${preapprovalId}, pero sigue pagando por ${otra.id} — no se lo baja`);
      // Pasó a un plan más chico: el grande se da de baja como siempre (con fecha, si le queda
      // período pago) y, si ya no le queda nada, entra ahora en el que sigue pagando.
      if (nivelPlan(tipoDeSub(otra)) < nivelPlan(planType)) {
        await deactivateMember(email, planType, pagadoHasta);
        if (!(pagadoHasta && new Date(pagadoHasta) > new Date())) {
          await activateMember(email, name, tipoDeSub(otra), await pagadoHastaMP(otra), { bajar: true });
        }
      }
      return;
    }
    await deactivateMember(email, planType, pagadoHasta);
  } else {
    console.log(`[ipn] Preapproval status "${mpStatus}" — no action needed`);
  }
}

// Otra preapproval autorizada del mismo pagador, o null. Si MP no responde se asume
// que no hay otra (es el comportamiento de siempre).
// Plan de una preapproval. Sin ref legible es una sub vieja, y las viejas son todas Wizard.
function tipoDeSub(s) {
  try { return parseRef(s.external_reference).type || 'wizard-monthly'; } catch (e) { return 'wizard-monthly'; }
}
async function otraSubActiva(pre, filtro = () => true) {
  if (!pre || !pre.payer_id) return null;
  const { status, data } = await mpRequest('GET', `/preapproval/search?payer_id=${pre.payer_id}&status=authorized&limit=100`);
  if (status !== 200) { console.error(`[mp] otras subs de ${pre.payer_id}: HTTP ${status}`); return null; }
  return (data.results || []).find(s => s.id !== pre.id && s.status === 'authorized' && filtro(s)) || null;
}

async function handlePaymentNotification(paymentId) {
  // Fetch payment details
  const { status: httpStatus, data } = await mpRequest('GET', `/v1/payments/${paymentId}`);
  if (httpStatus !== 200) {
    console.error(`[ipn] Failed to fetch payment ${paymentId}: ${httpStatus}`);
    return;
  }

  // Only process approved payments that are from subscriptions
  if (data.status !== 'approved') {
    console.log(`[ipn] Payment ${paymentId} status="${data.status}" — skipping`);
    return;
  }

  // Check if this payment is linked to a preapproval (subscription)
  const preapprovalId = data.metadata && data.metadata.preapproval_id;
  if (preapprovalId) {
    await handlePreapprovalUpdate(preapprovalId);
    return;
  }

  // Try to get email from payment payer
  const email = data.payer && data.payer.email;
  if (!email) {
    console.log(`[ipn] Payment ${paymentId} has no payer email — skipping`);
    return;
  }

  // Parse external_reference if available
  let planType = 'wizard-monthly';
  try {
    const ref = parseRef(data.external_reference);
    planType = ref.type || 'wizard-monthly';
  } catch (e) {
    // Not JSON, try to infer
    if (data.description && data.description.toLowerCase().includes('anual')) {
      planType = 'wizard-yearly';
    }
  }

  console.log(`[ipn] Payment approved: ${email}, plan=${planType}`);
  await activateMember(email.toLowerCase().trim(), '', planType);
}

// --- Período ya pagado -----------------------------------------------------
// Regla: a nadie se le saca lo que ya pagó. Un anual que cancela en el mes 2
// tiene 10 meses cobrados; un mensual que cancela el día 3, 27 días.
// La fecha sale de MercadoPago: último cobro exitoso (summarized.last_charged_date)
// + la frecuencia de la sub. Se guarda como `expiry_at` del tier: el comp con
// vencimiento es la feature nativa de Ghost, que lo baja solo al llegar la fecha.
//  - Anuales: se fechan al ACTIVAR. Sin fecha quedaban como comps perpetuos y lo
//    único que les cortaba el acceso era el cancel, que les sacaba el año pagado.
//    Cada renovación vuelve a pasar por activateMember y empuja la fecha.
//  - Mensuales: NO se fechan al activar. Si una notificación de renovación se
//    pierde, una fecha a un mes le cortaría el acceso a alguien que está pagando.
//  - Al cancelar (cualquier plan): si el período pago no terminó, se fecha el comp
//    en vez de sacarlo.
const DIAS_GRACIA = 10; // MP reintenta un cobro rechazado varios días antes de rendirse
const DIA_MS = 86400000;

// Hasta cuándo pagó: último cobro APROBADO de sus facturas + la frecuencia.
// 🚨 No usar los campos de la preapproval (medido sobre 330 subs el 2026-09-18):
//  - summarized.last_charged_date se queda atrás (62 mal: dice 1 cobro y hubo 3).
//  - next_payment_date avanza aunque el cobro se rechace (51 adelantadas 1-12 meses).
function sumarPeriodo(fecha, ar) {
  const n = Number((ar || {}).frequency) || 1;
  const d = new Date(fecha);
  if (isNaN(d)) return null;
  if ((ar || {}).frequency_type === 'days') d.setTime(d.getTime() + n * DIA_MS);
  else d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString();
}
function pagadoHastaDeFacturas(facturas, ar) {
  const ok = (facturas || [])
    .filter(f => f.payment && f.payment.status === 'approved' && f.debit_date)
    .map(f => new Date(f.debit_date).getTime())
    .sort((a, b) => a - b);
  return ok.length ? sumarPeriodo(ok[ok.length - 1], ar) : null;
}
// Facturas de la sub (/authorized_payments, páginas de 12: el máximo que acepta).
// Si MP no responde devuelve undefined — distinto de null, que es "nunca pagó".
async function pagadoHastaMP(pre) {
  if (!pre || !pre.id) return undefined;
  const facturas = [];
  for (let offset = 0; offset < 600; offset += 12) {
    const { status, data } = await mpRequest('GET', `/authorized_payments/search?preapproval_id=${pre.id}&limit=12&offset=${offset}`);
    if (status !== 200) { console.error(`[mp] facturas de ${pre.id}: HTTP ${status}`); return undefined; }
    facturas.push(...(data.results || []));
    if (offset + 12 >= ((data.paging && data.paging.total) || 0)) break;
  }
  return pagadoHastaDeFacturas(facturas, pre.auto_recurring);
}

// `expiry_at` del tier al activar: sólo anuales. Sin dato de MP (activación sin
// preapproval), se asume que se acaba de cobrar un año.
function expiryAlActivar(planType, pagadoHasta) {
  if (!isYearlyPlan(planType)) return null;
  const hasta = pagadoHasta ? new Date(pagadoHasta).getTime() : Date.now() + 365 * DIA_MS;
  return new Date(Math.max(hasta, Date.now()) + DIAS_GRACIA * DIA_MS).toISOString();
}
// Devuelve la fecha si el miembro tiene período pago sin vencer, o null.
function periodoPagoVigente(member) {
  const ahora = Date.now();
  for (const t of (member.tiers || [])) {
    if (t.expiry_at && new Date(t.expiry_at).getTime() > ahora) return t.expiry_at;
  }
  return null;
}

async function activateMember(email, name, planType, pagadoHasta, { bajar = false } = {}) {
  console.log(`[ghost] Activating member: ${email} (${planType})`);

  const existing = await findMemberByEmail(email);
  // Si ya es Mecenas y llega la autorización (o un pago) de una sub Wizard vieja,
  // no lo bajamos de tier: se queda como Mecenas.
  const yaMecenas = !bajar && existing && (existing.tiers || []).some(t => t.slug === MECENAS_TIER_SLUG);
  const efectivo = yaMecenas && !isMecenas(planType) ? 'mecenas-monthly' : planType;
  // Plan Apoyo sobre alguien con un período ya pagado de un plan más grande: no se le acorta.
  const mayorVigente = !bajar && existing && isApoyo(efectivo)
    && (existing.tiers || []).some(t => nivelSlug(t.slug) > 1 && t.expiry_at && new Date(t.expiry_at) > new Date());
  if (mayorVigente) {
    console.log(`[ghost] ${email}: pagó Apoyo, pero tiene un plan más grande pago y vigente — se le respeta`);
    return;
  }
  const labels = buildActiveLabels(efectivo, existing ? existing.labels : []);
  let expiry = expiryAlActivar(efectivo, pagadoHasta);
  // Nunca acortar una fecha que ya estaba más lejos (ej: la puso el backfill).
  const previa = existing && periodoPagoVigente(existing);
  if (expiry && previa && new Date(previa) > new Date(expiry)) expiry = previa;
  const tiers = [expiry ? { id: await tierIdFor(efectivo), expiry_at: expiry } : { id: await tierIdFor(efectivo) }];
  if (expiry) console.log(`[ghost] ${email}: anual → acceso garantizado hasta ${expiry.slice(0, 10)}${pagadoHasta ? ' (fecha de MP + gracia)' : ' (sin dato de MP: +1 año)'}`);

  if (existing) {
    // Update existing member
    await updateMember(existing.id, { labels, tiers });
    console.log(`[ghost] Updated existing member: ${email}`);
  } else {
    // Create new member
    await createMember(email, name, labels, tiers);
    console.log(`[ghost] Created new member: ${email}`);
  }
}

async function deactivateMember(email, planType, pagadoHasta) {
  console.log(`[ghost] Deactivating member: ${email}`);

  // Fetch WITH subscriptions so we can detect the comp type (A vs B).
  const { status, data } = await ghostRequest(
    'GET',
    `/ghost/api/admin/members/?filter=email:'${encodeURIComponent(email)}'&include=labels,tiers,subscriptions`
  );
  const existing = status === 200 && data.members && data.members[0];
  if (!existing) {
    console.log(`[ghost] Member not found: ${email} — nothing to deactivate`);
    return;
  }
  if (existing.status === 'free') {
    console.log(`[ghost] ${email} already free — nothing to do`);
    return;
  }

  // Never touch members paying via Stripe (>$0 active sub).
  const hasActiveStripe = (existing.subscriptions || []).some(
    s => (s.status === 'active' || s.status === 'trialing') && s.price && s.price.amount > 0
  );
  if (hasActiveStripe) {
    console.log(`[ghost] Skipping ${email} — has active paid subscription`);
    return;
  }

  // Dos subs (ej: pasó de Wizard a Mecenas): si se cancela la de un tier que NO es
  // el que tiene hoy, es la vieja — no lo bajamos a free.
  if (planType) {
    const niveles = (existing.tiers || []).map(t => nivelSlug(t.slug));
    const actual = niveles.length ? Math.max(...niveles) : 2;
    if (actual !== nivelPlan(planType)) {
      console.log(`[ghost] Skipping ${email} — cancelled ${planType} but member is on another plan (nivel ${actual})`);
      return;
    }
  }

  // 🚨 Período pago sin vencer: NO se le saca el acceso. Ya cobramos esos meses.
  // Si el comp ya tiene fecha (anuales), no hay nada que hacer: Ghost lo baja solo.
  const vigente = periodoPagoVigente(existing);
  if (vigente) {
    console.log(`[ghost] Skipping ${email} — canceló, pero tiene pago vigente hasta ${vigente.slice(0, 10)}`);
    return;
  }
  // Si no tiene fecha pero MP dice que pagó hasta una fecha futura, se la ponemos.
  if (pagadoHasta && new Date(pagadoHasta).getTime() > Date.now() && (existing.tiers || []).length) {
    await updateMember(existing.id, { tiers: existing.tiers.map(t => ({ id: t.id, expiry_at: pagadoHasta })) });
    console.log(`[ghost] ${email} canceló → conserva el acceso hasta ${pagadoHasta.slice(0, 10)} (lo que ya pagó)`);
    return;
  }

  await uncompMember(existing);

  const chk = await ghostRequest('GET', `/ghost/api/admin/members/${existing.id}/?fields=status`);
  const newStatus = chk.data.members && chk.data.members[0] && chk.data.members[0].status;
  console.log(`[ghost] Deactivated ${email} → ${newStatus}${newStatus !== 'free' ? ' ⚠️ (still not free)' : ''}`);
}

// (Acá había un POST /test/activate sin autenticación que daba de alta a cualquier email como
// Wizard: lo borró la auditoría de seguridad del 2026-10-11. Para probar altas, usar el sandbox de MP.)

app.get('/test/rate', async (req, res) => {
  try {
    // NOTE: billing is pegged to the OFICIAL rate, not blue. This endpoint used to
    // report blue-based prices, which never matched what MercadoPago actually
    // debited. Prices now come from arsFor(), same as /subscribe and /prices.
    // blueRate is kept for reference only (it is used by the revenue report).
    const [blue, oficial, tierPrices] = await Promise.all([
      getBlueDollarRate().catch(() => null),
      getOficialRate(),
      getTierPrices()
    ]);
    res.json({
      oficialRate: oficial,
      blueRate: blue,
      note: 'USD comes from the Ghost tier; ARS pegged to oficial, rounded to nearest 100',
      usdSource: 'ghost-tier',
      hardcodedFallback: PRICES_USD,
      prices: {
        'wizard-monthly': { usd: tierPrices['wizard-monthly'], ars: arsFor(tierPrices['wizard-monthly'], oficial) },
        'wizard-yearly': { usd: tierPrices['wizard-yearly'], ars: arsFor(tierPrices['wizard-yearly'], oficial) }
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Cuando vence el `expiry_at`, Ghost pasa al miembro a `free` solo y no avisa: nadie le sacaba
// los labels de plan y `Wizard` contaba gente que ya no paga (26 al 2027-01-02). Sólo cambia labels.
// No toca a `equipo`, ni a quien sigue pagando por MP, ni a quien tenga una sub de Stripe viva.
const LABELS_DE_PLAN = ['Wizard', 'Mecenas', 'Apoyo', 'promo regreso', 'mensual', 'anual'];
function labelsVencidos(m, activeEmails) {
  if (m.status !== 'free' || (m.tiers || []).length) return null;
  if (activeEmails.has((m.email || '').toLowerCase().trim())) return null;
  if ((m.subscriptions || []).some(s => s.id && !['canceled', 'incomplete_expired'].includes(s.status))) return null;
  const nombres = (m.labels || []).map(l => l.name);
  if (nombres.includes('equipo') || !nombres.some(n => LABELS_DE_PLAN.includes(n))) return null;
  return nombres.filter(n => !LABELS_DE_PLAN.includes(n)).map(name => ({ name }));
}

async function limpiarLabelsVencidos(activeEmails) {
  // Sin la lista de quiénes pagan (MP caído) no se decide nada.
  if (!activeEmails.size) { console.error('[labels] sin activos de MP: no toco nada'); return; }
  try {
    const { data } = await ghostRequest('GET', `/ghost/api/admin/members/?filter=${encodeURIComponent('status:free+label:[wizard,mecenas,apoyo,mensual,anual]')}&limit=100&include=labels,tiers,subscriptions`);
    const lista = ((data && data.members) || []).map(m => ({ m, labels: labelsVencidos(m, activeEmails) })).filter(x => x.labels);
    if (lista.length > 40) { console.error(`[labels] ABORT: ${lista.length} > tope 40`); return; }
    for (const { m, labels } of lista) {
      try { await updateMember(m.id, { labels }); } catch (e) { console.error(`[labels] ${m.email}: ${e.message}`); }
      await sleep(300);
    }
    console.log(`[labels] ${lista.length} vencidos sin labels de plan`);
  } catch (e) { console.error(`[labels] ${e.message}`); }
}

// --- Weekly reconciliation: catch silent MP lapses that never sent an IPN ---
// Orphan = comped in Ghost AND cancelled in MP AND no active sub (excludes dual-sub
// still paying) AND not Stripe AND not `equipo`. Double-evidence + safety cap so a
// bad MP API run can never mass-uncomp. Paused subs are left alone. See memory
// project-comped-reconciliation.
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function reconcileComped() {
  console.log('[reconcile] start');
  const anualesActivas = []; // preapprovals anuales autorizadas, para fechar el comp
  async function preapprovalsByStatus(status) {
    const payers = new Map(); // payer_id -> external_reference email (if any)
    let offset = 0, total = 0;
    do {
      const { status: st, data } = await mpRequest('GET', `/preapproval/search?status=${status}&limit=100&offset=${offset}`);
      if (st !== 200) { console.error(`[reconcile] MP ${status} offset ${offset}: HTTP ${st}`); break; }
      total = data.paging ? data.paging.total : 0;
      for (const s of (data.results || [])) {
        let e = ''; try { e = (parseRef(s.external_reference).email || '').toLowerCase().trim(); } catch (x) {}
        if (s.payer_id) payers.set(String(s.payer_id), e || payers.get(String(s.payer_id)) || '');
        if (status === 'authorized' && Number((s.auto_recurring || {}).frequency) === 12 && s.payer_id) anualesActivas.push(s);
      }
      offset += 100; await sleep(250);
    } while (offset < total);
    return payers;
  }

  const active = await preapprovalsByStatus('authorized');
  const cancelled = await preapprovalsByStatus('cancelled');
  const paused = await preapprovalsByStatus('paused');

  // resolve emails for payer_ids that lacked an external_reference email
  const allPayers = new Set([...active.keys(), ...cancelled.keys(), ...paused.keys()]);
  const emailMap = new Map();
  for (let pass = 1; pass <= 2; pass++) {
    for (const pid of allPayers) {
      if (emailMap.has(pid)) continue;
      const e = await mpResolveEmail(pid);
      if (e) emailMap.set(pid, e);
      await sleep(110);
    }
  }
  const emailsFrom = (payers) => new Set([...payers.entries()].map(([pid, ext]) => ext || emailMap.get(pid)).filter(Boolean));
  const activeEmails = emailsFrom(active);
  const cancelledEmails = emailsFrom(cancelled);
  const hastaPorEmail = new Map(); // email -> hasta cuándo pagó (anuales, por facturas)
  for (const s of anualesActivas) {
    const e = active.get(String(s.payer_id)) || emailMap.get(String(s.payer_id));
    if (!e) continue;
    const hasta = await pagadoHastaMP(s);
    if (hasta && !(hastaPorEmail.get(e) > hasta)) hastaPorEmail.set(e, hasta);
    await sleep(150);
  }

  // Ghost comped
  const comped = [];
  let page = 1, pages = 1;
  do {
    const { data } = await ghostRequest('GET', `/ghost/api/admin/members/?filter=${encodeURIComponent('status:comped')}&limit=100&page=${page}&include=labels,tiers,subscriptions`);
    for (const m of (data.members || [])) comped.push(m);
    pages = (data.meta && data.meta.pagination && data.meta.pagination.pages) || 1; page++;
  } while (page <= pages);

  // classify
  const orphans = [];
  const aExtender = [];
  for (const m of comped) {
    const email = (m.email || '').toLowerCase().trim();
    const labels = (m.labels || []).map(l => (l.slug || l.name || '').toLowerCase());
    if (labels.includes('equipo')) continue;
    if ((m.subscriptions || []).some(s => (s.status === 'active' || s.status === 'trialing') && s.price && s.price.amount > 0)) continue;
    if (activeEmails.has(email)) {
      // Anual que renovó en MP pero su comp quedó con la fecha vieja (notificación
      // perdida, o sin fecha todavía): se le corre al período que MP dice que pagó.
      const hasta = hastaPorEmail.get(email);
      const objetivo = hasta && new Date(new Date(hasta).getTime() + DIAS_GRACIA * DIA_MS);
      const tiers = m.tiers || [];
      if (objetivo && objetivo > Date.now() && tiers.length && tiers.some(t => !t.expiry_at || new Date(t.expiry_at) < objetivo - DIA_MS)) {
        aExtender.push({ m, expiry_at: objetivo.toISOString() });
      }
      continue; // dual-sub, still paying
    }
    if (periodoPagoVigente(m)) continue; // período pago sin vencer
    const vencido = (m.tiers || []).length && m.tiers.every(t => t.expiry_at && new Date(t.expiry_at) <= Date.now());
    if (cancelledEmails.has(email) || vencido) orphans.push(m); // double-evidence, o el comp ya venció; paused left alone
  }

  if (aExtender.length > 60) {
    console.error(`[reconcile] ABORT extensión: ${aExtender.length} > cap 60 — nada aplicado`);
  } else {
    for (const { m, expiry_at } of aExtender) {
      try {
        await updateMember(m.id, { tiers: m.tiers.map(t => ({ id: t.id, expiry_at })) });
        console.log(`[reconcile] ${m.email}: acceso anual extendido a ${expiry_at.slice(0, 10)} (fecha de MP)`);
      } catch (e) { console.error(`[reconcile] extender ${m.email}: ${e.message}`); }
      await sleep(300);
    }
  }

  if (orphans.length > 25) {
    console.error(`[reconcile] ABORT: ${orphans.length} candidatos > cap 25 — probable MP API issue, nada aplicado`);
    return;
  }
  for (const m of orphans) {
    try { await uncompMember(m); console.log(`[reconcile] uncomped ${m.email}`); }
    catch (e) { console.error(`[reconcile] uncomp ${m.email}: ${e.message}`); }
    await sleep(300);
  }
  await limpiarLabelsVencidos(activeEmails);
  console.log(`[reconcile] done: ${orphans.length} uncomped, ${aExtender.length} extendidos (comped=${comped.length}, active=${activeEmails.size}, cancelled=${cancelledEmails.size})`);
}

// --- Labels de los que pagan por Stripe ---------------------------------------
// A los de MercadoPago se las pone este webhook en cada alta. A los de Stripe no
// les corre nada nuestro: se las venía poniendo un servicio ajeno
// (mercado-pago-ghost.onrender.com, de cuando Gian era el dev), que además les
// estampaba un label `Stripe` que no significa nada y manda mails por EmailJS.
// Esto hace la parte que sirve, para poder apagar aquello.
async function etiquetarStripe() {
  const cambios = [];
  let page = 1, pages = 1;
  do {
    const { data } = await ghostRequest('GET', `/ghost/api/admin/members/?filter=${encodeURIComponent('status:paid')}&limit=100&page=${page}&include=labels,tiers,subscriptions`);
    for (const m of (data.members || [])) {
      const sub = (m.subscriptions || []).find(s => ['active', 'trialing', 'past_due'].includes(s.status) && s.price && s.price.amount > 0);
      if (!sub) continue;
      const anual = sub.price.interval === 'year';
      const esMecenas = (sub.tier && sub.tier.slug === MECENAS_TIER_SLUG)
        || (m.tiers || []).some(t => t.slug === MECENAS_TIER_SLUG);
      const esApoyo = !esMecenas && ((sub.tier && sub.tier.slug === APOYO_TIER_SLUG)
        || ((m.tiers || []).length && m.tiers.every(t => t.slug === APOYO_TIER_SLUG)));
      const planType = `${esMecenas ? 'mecenas' : esApoyo ? 'apoyo' : 'wizard'}-${anual ? 'yearly' : 'monthly'}`;
      const nuevas = buildActiveLabels(planType, m.labels);
      const antes = (m.labels || []).map(l => l.name).sort().join('|');
      const despues = nuevas.map(l => l.name).sort().join('|');
      if (antes !== despues) cambios.push({ m, nuevas, planType });
    }
    pages = (data.meta && data.meta.pagination && data.meta.pagination.pages) || 1; page++;
  } while (page <= pages);

  if (cambios.length > 25) {
    console.error(`[stripe-labels] ABORT: ${cambios.length} > cap 25`);
    return;
  }
  for (const c of cambios) {
    try {
      await updateMember(c.m.id, { labels: c.nuevas });
      console.log(`[stripe-labels] ${c.m.email}: ${c.nuevas.map(l => l.name).join('/')}`);
    } catch (e) { console.error(`[stripe-labels] ${c.m.email}: ${e.message}`); }
    await sleep(300);
  }
  if (cambios.length) console.log(`[stripe-labels] ${cambios.length} actualizados`);
}

// Las labels de Stripe van cada 6 horas, no cada semana: un alta nueva no puede
// quedarse siete días sin el label con el que se cuenta quién paga. Y arranca a
// los 3 minutos, no a la hora: es sólo lectura salvo que haya algo que corregir.
function scheduleStripeLabelsCron() {
  const pasada = () => etiquetarStripe().catch(e => console.error(`[stripe-labels] error: ${e.message}`));
  setTimeout(() => { pasada(); setInterval(pasada, 6 * 60 * 60 * 1000); }, 3 * 60 * 1000);
}

function scheduleReconcileCron() {
  // First run 1h after boot (let the service settle), then every 7 days.
  // Idempotent + safety-capped, so re-running on restarts is harmless.
  setTimeout(() => {
    reconcileComped().catch(e => console.error(`[reconcile] error: ${e.message}`));
    setInterval(() => reconcileComped().catch(e => console.error(`[reconcile] error: ${e.message}`)), 7 * 24 * 60 * 60 * 1000);

  }, 60 * 60 * 1000);
}

// --- Monthly price peg: keep monthly subs at N × official dollar (only if it goes UP) ---
// $5 tier → 5×oficial, $10 tier → 10×oficial (rounded to nearest 100). Annuals untouched.
// Never lowers a price. Each monthly sub is classified by the closest tier target, which
// stays correct as the dollar drifts. Safety cap so a bad MP API run can't mass-change.
async function runPricePeg() {
  let oficial;
  try { oficial = await getOficialRate(); } catch (e) { console.error(`[peg] no oficial rate: ${e.message}`); return; }
  const t5 = Math.round(5 * oficial / 100) * 100;
  const t10 = Math.round(10 * oficial / 100) * 100;
  console.log(`[peg] start — oficial=${oficial} → $5=${t5} $10=${t10}`);

  const subs = new Map();
  for (let pass = 0; pass < 2; pass++) { // 2 passes union — MP pagination fluctuates
    let offset = 0, total = 0;
    do {
      const { status, data } = await mpRequest('GET', `/preapproval/search?status=authorized&limit=100&offset=${offset}`);
      if (status !== 200) break;
      total = data.paging ? data.paging.total : 0;
      for (const s of (data.results || [])) subs.set(s.id, s);
      offset += 100; await sleep(250);
    } while (offset < total);
  }

  const changes = [];
  for (const s of subs.values()) {
    const ar = s.auto_recurring || {};
    const amt = ar.transaction_amount;
    if (/TEST|borrar/i.test(s.reason || '')) continue;
    let refType = ''; try { refType = parseRef(s.external_reference).type || ''; } catch (e) {}
    // Oferta de regreso: se mantiene el precio promocional hasta promoHasta y
    // después el peg la lleva al precio del tier normal (nunca baja).
    if (isPromo(refType)) {
      let hasta = ''; try { hasta = parseRef(s.external_reference).promoHasta || ''; } catch (e) {}
      const usd = (!hasta || hasta >= new Date().toISOString().slice(0, 10)) ? PRICES_USD[refType] : 10;
      const target = Math.round(usd * oficial / 100) * 100;
      if (target > amt) changes.push({ id: s.id, from: amt, to: target, ar });
      continue;
    }
    if (refType === 'mecenas-monthly') {
      const t100 = Math.round(100 * oficial / 100) * 100;
      if (t100 > amt) changes.push({ id: s.id, from: amt, to: t100, ar });
      continue;
    }
    // Apoyo va aparte: por monto caería en el escalón de US$5 y el ajuste le subiría el precio.
    if (refType === 'apoyo-monthly') {
      const t3 = Math.round(3 * oficial / 100) * 100;
      if (t3 > amt) changes.push({ id: s.id, from: amt, to: t3, ar });
      continue;
    }
    if (isApoyo(refType) || /Apoyo/i.test(s.reason || '')) continue; // anual Apoyo: no se toca
    if (isMecenas(refType) || /Mecenas/i.test(s.reason || '')) continue; // anual Mecenas: no se toca
    const annual = (ar.frequency_type === 'months' && ar.frequency >= 12) || ar.frequency_type === 'years' || amt >= 30000;
    if (annual) continue; // monthly only
    const tier = Math.abs(amt - t5) <= Math.abs(amt - t10) ? t5 : t10;
    if (tier > amt) changes.push({ id: s.id, from: amt, to: tier, ar }); // only raises
  }

  if (changes.length > 250) {
    console.error(`[peg] ABORT: ${changes.length} > cap 250 — probable MP API issue, nada aplicado`);
    return;
  }
  let ok = 0, err = 0;
  for (const c of changes) {
    try {
      const newAR = Object.assign({}, c.ar, { transaction_amount: c.to, currency_id: c.ar.currency_id || 'ARS' });
      const put = await mpRequest('PUT', `/preapproval/${c.id}`, { auto_recurring: newAR });
      if (put.status === 200) ok++; else { err++; console.error(`[peg] ${c.id} HTTP ${put.status}`); }
    } catch (e) { err++; console.error(`[peg] ${c.id}: ${e.message}`); }
    await sleep(200);
  }
  console.log(`[peg] done — raised ${ok} (errors ${err}) of ${subs.size} authorized`);
}

function schedulePricePegCron() {
  // Once per calendar month (also on boot; idempotent + only-raises → safe to re-run).
  let lastMonth = null;
  const monthKey = () => { const d = new Date(); return `${d.getUTCFullYear()}-${d.getUTCMonth()}`; };
  setTimeout(() => {
    const tick = () => {
      if (monthKey() !== lastMonth) { lastMonth = monthKey(); runPricePeg().catch(e => console.error(`[peg] error: ${e.message}`)); }
    };
    tick();
    setInterval(tick, 12 * 60 * 60 * 1000);
  }, 2 * 60 * 60 * 1000); // 2h after boot (reconcile runs at 1h)
}

// --- Keep-alive ping (Render free tier) ---
const SELF_URL = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;

setInterval(() => {
  const mod = SELF_URL.startsWith('https') ? https : http;
  mod.get(`${SELF_URL}/`, (res) => {
    console.log(`[keep-alive] ping ${res.statusCode}`);
  }).on('error', (err) => {
    console.log(`[keep-alive] ping failed: ${err.message}`);
  });
}, 14 * 60 * 1000);

// --- Start ---
app.listen(PORT, () => {
  const missing = [];
  if (!MP_ACCESS_TOKEN) missing.push('MP_ACCESS_TOKEN');
  if (!GHOST_ADMIN_KEY) missing.push('GHOST_ADMIN_KEY');
  if (!GHOST_URL) missing.push('GHOST_URL');
  if (missing.length) {
    console.warn(`[mp] WARNING: Missing env vars: ${missing.join(', ')}`);
  }
  console.log(`[mp] Listening on port ${PORT}`);
  console.log(`[mp] Ghost: ${GHOST_URL}`);
  console.log(`[mp] Wizard tier: ${WIZARD_TIER_ID}`);
  console.log(`[keep-alive] Self-ping every 14min`);
  scheduleReconcileCron();
scheduleStripeLabelsCron();
  console.log(`[reconcile] Weekly comped reconciliation scheduled (first run in 1h)`);
  schedulePricePegCron();
  console.log(`[peg] Monthly price peg scheduled (oficial, only-raises; first run in 2h)`);
});
