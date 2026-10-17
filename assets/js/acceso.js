// Acceso a la cuenta (rediseño C): reemplaza el login y el registro gratis de Ghost Portal.
//   Landing: Mi cuenta (/es/mi-suscripcion/, /en/my-subscription/ para EN e intl) monta el formulario
//     en [data-acceso]. ?registro=1 abre el registro; ?volver=/ruta/ es adonde lleva el link del mail.
//   Links: todo #/portal/signin, #/portal/signup y #/portal/signup/free (también los de posts y mails
//     viejos) lleva a la landing con ?volver= la página actual.
//   Modal: sólo donde salir de la página corta lo que la persona estaba haciendo (comentar, la revista,
//     bajar una nota). Se pide con data-acceso-modal en el link o con acceso421.abrir('signin'|'signup').
// Portal sigue cargado para el pago con Stripe (#/portal/signup/{tier}/{ciclo}) y #/portal/account.
// El envío es el mismo endpoint que usa Portal (send-magic-link, con integrity token).
(function () {
  // Código de 6 dígitos al iniciar sesión (se pega acá en vez de abrir el link). Apagado: en el Ghost local
  // (6.69) verify-otc responde bien pero el link que devuelve falla con INVALID_OTC_VERIFICATION_HASH,
  // también por curl, sin este código de por medio (2026-10-15). Prenderlo después de probarlo en producción.
  var CODIGO = false;
  var m = location.pathname.match(/^\/([a-z]{2})\//);
  var es = (m ? m[1] : 'es') === 'es';
  var LANDING = es ? '/es/mi-suscripcion/' : '/en/my-subscription/';
  var T = es ? {
    tit: { signin: 'Iniciá sesión', signup: 'Registrate gratis' },
    intro: { signin: 'Te mandamos un link a tu email para entrar. Sin contraseña.', signup: 'Con tu email te creamos la cuenta y te mandamos un link para confirmarla. Sin contraseña.' },
    boton: { signin: 'Enviá el link de acceso', signup: 'Crear mi cuenta' },
    enviado: { signin: 'Si {e} tiene cuenta en 421, te llega un link para entrar.', signup: 'Te mandamos un link a {e} para confirmar tu cuenta.' },
    nombre: 'Nombre', phNombre: 'Cómo te llamás', email: 'Email', phEmail: 'tu@email.com', enviando: 'Enviando…',
    codigoIntro: 'En el mail también hay un código de 6 dígitos: podés pegarlo acá.', codigo: 'Código', botonCodigo: 'Entrar',
    verificando: 'Verificando…', codigoMal: 'El código no es válido o venció. Pedí un link nuevo.',
    noLlega: '¿No te llega? Revisá el spam o', otroEmail: 'probá con otro email',
    error: 'No pudimos mandar el link. Probá de nuevo.', muchos: 'Demasiados intentos. Esperá unos minutos y probá de nuevo.',
    emailMal: 'Ese email no parece válido. Revisalo.',
    cambio: { signin: ['¿No tenés cuenta?', 'Registrate gratis'], signup: ['¿Ya tenés cuenta?', 'Iniciá sesión'] }, cerrar: 'Cerrar'
  } : {
    tit: { signin: 'Sign in', signup: 'Sign up for free' },
    intro: { signin: 'We’ll email you a link to sign in. No password.', signup: 'We’ll create your account with your email and send you a link to confirm it. No password.' },
    boton: { signin: 'Send me the login link', signup: 'Create my account' },
    enviado: { signin: 'If {e} has a 421 account, a sign-in link is on its way.', signup: 'We sent a link to {e} to confirm your account.' },
    nombre: 'Name', phNombre: 'Your name', email: 'Email', phEmail: 'you@email.com', enviando: 'Sending…',
    codigoIntro: 'The email also has a 6-digit code: you can paste it here.', codigo: 'Code', botonCodigo: 'Sign in',
    verificando: 'Checking…', codigoMal: 'That code is invalid or expired. Ask for a new link.',
    noLlega: 'Nothing yet? Check your spam folder or', otroEmail: 'try another email',
    error: 'Couldn’t send the link. Try again.', muchos: 'Too many attempts. Wait a few minutes and try again.',
    emailMal: 'That email doesn’t look right. Check it.',
    cambio: { signin: ['No account yet?', 'Sign up for free'], signup: ['Already have an account?', 'Sign in'] }, cerrar: 'Close'
  };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var enLanding = location.pathname === LANDING;
  var n = 0;  // ids únicos para los label (puede haber landing y modal a la vez)

  function track(nombre) { if (typeof gtag === 'function') gtag('event', nombre, { event_category: 'cuenta', event_label: location.pathname }); }
  // Sólo rutas del mismo sitio: ?volver= no puede mandar a otro dominio.
  function rutaSegura(r) { return r && r.charAt(0) === '/' && r.charAt(1) !== '/' && r.charAt(1) !== '\\' ? r : ''; }
  function volverDeUrl() { try { return rutaSegura(new URLSearchParams(location.search).get('volver')); } catch (e) { return ''; } }
  function modoDe(h) {
    if (/^#\/portal\/signin(\/|$)/.test(h)) return 'signin';
    if (/^#\/portal\/signup(\/free)?\/?$/.test(h)) return 'signup';
    return null;  // signup/{tier}/{ciclo}, account, etc.: siguen en Portal
  }
  function post(ruta, body) {
    return fetch('/members/api/integrity-token/', { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.text() : ''; }).catch(function () { return ''; })
      .then(function (token) {
        if (token) body.integrityToken = token;
        return fetch('/members/api/' + ruta + '/', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      });
  }
  // Historial de páginas que guarda Ghost (member attribution): Portal lo manda para saber de qué nota vino el registro.
  function historial() { try { return JSON.parse(localStorage.getItem('ghost-history')) || []; } catch (e) { return []; } }

  // Arma el formulario dentro de `el`. op: { modo, volver (ruta), titulo (elemento a actualizar), alCambiar }.
  function montar(el, op) {
    if (el._accDesmontar) el._accDesmontar();  // reabrir el modal o cambiar de modo no duplica listeners
    el.classList.add('acc');
    var modo = op.modo === 'signup' ? 'signup' : 'signin';
    var id = 'acc' + (++n);
    var otcRef = null, enviadoA = '';
    function pintar() {
      if (op.titulo) op.titulo.textContent = T.tit[modo];
      var c = T.cambio[modo];
      el.innerHTML =
        '<p class="acc-intro">' + T.intro[modo] + '</p>' +
        '<form class="acc-form" novalidate>' +
          (modo === 'signup' ? '<label for="' + id + 'n">' + T.nombre + '</label><input id="' + id + 'n" name="nombre" autocomplete="name" placeholder="' + T.phNombre + '">' : '') +
          '<label for="' + id + 'e">' + T.email + '</label><input id="' + id + 'e" type="email" name="email" required autocomplete="email" placeholder="' + T.phEmail + '">' +
          '<input class="acc-hp" name="telefono" tabindex="-1" autocomplete="off" aria-hidden="true">' +
          '<button type="submit" class="c-btn lleno">' + T.boton[modo] + '</button>' +
          '<p class="acc-msg" role="status"></p>' +
        '</form>' +
        '<form class="acc-codigo" hidden>' +
          '<p>' + T.codigoIntro + '</p>' +
          '<label for="' + id + 'c">' + T.codigo + '</label><input id="' + id + 'c" name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}">' +
          '<button type="submit" class="c-btn lleno">' + T.botonCodigo + '</button>' +
          '<p class="acc-msg" role="status"></p>' +
        '</form>' +
        '<p class="acc-chico acc-otro" hidden>' + T.noLlega + ' <a href="#" data-acc-otro>' + T.otroEmail + '</a>.</p>' +
        '<p class="acc-chico acc-cambio">' + c[0] + ' <a href="#" data-acc-modo>' + c[1] + '</a></p>';
    }
    function destino() { return location.origin + (op.volver || location.pathname); }
    function msg(form, texto, clase) { var p = form.querySelector('.acc-msg'); p.textContent = texto; p.className = 'acc-msg' + (clase ? ' ' + clase : ''); }

    function alClick(e) {
      var a = e.target.closest('[data-acc-modo], [data-acc-otro]');
      if (!a) return;
      e.preventDefault();
      if (a.hasAttribute('data-acc-modo')) { modo = modo === 'signin' ? 'signup' : 'signin'; if (op.alCambiar) op.alCambiar(modo); }
      pintar();
      el.querySelector('.acc-form input:not(.acc-hp)').focus();
    }
    function alEnviar(e) {
      e.preventDefault();
      var f = e.target;
      if (f.classList.contains('acc-form')) {
        var email = f.email.value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg(f, T.emailMal, 'err'); f.email.focus(); return; }
        var btn = f.querySelector('button'); btn.disabled = true;
        msg(f, T.enviando);
        var body = { email: email, emailType: modo, redirect: destino(), honeypot: f.telefono.value, urlHistory: historial() };
        if (modo === 'signup' && f.nombre.value.trim()) body.name = f.nombre.value.trim();
        if (modo === 'signin' && CODIGO) body.includeOTC = true;
        post('send-magic-link', body)
          .then(function (r) {
            if (r.status === 429) throw T.muchos;
            if (!r.ok) throw T.error;
            return r.json().catch(function () { return {}; });
          })
          .then(function (d) {
            track('acceso_' + modo);
            enviadoA = email; otcRef = d && d.otc_ref;
            f.hidden = true;
            el.querySelector('.acc-intro').textContent = T.enviado[modo].replace('{e}', enviadoA);
            el.querySelector('.acc-intro').classList.add('ok');
            el.querySelector('.acc-cambio').hidden = true;
            el.querySelector('.acc-otro').hidden = false;
            if (otcRef) { var c = el.querySelector('.acc-codigo'); c.hidden = false; c.codigo.focus(); }
          })
          .catch(function (err) { btn.disabled = false; msg(f, typeof err === 'string' ? err : T.error, 'err'); });
        return;
      }
      if (f.classList.contains('acc-codigo')) {
        var otc = f.codigo.value.replace(/\D/g, '');
        if (otc.length !== 6 || !otcRef) { msg(f, T.codigoMal, 'err'); return; }
        msg(f, T.verificando);
        post('verify-otc', { otc: otc, otcRef: otcRef, redirect: destino() })
          .then(function (r) { if (r.status === 429) throw T.muchos; if (!r.ok) throw T.codigoMal; return r.json(); })
          .then(function (d) { if (!d || !d.redirectUrl) throw T.codigoMal; track('acceso_codigo'); location.href = d.redirectUrl; })
          .catch(function (err) { msg(f, typeof err === 'string' ? err : T.codigoMal, 'err'); });
      }
    }
    el.addEventListener('click', alClick);
    el.addEventListener('submit', alEnviar);
    el._accDesmontar = function () { el.removeEventListener('click', alClick); el.removeEventListener('submit', alEnviar); };
    pintar();
  }

  // Landing: lleva ahí (o cambia de modo si ya estamos).
  var landing = null;
  function ir(modo) {
    if (enLanding && landing) { landing(modo); return; }
    var volver = rutaSegura(location.pathname + location.search);
    location.href = LANDING + '?volver=' + encodeURIComponent(volver) + (modo === 'signup' ? '&registro=1' : '');
  }

  // Modal: <dialog>, se arma la primera vez que hace falta.
  var dlg = null;
  function abrir(modo) {
    if (!dlg || typeof dlg.showModal !== 'function') {
      dlg = document.createElement('dialog');
      if (typeof dlg.showModal !== 'function') { ir(modo); return; }
      dlg.className = 'acc-modal';
      dlg.setAttribute('aria-labelledby', 'acc-modal-tit');
      dlg.innerHTML = '<button type="button" class="acc-cerrar" aria-label="' + T.cerrar + '">&times;</button><h2 id="acc-modal-tit"></h2><div></div>';
      document.body.appendChild(dlg);
      dlg.querySelector('.acc-cerrar').addEventListener('click', function () { dlg.close(); });
      dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    }
    montar(dlg.querySelector('div'), { modo: modo, volver: rutaSegura(location.pathname + location.search), titulo: dlg.querySelector('h2') });
    dlg.showModal();
    dlg.querySelector('input:not(.acc-hp)').focus();
  }

  window.acceso421 = { ir: ir, abrir: abrir };

  // Links a Portal: a la landing, o al modal si el link lo pide. Captura, antes que Portal.
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    var a = e.target.closest && e.target.closest('a[href^="#/portal/"], [data-portal]');
    if (!a || a.classList.contains('nav-cuenta')) return;  // el ícono de la barra lo maneja cuenta.js
    var modo = modoDe(a.getAttribute('href') || '#/portal/' + a.getAttribute('data-portal'));
    if (!modo) return;
    e.preventDefault();
    if (a.hasAttribute('data-portal')) e.stopPropagation();  // Portal escucha los [data-portal] directamente
    if (a.closest('[data-acceso-modal]')) abrir(modo); else ir(modo);
  }, true);

  // Hash puesto a mano o que llega de un mail/link viejo (#/portal/signin): se saca y se va a la landing.
  function porHash() {
    var modo = modoDe(location.hash);
    if (!modo) return;
    history.replaceState(null, '', location.pathname + location.search);
    ir(modo);
  }
  window.addEventListener('hashchange', porHash);

  // Landing: monta el formulario donde está el hueco [data-acceso].
  var hueco = enLanding && document.querySelector('[data-acceso]');
  if (hueco) {
    var params = new URLSearchParams(location.search);
    var titulo = document.querySelector('[data-acceso-titulo]');
    var volver = volverDeUrl();
    landing = function (modo) {
      montar(hueco, { modo: modo, volver: volver, titulo: titulo, alCambiar: function (md) {
        params[md === 'signup' ? 'set' : 'delete']('registro', '1');
        var q = params.toString();
        history.replaceState(null, '', location.pathname + (q ? '?' + q : ''));
      } });
    };
    landing(params.has('registro') ? 'signup' : 'signin');
  }
  porHash();
})();
