/**
 * FUENTE ÚNICA de todos los copys de email.
 *
 * Lo consumen: contenido/automatizacion-emails.js, contenido/crear-campana-engaged.js
 * y el módulo de Render (421-web/scripts/webhook-hreflang).
 *
 * Para editar los textos: tocar ACÁ y solo acá.
 * Para exportar a txt y corregir a mano: node contenido/exportar-copys.js
 */

const SUSCRIBITE = 'https://www.421.news/es/suscribite/';
const REVISTA_URL = 'https://www.421.news/es/revista-421/';
const CANON_URL = 'https://www.421.news/es/canon/';
const RUTAS_URL = 'https://www.421.news/es/rutas/';
const MI_SUSCRIPCION_URL = 'https://www.421.news/es/mi-suscripcion/';

const cta = (texto, campaign) =>
  `<p><a href="${SUSCRIBITE}?utm_source=ghost&utm_medium=email&utm_campaign=${campaign}"><strong>${texto}</strong></a></p>`;

const FIRMA = '<p>Juan Ruocco</p>';

// El argumento de suscripción es uno solo (definido 2026-09-09): las notas no
// tienen paywall y a cada colaborador se le paga, y las dos cosas dependen de
// los suscriptores. Es el mismo texto de la tarjeta de la home y de las notas.
const CORE = '<p>Las notas de 421 no tienen paywall. Y a cada colaborador se le paga por su trabajo. Ambas cosas son muy importantes para nosotros. Por un lado, que la información circule sin restricciones y por el otro, retribuir a cada escritor de forma justa. Para que eso suceda, necesitamos que te suscribas.</p>';

// Placeholders que se completan al enviar (emails-automaticos.js → renderHtml):
//   {{PRECIO}}          línea de precio con los pesos del día (GET /prices de MP)

const COPYS = {
  // ──────────────────────────────────────────── bienvenida (altas nuevas, drip)
  // La 1 NO la manda el drip: es el texto del welcome email de Ghost para los free (se pega a mano en
  // Settings → Membership → Welcome emails). 2/3/4 van en el drip semanal.
  'bienvenida-1': {
    nombre: 'Bienvenida 1 — welcome email de Ghost (free), se carga a mano en el Admin',
    asunto: 'Por dónde se entra a 421',
    html: `
<p>Hola,</p>
<p>Gracias por registrarte en 421. Va una orientación corta.</p>
<p>421 es un medio de orientación intelectual: cultura, tecnología, juegos y vida real, con notas largas que se pueden leer sin apuro.</p>
<p>Si no sabés por dónde empezar, andá a las <a href="${RUTAS_URL}">Rutas</a>: son recorridos temáticos, armados para leer en orden. Elegís el tema que te interese y ya tenés por dónde seguir.</p>
<p>Nada más por ahora. Leé tranquilo.</p>
${FIRMA}`.trim()
  },

  'bienvenida-2': {
    nombre: 'Bienvenida 2 — semana 2 desde el alta. Da algo, no pide nada.',
    asunto: 'Bajate una revista, va de regalo',
    html: `
<p>Hola,</p>
<p>Durante dos años hicimos una revista: un PDF armado y diseñado, con lo mejor de 421 y material que no está en el sitio. Hay números especiales sobre inteligencia artificial, sobre manga, sobre ruinas digitales.</p>
<p><a href="${REVISTA_URL}">Están casi todos disponibles gratis</a>, así que agarrá el que más te llame y llevátelo.</p>
<p>Con tu cuenta ya alcanza para bajarlos. Ya estás.</p>
${FIRMA}`.trim()
  },

  'bienvenida-3': {
    nombre: 'Bienvenida 3 — semana 4 desde el alta (el que vende)',
    asunto: 'Cómo se sostiene 421',
    html: `
<p>Hola,</p>
<p>Ya llevás un mes leyendo 421, así que te cuento cómo funciona por dentro.</p>
${CORE}
<p>Con la suscripción también podés comentar en las notas y usar nuestra <a href="https://mtg.421.news">app de Magic</a>.</p>
{{PRECIO}}
${cta('Suscribirme', 'drip-sostiene')}
${FIRMA}`.trim()
  },

  'bienvenida-4': {
    nombre: 'Bienvenida 4 — semana 6 desde el alta (cierre)',
    asunto: 'Última vez que te escribo por esto',
    html: `
<p>Hola,</p>
<p>Es la última vez que te escribo para invitarte a suscribirte. Si no es el momento, está todo bien: 421 sigue abierto y vas a poder leer todo igual.</p>
${CORE}
<p>Con la suscripción también podés comentar en las notas y usar nuestra <a href="https://mtg.421.news">app de Magic</a>.</p>
{{PRECIO}}
${cta('Suscribirme', 'drip-cierre')}
<p>Gracias por leer.</p>
${FIRMA}`.trim()
  },

  // ────────────────────────────────────────────────── cold (cada 12 semanas)
  cold: {
    nombre: 'Cold — reactivación, cada 12 semanas. SIN venta, a propósito.',
    asunto: '¿Seguís queriendo recibir esto?',
    html: `
<p>Hola,</p>
<p>Te anotaste en 421 hace un tiempo y desde entonces no abriste casi ninguno de estos mails. Puede ser que ya no te interese, que te caiga en spam, o que simplemente no era el momento.</p>
<p>Cualquiera de las tres está bien. Solo quiero saber cuál.</p>
<p>Si querés seguir recibiendo 421, no tenés que hacer nada: con que abras este mail alcanza.</p>
<p>Y si querés retomar por algún lado, las <a href="${RUTAS_URL}">Rutas</a> son recorridos temáticos para leer en orden, sin tener que elegir por dónde empezar.</p>
${FIRMA}`.trim()
  }
};

module.exports = { COPYS, CORE, SUSCRIBITE, REVISTA_URL, CANON_URL, RUTAS_URL, cta, FIRMA };
