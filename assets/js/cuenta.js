// Menú de cuenta de la barra (rediseño C). El ícono de cuenta (.nav-cuenta) abre un desplegable:
//   sin sesión: email + "Enviá el link de acceso" (magic link de Ghost) y "Registrate gratis";
//   con sesión: inicial, nombre, email y plan; Suscribite si es registrado; Mis lecturas, Mi cuenta, Salir.
// El href del ícono queda como respaldo sin JS. Se cierra con Esc, click afuera o al scrollear (c:cerrar-menus).
(function () {
  var m = location.pathname.match(/^\/([a-z]{2})\//);
  var lang = m ? m[1] : 'es';
  var es = lang === 'es';
  var T = es ? {
    entrar: 'Iniciá sesión', intro: 'Te mandamos un link a tu email para entrar. Sin contraseña.', boton: 'Enviá el link de acceso',
    enviando: 'Enviando…', enviado: 'Listo: revisá tu email para entrar.', error: 'No pudimos mandar el link. Probá de nuevo.',
    sinCuenta: '¿No tenés cuenta?', registrate: 'Registrate gratis', suscribite: 'Suscribite', lecturas: 'Mis lecturas',
    cuenta: 'Mi cuenta', salir: 'Salir', paga: 'Suscripción activa', gratis: 'Cuenta gratis', email: 'Tu email'
  } : {
    entrar: 'Sign in', intro: 'We’ll email you a link to sign in. No password.', boton: 'Send me the login link',
    enviando: 'Sending…', enviado: 'Done: check your email to sign in.', error: 'Couldn’t send the link. Try again.',
    sinCuenta: 'No account yet?', registrate: 'Sign up for free', suscribite: 'Subscribe', lecturas: 'My reading',
    cuenta: 'My account', salir: 'Sign out', paga: 'Active subscription', gratis: 'Free account', email: 'Your email'
  };
  var URL_ = es
    ? { cuenta: '/es/mi-suscripcion/', lecturas: '/es/mis-lecturas/', sub: '/es/suscribite/' }
    : { cuenta: '/en/my-subscription/', lecturas: '/en/my-reading/', sub: lang === 'en' ? '/en/subscribe/' : '/' + lang + '/subscribe/' };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  var miembro;  // undefined = sin consultar, null = sin sesión
  var pedido = fetch('/members/api/member/', { credentials: 'same-origin' })
    .then(function (r) { return r.ok && r.status !== 204 ? r.json() : null; })
    .catch(function () { return null; })
    .then(function (x) { miembro = x; return x; });

  var panel = null, boton = null;
  function cerrar(foco) {
    if (!panel) return;
    panel.remove(); panel = null;
    if (boton) { boton.setAttribute('aria-expanded', 'false'); if (foco) boton.focus(); }
  }
  function html() {
    if (!miembro) {
      return '<b class="pc-tit">' + T.entrar + '</b><p>' + T.intro + '</p>' +
        '<form class="pc-form"><input type="email" required autocomplete="email" placeholder="' + (es ? 'tu@email.com' : 'you@email.com') + '" aria-label="' + T.email + '">' +
        '<button type="submit" class="c-btn lleno">' + T.boton + '</button><p class="pc-msg" role="status"></p></form>' +
        '<p class="pc-chico">' + T.sinCuenta + ' <a href="' + URL_.sub + '">' + T.registrate + '</a></p>';
    }
    var nombre = miembro.name || miembro.email || '';
    var paga = miembro.status === 'paid' || miembro.status === 'comped';
    return '<div class="pc-quien"><span class="pc-inicial" aria-hidden="true">' + esc((nombre.trim().charAt(0) || '?').toUpperCase()) + '</span>' +
      '<div><b>' + esc(miembro.name || '') + '</b><small>' + esc(miembro.email || '') + '</small><em>' + (paga ? T.paga : T.gratis) + '</em></div></div>' +
      (paga ? '' : '<a class="c-btn lleno pc-sub" href="' + URL_.sub + '">' + T.suscribite + '</a>') +
      '<a class="pc-link" href="' + URL_.lecturas + '">' + T.lecturas + '</a>' +
      '<a class="pc-link" href="' + URL_.cuenta + '">' + T.cuenta + '</a>' +
      '<button type="button" class="pc-link pc-salir">' + T.salir + '</button>';
  }
  function ubicar() {
    var r = boton.getBoundingClientRect();
    panel.style.top = Math.round(r.bottom + 10) + 'px';
    panel.style.right = Math.max(12, Math.round(window.innerWidth - r.right)) + 'px';
  }
  function abrir(btn) {
    if (panel) { var era = boton === btn; cerrar(false); if (era) return; }
    // Cerrar los otros menús (Más+, idioma, Compartir, ruta): el click no les llega porque se corta acá.
    document.dispatchEvent(new CustomEvent('c:cerrar-otros'));
    document.dispatchEvent(new CustomEvent('c:cerrar-menus'));
    boton = btn;
    panel = document.createElement('div');
    panel.className = 'panel-cuenta-c';
    panel.id = 'panel-cuenta';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', miembro ? T.cuenta : T.entrar);
    panel.innerHTML = html();
    document.body.appendChild(panel);
    ubicar();
    btn.setAttribute('aria-expanded', 'true');
    var f = panel.querySelector('input, a, button'); if (f) f.focus();
  }
  function integridad() {
    return fetch('/members/api/integrity-token/', { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.text() : ''; }).catch(function () { return ''; });
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('.nav-cuenta');
    if (btn) {
      e.preventDefault(); e.stopPropagation();
      btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-controls', 'panel-cuenta');
      if (miembro === undefined) pedido.then(function () { abrir(btn); }); else abrir(btn);
      return;
    }
    if (panel && e.target.closest && e.target.closest('.pc-salir')) {
      fetch('/members/api/session', { method: 'DELETE', credentials: 'same-origin' }).then(function () { location.reload(); });
      return;
    }
    if (panel && !panel.contains(e.target)) cerrar(false);
  }, true);
  document.addEventListener('submit', function (e) {
    if (!panel || !e.target.classList.contains('pc-form')) return;
    e.preventDefault();
    var input = e.target.querySelector('input'), msg = e.target.querySelector('.pc-msg'), email = input.value.trim();
    if (!email) return;
    msg.textContent = T.enviando; msg.className = 'pc-msg';
    integridad().then(function (token) {
      var body = { email: email, emailType: 'signin' };
      if (token) body.integrityToken = token;
      return fetch('/members/api/send-magic-link/', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    }).then(function (r) { if (!r.ok) throw 0; msg.textContent = T.enviado; msg.className = 'pc-msg ok'; })
      .catch(function () { msg.textContent = T.error; msg.className = 'pc-msg err'; });
  });
  document.addEventListener('keydown', function (e) { if (panel && e.key === 'Escape') cerrar(true); });
  document.addEventListener('c:cerrar-menus', function () { cerrar(false); });
  // Al redimensionar se reubica (no se cierra: en el celular el teclado del email cambia el alto de la ventana).
  window.addEventListener('resize', function () { if (panel && boton) ubicar(); });
})();
